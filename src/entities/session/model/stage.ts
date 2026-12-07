import { reviseHybrid, type RevisionFrame } from "../../../audio/acf-basic";
import type { DetectorId, PitchPoint } from "../../../audio/engine";
import { hzToMidi } from "../../../audio/notes";
import { MIDI_LOW, PitchGraph, WINDOW_SECONDS, viewMidiHigh } from "../../pitch/model/graph";
import { LoudnessGraph } from "../../pitch/model/loudness-graph";
import { droppedByLevel, levelDbAt, type LevelSample } from "../../pitch/model/loudness";
import { clampFixedSpan, easePitchSpan, followPitchSpan, type PitchSpan } from "../../pitch/model/pitch-axis";
import { RibbonGraph } from "../../pitch/model/ribbon-graph";
import { sessionPorts } from "./runtime";
import {
  getA4,
  getAxisHigh,
  getAxisLow,
  getAxisMode,
  getAxisOctaves,
  getLevelFloor,
  getDistinguish,
  getGuides,
  getPending,
  getPitchLines,
  getScale,
  getTempo,
  ranges,
} from "./settings";

const LAGGING = new Set<DetectorId>(["acf-basic", "swiftf0", "pyin", "crepe", "basic-mono", "basic-poly"]);

const points: PitchPoint[] = [];
const levels: LevelSample[] = [];
const levelByPoint = new WeakMap<PitchPoint, number | null>();
const confirmed = new Map<DetectorId, number>();
let followTarget: PitchSpan | null = null;
let followShown: PitchSpan | null = null;
let followAt = 0;

function trimPoints(): void {
  if (points.length > 200_000) points.splice(0, points.length - 180_000);
}

export function pointCount(): number {
  return points.length;
}

export function graphPoints(): readonly PitchPoint[] {
  return points;
}

/** Points still in memory at or after `start`, with the level remembered for each point. */
export function pointsSince(start: number): { point: PitchPoint; db: number | null }[] {
  const rows: { point: PitchPoint; db: number | null }[] = [];
  for (const point of points) {
    if (point.time >= start) rows.push({ point, db: pitchLevelDb(point) });
  }
  return rows;
}

/** dBFS captured with the point. Null when that chunk had no usable level. */
export function pitchLevelDb(point: PitchPoint): number | null {
  return levelByPoint.get(point) ?? null;
}

function rememberLevel(point: PitchPoint): void {
  levelByPoint.set(point, levelDbAt(levels, point.time));
}

export function pushPoint(point: PitchPoint): void {
  points.push(point);
  rememberLevel(point);
  if (!(point.detector === "acf-basic" && point.provisional)) confirmed.set(point.detector, point.time);
  trimPoints();
}

export function revisePoints(frames: readonly RevisionFrame[], basicFmax: number): void {
  const revised = reviseHybrid(points, frames, basicFmax, (point): PitchPoint => ({
    time: point.time,
    hz: point.hz,
    confidence: point.confidence,
    detector: "acf-basic",
    provisional: point.provisional,
  }));
  points.length = 0;
  points.push(...revised);
  for (const point of points) {
    if (!levelByPoint.has(point)) rememberLevel(point);
  }
  const until = frames.reduce((max, frame) => Math.max(max, frame.time), Number.NEGATIVE_INFINITY);
  if (until > Number.NEGATIVE_INFINITY) confirmed.set("acf-basic", until);
  trimPoints();
}

export function pushLevel(time: number, rms: number): void {
  levels.push({ time, rms });
  const cutoff = time - WINDOW_SECONDS - 1;
  let drop = 0;
  while (drop < levels.length && levels[drop].time < cutoff) drop++;
  if (drop > 0) levels.splice(0, drop);
}

export function clearGraphPoints(): void {
  points.length = 0;
  confirmed.clear();
}

export function clearPlaybackSeries(): void {
  points.length = 0;
  levels.length = 0;
  confirmed.clear();
}

export function resetFollow(): void {
  followTarget = null;
  followShown = null;
  followAt = 0;
}

/** Same instant `mountStage` paints with. Click marks use this clock, not the wall clock. */
export function graphNow(): number {
  return Math.max(sessionPorts().getClock(), points.at(-1)?.time ?? 0);
}

const metronomeMarks: number[] = [];
let metronomeContext: AudioContext | null = null;
let metronomeTimer: ReturnType<typeof setTimeout> | null = null;
let metronomeTick: (() => void) | null = null;
let metronomeRunning = false;

export function recordMetronomeMark(time: number): void {
  if (!Number.isFinite(time)) return;
  const last = metronomeMarks[metronomeMarks.length - 1];
  if (last === time) return;
  metronomeMarks.push(time);
}

/** Clicks still inside the 8 second window. Older ones, and ones ahead of a clock jump, are dropped. */
export function metronomeMarksForFrame(now: number): readonly number[] {
  if (!Number.isFinite(now)) return metronomeMarks;
  const oldest = now - WINDOW_SECONDS;
  let write = 0;
  for (let read = 0; read < metronomeMarks.length; read++) {
    const time = metronomeMarks[read];
    if (time < oldest || time > now) continue;
    metronomeMarks[write] = time;
    write += 1;
  }
  metronomeMarks.length = write;
  return metronomeMarks;
}

export function metronomeIsRunning(): boolean {
  return metronomeRunning;
}

function clickContext(): AudioContext {
  if (metronomeContext) return metronomeContext;
  const AudioCtx = window.AudioContext;
  metronomeContext = new AudioCtx();
  return metronomeContext;
}

/** A short tick on this context's destination. It is not the microphone or the playback graph. */
function playClick(ctx: AudioContext): void {
  const when = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(1760, when);
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.exponentialRampToValueAtTime(0.18, when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.03);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.04);
}

function clearMetronomeTimer(): void {
  if (metronomeTimer === null) return;
  clearTimeout(metronomeTimer);
  metronomeTimer = null;
}

function scheduleNextClick(): void {
  clearMetronomeTimer();
  if (!metronomeRunning || !metronomeContext || !metronomeTick) return;
  const intervalMs = (60 / getTempo()) * 1000;
  const tick = metronomeTick;
  const ctx = metronomeContext;
  metronomeTimer = setTimeout(() => {
    metronomeTimer = null;
    if (!metronomeRunning) return;
    playClick(ctx);
    tick();
    scheduleNextClick();
  }, intervalMs);
}

/**
 * Resume the click context from the caller's gesture, click once, then keep the interval.
 * Does not start by itself, and does not clear marks that are already on the graph.
 */
export async function startMetronome(tick: () => void): Promise<void> {
  if (metronomeRunning) return;
  metronomeRunning = true;
  metronomeTick = tick;
  const ctx = clickContext();
  try {
    if (ctx.state === "suspended") await ctx.resume();
    if (!metronomeRunning) return;
    playClick(ctx);
    tick();
    scheduleNextClick();
  } catch (error) {
    metronomeRunning = false;
    clearMetronomeTimer();
    throw error;
  }
}

/** Stop scheduling. Marks stay until they leave the time window. */
export function stopMetronome(): void {
  metronomeRunning = false;
  clearMetronomeTimer();
}

/** The wait until the next click becomes one new interval, measured from this call. */
export function rescheduleMetronome(): void {
  if (!metronomeRunning) return;
  scheduleNextClick();
}

function pendingFrom(): number | null {
  const { engine, getEngagedAt } = sessionPorts();
  if (!engine.running || !LAGGING.has(engine.detector)) return null;
  const at = confirmed.get(engine.detector);
  const engagedAt = getEngagedAt();
  if (at == null || at < engagedAt) return engagedAt;
  return at;
}

function pitchBounds(): PitchSpan {
  return { low: MIDI_LOW, high: viewMidiHigh(ranges(), getA4()) };
}

function latestMidi(now: number): number | null {
  const cutoff = now - WINDOW_SECONDS;
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point.time < cutoff) break;
    if (point.hz != null && point.hz > 0 && !droppedByLevel(point, pitchLevelDb(point), getLevelFloor())) {
      return hzToMidi(point.hz, getA4());
    }
  }
  return null;
}

function visiblePitchSpan(now: number): PitchSpan | undefined {
  const bounds = pitchBounds();
  const axisMode = getAxisMode();
  if (axisMode === "full") return undefined;
  if (axisMode === "fixed") return clampFixedSpan(getAxisLow(), getAxisHigh(), bounds);
  const target = followPitchSpan(followTarget, latestMidi(now), getAxisOctaves() * 12, bounds);
  const dt = followAt > 0 ? (performance.now() - followAt) / 1000 : 0;
  followTarget = target;
  followShown = easePitchSpan(followShown, target, dt);
  followAt = performance.now();
  return followShown;
}

export function mountStage(root: HTMLElement, canvases: {
  pitch: HTMLCanvasElement;
  ribbon: HTMLCanvasElement;
  loudness: HTMLCanvasElement;
}): () => void {
  const pitch = new PitchGraph(canvases.pitch);
  const ribbon = new RibbonGraph(canvases.ribbon);
  const loudness = new LoudnessGraph(canvases.loudness);
  const resize = () => {
    pitch.resize();
    ribbon.resize();
    loudness.resize();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(root);
  let frame = 0;
  const paint = () => {
    const now = graphNow();
    const pitchSpan = visiblePitchSpan(now);
    const graphFrame = {
      pendingFrom: getPending() ? pendingFrom() : null,
      ranges: ranges(),
      levelFloor: getLevelFloor(),
      metronomeMarks: metronomeMarksForFrame(now),
      style: {
        distinguish: getDistinguish(),
        guides: getGuides(),
        pending: getPending(),
        scale: getScale(),
        pitchLines: getPitchLines(),
        ...(pitchSpan ? { pitchSpan } : {}),
      },
    };
    const a4 = getA4();
    pitch.setA4(a4);
    ribbon.setA4(a4);
    loudness.setA4(a4);
    pitch.draw(points, now, graphFrame, levels);
    ribbon.draw(points, levels, now, graphFrame);
    loudness.draw(points, levels, now, graphFrame);
    frame = requestAnimationFrame(paint);
  };
  frame = requestAnimationFrame(paint);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
