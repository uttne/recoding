import { hzToMidi, noteName } from "../../../audio/notes";
import type { DetectorId, PitchPoint } from "../../../audio/engine";
import { droppedByLevel, levelDbAt, type LevelSample } from "./loudness";
import { scaleRole, type ScaleChoice, type ScaleRole } from "./scale";

export const MIDI_LOW = 30;
export const MIDI_HIGH = 108;
export const WINDOW_SECONDS = 8;
/** Narrower than the one-CSS-pixel playhead at the right edge, and a different color. */
export const METRONOME_MARK_CSS = 0.5;
export const METRONOME_MARK_COLOR = "rgba(126, 208, 203, 0.9)";
const GUTTER = 56;

const COLOR: Record<DetectorId, string> = {
  acf2: "#e6a15c",
  "acf-basic": "#f2b48a",
  swiftf0: "#7ed0cb",
  mpm: "#e6d36a",
  pyin: "#c792ea",
  crepe: "#8eb6f0",
  "basic-mono": "#f0a0b4",
  "basic-poly": "#e07a6a",
};

/** One pitch color for the performance view. Detector hues stay behind the debug switch. */
export const UNIFIED_PITCH_COLOR = "#e6a15c";

function traceColor(detector: DetectorId, provisional: boolean): string {
  if (detector === "acf-basic") return provisional ? COLOR.acf2 : COLOR["basic-mono"];
  return COLOR[detector];
}

export function pointColor(detector: DetectorId, provisional: boolean, distinguish = true): string {
  if (!distinguish) return UNIFIED_PITCH_COLOR;
  return traceColor(detector, provisional);
}

export function detectorColor(detector: DetectorId): string {
  return COLOR[detector];
}

export function detectorLimitLabel(detector: DetectorId): string {
  return LIMIT_LABEL[detector];
}

/** Top of the pitch axis. Grows when a detector ceiling sits above C8. */
export function viewMidiHigh(ranges: GraphRanges | undefined, a4: number): number {
  if (!ranges) return MIDI_HIGH;
  let high = MIDI_HIGH;
  for (const range of Object.values(ranges.byDetector)) {
    high = Math.max(high, Math.ceil(hzToMidi(range.fmax, a4) + 1));
  }
  return high;
}

/** Semitones a segment may rise or fall before the line breaks. */
function joinLimit(detector: DetectorId, previousProvisional: boolean, provisional: boolean): number {
  if (detector === "basic-mono" || detector === "basic-poly") return 0.75;
  if (detector === "acf-basic" && !previousProvisional && !provisional) return 0.75;
  return 0.5;
}

const LIMIT_LABEL: Record<DetectorId, string> = {
  acf2: "ACF2+",
  "acf-basic": "ACF→Basic",
  swiftf0: "SwiftF0",
  mpm: "MPM",
  pyin: "pYIN",
  crepe: "Tiny-CREPE",
  "basic-mono": "Basic Pitch",
  "basic-poly": "Basic Pitch",
};

export type FrequencyRange = { fmin: number; fmax: number };

export type GraphRanges = {
  active: DetectorId;
  byDetector: Record<DetectorId, FrequencyRange>;
};

export type GraphStyle = {
  /** Paint each detector, and ACF2+ versus Basic, in its own color. */
  distinguish: boolean;
  /** Dim outside the active range and draw the limit lines. */
  guides: boolean;
  /** Wash the time that a lagging detector has not confirmed. */
  pending: boolean;
  /** Chord scale for the pitch grid. Omitted means every semitone. */
  scale?: ScaleChoice;
  /** Visible MIDI range. Omitted means the full axis. */
  pitchSpan?: { low: number; high: number };
  /** Sparse and dense pitch-line presets. Omitted uses the built-in defaults. */
  pitchLines?: PitchLineSettings;
};

export type GraphFrame = {
  pendingFrom?: number | null;
  ranges?: GraphRanges;
  /** Omitted style keeps the debug drawing used by the original graphs. */
  style?: GraphStyle;
  /** dBFS. A voiced point quieter than this breaks the line. Omitted draws every voiced point. */
  levelFloor?: number;
  /**
   * Metronome clicks on the same clock as `now`.
   * Drawn by the shared time axis. The loudness graph does not read this.
   */
  metronomeMarks?: readonly number[];
};

/** A pitch the time-pitch line keeps. Several voices can share one timestamp. */
export type VoicePoint = {
  time: number;
  hz: number;
  midi: number;
  detector: DetectorId;
  provisional: boolean;
};

/** One continuous stroke. A provisional color change starts a second voice that shares the boundary. */
export type PitchVoice = {
  detector: DetectorId;
  provisional: boolean;
  points: VoicePoint[];
};

const VOICE_GAP_SECONDS = 0.05;

export type VoiceOptions = {
  /** Start a new stroke where ACF2+ hands over to Basic. Default keeps that split. */
  splitProvisional?: boolean;
  /** Chunk levels. With `levelFloor`, a quieter voiced point is a break, not a missing sample. */
  levels?: readonly LevelSample[];
  /** dBFS. Omitted keeps every voiced point. */
  levelFloor?: number;
};

/**
 * Voices for the time-pitch line. Breaks on silence, a level below `levelFloor`, a gap over 50 ms,
 * a detector change, or a jump past the semitone limit.
 * With `splitProvisional: false`, an ACF2+→Basic handoff stays one stroke and uses the wider join.
 */
export function pitchVoices(
  points: readonly PitchPoint[],
  now: number,
  a4: number,
  options: VoiceOptions = {},
): PitchVoice[] {
  const split = options.splitProvisional !== false;
  const visible = points
    .filter((point) => now - point.time <= WINDOW_SECONDS && point.time <= now)
    .sort((a, b) => a.time - b.time);
  const voices: PitchVoice[] = [];
  type Open = { time: number; midi: number; detector: DetectorId; provisional: boolean; voice: PitchVoice };
  let open: Open[] = [];
  for (const point of visible) {
    const db = options.levels ? levelDbAt(options.levels, point.time) : null;
    const freqs = droppedByLevel(point, db, options.levelFloor)
      ? []
      : point.pitches?.length
        ? point.pitches.map((pitch) => pitch.hz)
        : point.hz == null
          ? []
          : [point.hz];
    if (freqs.length === 0) {
      open = [];
      continue;
    }
    const provisional = point.provisional === true;
    const used = new Set<number>();
    const next: Open[] = [];
    for (const hz of freqs) {
      const midi = hzToMidi(hz, a4);
      let best = -1;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < open.length; i++) {
        if (used.has(i) || open[i].detector !== point.detector || point.time - open[i].time > VOICE_GAP_SECONDS) continue;
        const limit = joinLimit(
          point.detector,
          split ? open[i].provisional : false,
          split ? provisional : false,
        );
        const dist = Math.abs(midi - open[i].midi);
        if (dist <= limit && dist <= bestDist) {
          best = i;
          bestDist = dist;
        }
      }
      const vertex: VoicePoint = { time: point.time, hz, midi, detector: point.detector, provisional };
      if (best >= 0) {
        used.add(best);
        const prev = open[best];
        const previous = prev.voice.points[prev.voice.points.length - 1];
        prev.voice.points.push(vertex);
        if (!split || prev.provisional === provisional) {
          next.push({ time: point.time, midi, detector: point.detector, provisional: prev.provisional, voice: prev.voice });
        } else {
          const voice: PitchVoice = { detector: point.detector, provisional, points: [{ ...previous }, vertex] };
          voices.push(voice);
          next.push({ time: point.time, midi, detector: point.detector, provisional, voice });
        }
      } else {
        const voice: PitchVoice = { detector: point.detector, provisional, points: [vertex] };
        voices.push(voice);
        next.push({ time: point.time, midi, detector: point.detector, provisional, voice });
      }
    }
    open = next;
  }
  return voices;
}

export type PitchTimeLayout = {
  ratio: number;
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
  midiLow: number;
  midiHigh: number;
};

/** Sung pitch stroke in CSS pixels. Thicker than every pitch-grid tier, even when the grid is opaque. */
export const PITCH_TRACE_CSS = 4.8;

/**
 * Sparse pitch-grid stroke in CSS pixels, before `devicePixelRatio`.
 * The steps stay far enough apart that each tier keeps its own pixel width
 * on a 1.25x display, and the sung trace stays thicker than the main line.
 * Main is C, or the scale root. Middle is another white key, or a chord tone.
 * Guide is a black key, or any other scale degree.
 */
export const PITCH_GRID_CSS = {
  main: 2.5,
  middle: 1.7,
  guide: 1,
} as const;

export type PitchGridTier = keyof typeof PITCH_GRID_CSS;

/** Sparse cream. Dense drawing lowers the alpha; the tiers still share one RGB. */
const PITCH_GRID_RGBA = "rgba(243,234,215,1)";

export const PITCH_GRID_COLOR: Record<PitchGridTier, string> = {
  main: PITCH_GRID_RGBA,
  middle: PITCH_GRID_RGBA,
  guide: PITCH_GRID_RGBA,
};

/** At this many lines, or fewer, drawing uses only the sparse preset. */
export const PITCH_LINE_SPARSE_COUNT = 12;
/** At this many lines, or more, drawing uses only the dense preset. */
export const PITCH_LINE_DENSE_COUNT = 48;

export const PITCH_LINE_WIDTH_MIN = 0.5;
export const PITCH_LINE_WIDTH_MAX = 8;

export const PITCH_LINE_ROLES = ["main", "middle", "guide", "trace"] as const;
export type PitchLineRole = (typeof PITCH_LINE_ROLES)[number];

export const PITCH_LINE_DASHES = ["solid", "dashed", "dotted"] as const;
export type PitchLineDash = (typeof PITCH_LINE_DASHES)[number];

export const PITCH_LINE_DENSITIES = ["sparse", "dense"] as const;
export type PitchLineDensity = (typeof PITCH_LINE_DENSITIES)[number];

export type PitchLineStyle = {
  /** `#rrggbb`. Opacity is stored beside it. */
  color: string;
  opacity: number;
  dash: PitchLineDash;
  /** CSS pixels, before `devicePixelRatio`. */
  width: number;
};

export type PitchLineSettings = Record<PitchLineDensity, Record<PitchLineRole, PitchLineStyle>>;

export type PitchStroke = {
  lineWidth: number;
  strokeStyle: string;
  lineDash: number[];
};

const PITCH_LINE_CREAM = "#f3ead7";
const PITCH_LINE_SUNG = "#e6a15c";

/** CSS-pixel dash lengths. Device pixels are this times `devicePixelRatio`. */
const PITCH_LINE_DASH_CSS: Record<PitchLineDash, readonly number[]> = {
  solid: [],
  dashed: [8, 5],
  dotted: [1.5, 3.5],
};

function pitchLine(color: string, opacity: number, width: number): PitchLineStyle {
  return { color, opacity, dash: "solid", width };
}

function createPitchLines(): PitchLineSettings {
  return {
    sparse: {
      main: pitchLine(PITCH_LINE_CREAM, 1, PITCH_GRID_CSS.main),
      middle: pitchLine(PITCH_LINE_CREAM, 1, PITCH_GRID_CSS.middle),
      guide: pitchLine(PITCH_LINE_CREAM, 1, PITCH_GRID_CSS.guide),
      trace: pitchLine(PITCH_LINE_SUNG, 1, PITCH_TRACE_CSS),
    },
    dense: {
      main: pitchLine(PITCH_LINE_CREAM, 0.28, PITCH_GRID_CSS.main),
      middle: pitchLine(PITCH_LINE_CREAM, 0.12, PITCH_GRID_CSS.middle),
      guide: pitchLine(PITCH_LINE_CREAM, 0.05, PITCH_GRID_CSS.guide),
      trace: pitchLine(PITCH_LINE_SUNG, 1, PITCH_TRACE_CSS),
    },
  };
}

const BUILTIN_PITCH_LINES = createPitchLines();

function copyPitchLine(style: PitchLineStyle): PitchLineStyle {
  return { ...style };
}

/** Built-in sparse and dense presets. Callers may edit the returned object. */
export function defaultPitchLines(): PitchLineSettings {
  return {
    sparse: {
      main: copyPitchLine(BUILTIN_PITCH_LINES.sparse.main),
      middle: copyPitchLine(BUILTIN_PITCH_LINES.sparse.middle),
      guide: copyPitchLine(BUILTIN_PITCH_LINES.sparse.guide),
      trace: copyPitchLine(BUILTIN_PITCH_LINES.sparse.trace),
    },
    dense: {
      main: copyPitchLine(BUILTIN_PITCH_LINES.dense.main),
      middle: copyPitchLine(BUILTIN_PITCH_LINES.dense.middle),
      guide: copyPitchLine(BUILTIN_PITCH_LINES.dense.guide),
      trace: copyPitchLine(BUILTIN_PITCH_LINES.dense.trace),
    },
  };
}

function isLineRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLineColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const text = value.trim();
  const hex = /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.exec(text);
  if (hex) {
    let body = hex[1];
    if (body.length === 3) body = body.split("").map((part) => part + part).join("");
    if (body.length === 8) body = body.slice(0, 6);
    return `#${body.toLowerCase()}`;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$/i.exec(text);
  if (!rgb) return fallback;
  const channels = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  if (channels.some((channel) => !Number.isInteger(channel) || channel > 255)) return fallback;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function normalizeLineNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
}

function normalizeLineDash(value: unknown, fallback: PitchLineDash): PitchLineDash {
  return typeof value === "string" && (PITCH_LINE_DASHES as readonly string[]).includes(value) ? (value as PitchLineDash) : fallback;
}

/** Keep valid pitch-line fields and replace only the broken ones with `fallback`. */
export function normalizePitchLines(raw: unknown, fallback: PitchLineSettings = defaultPitchLines()): PitchLineSettings {
  const source = isLineRecord(raw) ? raw : {};
  const result = defaultPitchLines();
  for (const density of PITCH_LINE_DENSITIES) {
    const group = isLineRecord(source[density]) ? source[density] : {};
    for (const role of PITCH_LINE_ROLES) {
      const item = isLineRecord(group[role]) ? group[role] : {};
      const base = fallback[density][role];
      result[density][role] = {
        color: normalizeLineColor(item.color, base.color),
        opacity: normalizeLineNumber(item.opacity, 0, 1, base.opacity),
        dash: normalizeLineDash(item.dash, base.dash),
        width: normalizeLineNumber(item.width, PITCH_LINE_WIDTH_MIN, PITCH_LINE_WIDTH_MAX, base.width),
      };
    }
  }
  return result;
}

/**
 * 0 on the sparse side, 1 on the dense side.
 * Counts between 12 and 48 use smoothstep.
 */
export function pitchLineBlend(count: number): number {
  if (!Number.isFinite(count) || count <= PITCH_LINE_SPARSE_COUNT) return 0;
  if (count >= PITCH_LINE_DENSE_COUNT) return 1;
  const t = (count - PITCH_LINE_SPARSE_COUNT) / (PITCH_LINE_DENSE_COUNT - PITCH_LINE_SPARSE_COUNT);
  return t * t * (3 - 2 * t);
}

/**
 * How many lines choose the density for this frame.
 * Chromatic uses the semitone width of the range, so C4–C5 is 12.
 * A scale uses the scale tones this frame actually draws. The sung line is not counted.
 */
export function pitchGridLineCount(midiLow: number, midiHigh: number, scale: ScaleChoice | undefined): number {
  if (!(midiHigh > midiLow)) return 0;
  if (!scale || scale.kind === "chromatic") return midiHigh - midiLow;
  const first = Math.ceil(midiLow);
  const last = Math.floor(midiHigh);
  let count = 0;
  for (let midi = first; midi <= last; midi++) {
    const pitchClass = ((midi % 12) + 12) % 12;
    if (scaleRole(pitchClass, scale)) count += 1;
  }
  return count;
}

function hexChannels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function mixHex(from: string, to: string, t: number): string {
  const a = hexChannels(from);
  const b = hexChannels(to);
  const channels = a.map((channel, index) => Math.round(channel + (b[index] - channel) * t));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function formatAlpha(alpha: number): string {
  const rounded = Math.round(alpha * 10000) / 10000;
  if (rounded === 0) return "0";
  if (rounded === 1) return "1";
  return String(rounded);
}

function strokeColor(style: PitchLineStyle): string {
  const [r, g, b] = hexChannels(style.color);
  const alpha = formatAlpha(style.opacity);
  if (alpha === "1" && style.color === PITCH_LINE_SUNG) return PITCH_LINE_SUNG;
  return `rgba(${r},${g},${b},${alpha})`;
}

function mixLine(sparse: PitchLineStyle, dense: PitchLineStyle, blend: number): PitchLineStyle {
  if (blend <= 0) return sparse;
  if (blend >= 1) return dense;
  return {
    color: mixHex(sparse.color, dense.color, blend),
    opacity: sparse.opacity + (dense.opacity - sparse.opacity) * blend,
    dash: blend < 0.5 ? sparse.dash : dense.dash,
    width: sparse.width + (dense.width - sparse.width) * blend,
  };
}

/** Resolved stroke. `count` is `pitchGridLineCount`. Width and dash are CSS pixels times `ratio`. */
export function pitchLineStroke(
  role: PitchLineRole,
  ratio: number,
  count = 0,
  lines?: PitchLineSettings,
): PitchStroke {
  const resolved = lines ?? BUILTIN_PITCH_LINES;
  const style = mixLine(resolved.sparse[role], resolved.dense[role], pitchLineBlend(count));
  return {
    lineWidth: style.width * ratio,
    strokeStyle: strokeColor(style),
    lineDash: PITCH_LINE_DASH_CSS[style.dash].map((length) => length * ratio),
  };
}

export function applyPitchStroke(ctx: CanvasRenderingContext2D, stroke: PitchStroke): void {
  ctx.lineWidth = stroke.lineWidth;
  ctx.strokeStyle = stroke.strokeStyle;
  ctx.setLineDash(stroke.lineDash);
  ctx.lineCap = stroke.lineDash.length > 0 ? "round" : "butt";
}

export function resetPitchStroke(ctx: CanvasRenderingContext2D): void {
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
}

const WHITE_KEY_PITCH_CLASS = new Set([2, 4, 5, 7, 9, 11]);

/** C is the heavy line. The other white keys sit between C and the black keys. */
export function chromaticGridTier(pitchClass: number): PitchGridTier {
  const pc = ((pitchClass % 12) + 12) % 12;
  if (pc === 0) return "main";
  if (WHITE_KEY_PITCH_CLASS.has(pc)) return "middle";
  return "guide";
}

/** Root, chord tone, then the remaining scale degree. Same weights as the chromatic grid. */
export function scaleGridTier(role: ScaleRole): PitchGridTier {
  if (role === "root") return "main";
  if (role === "chord") return "middle";
  return "guide";
}

export function pitchGridStroke(tier: PitchGridTier, ratio: number, count = 0, lines?: PitchLineSettings): PitchStroke {
  return pitchLineStroke(tier, ratio, count, lines);
}

export function pitchPixelRatio(): number {
  if (typeof window === "undefined") return 1;
  return window.devicePixelRatio || 1;
}

export function pitchTimeX(time: number, now: number, left: number, width: number): number {
  return left + ((time - (now - WINDOW_SECONDS)) / WINDOW_SECONDS) * width;
}

export function pitchY(midi: number, midiLow: number, midiHigh: number, top: number, height: number, clamp: boolean): number {
  const span = midiHigh - midiLow;
  const value = clamp ? Math.min(midiHigh, Math.max(midiLow, midi)) : midi;
  return top + ((midiHigh - value) / span) * height;
}

/** Grid, unconfirmed band, and detector limits shared by the time-pitch canvases. */
export function paintPitchTimeAxes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  now: number,
  a4: number,
  frame: GraphFrame = {},
): PitchTimeLayout {
  const pendingFrom = frame.style?.pending === false ? null : (frame.pendingFrom ?? null);
  const ranges = frame.ranges;
  const showGuides = frame.style?.guides !== false;
  const distinguish = frame.style?.distinguish !== false;
  const fullHigh = viewMidiHigh(ranges, a4);
  const requested = frame.style?.pitchSpan;
  const midiLow = requested && requested.high > requested.low ? requested.low : MIDI_LOW;
  const midiHigh = requested && requested.high > requested.low ? requested.high : fullHigh;
  const ratio = pitchPixelRatio();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#211c17";
  ctx.fillRect(0, 0, width, height);

  const plotLeft = GUTTER * ratio;
  const plotWidth = width - plotLeft - 12 * ratio;
  const plotTop = 16 * ratio;
  const plotHeight = height - 28 * ratio;
  const yAt = (midi: number) => pitchY(midi, midiLow, midiHigh, plotTop, plotHeight, true);
  const yOpen = (midi: number) => pitchY(midi, midiLow, midiHigh, plotTop, plotHeight, false);

  ctx.font = `${12 * ratio}px "Segoe UI", "Yu Gothic UI", sans-serif`;
  ctx.textBaseline = "middle";

  const scale = frame.style?.scale ?? { kind: "chromatic" as const };
  const lineCount = pitchGridLineCount(midiLow, midiHigh, scale);
  const pitchLines = frame.style?.pitchLines;
  for (let midi = Math.ceil(midiLow); midi <= Math.floor(midiHigh); midi++) {
    const y = yAt(midi);
    const pitchClass = ((midi % 12) + 12) % 12;
    if (scale.kind === "chromatic") {
      const tier = chromaticGridTier(pitchClass);
      applyPitchStroke(ctx, pitchGridStroke(tier, ratio, lineCount, pitchLines));
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotLeft + plotWidth, y);
      ctx.stroke();
      if (tier === "main") {
        const octave = Math.floor(midi / 12) - 1;
        ctx.fillStyle = "rgba(243,234,215,0.72)";
        ctx.textAlign = "right";
        ctx.fillText(`C${octave}`, plotLeft - 8 * ratio, y);
      }
      continue;
    }
    const role = scaleRole(pitchClass, scale);
    if (!role) continue;
    applyPitchStroke(ctx, pitchGridStroke(scaleGridTier(role), ratio, lineCount, pitchLines));
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotLeft + plotWidth, y);
    ctx.stroke();
    if (role !== "root") continue;
    ctx.fillStyle = "rgba(243,234,215,0.86)";
    ctx.textAlign = "right";
    ctx.fillText(noteName(midi), plotLeft - 8 * ratio, y);
  }
  resetPitchStroke(ctx);

  if (pendingFrom != null && pendingFrom < now && ranges) {
    const xFor = (time: number) => pitchTimeX(time, now, plotLeft, plotWidth);
    const x0 = Math.max(plotLeft, Math.min(plotLeft + plotWidth, xFor(pendingFrom)));
    const x1 = plotLeft + plotWidth;
    if (x1 > x0) {
      ctx.save();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = distinguish ? (ranges.active === "acf-basic" ? COLOR.acf2 : COLOR[ranges.active]) : UNIFIED_PITCH_COLOR;
      ctx.fillRect(x0, plotTop, x1 - x0, plotHeight);
      ctx.restore();
    }
  }

  if (ranges && showGuides) {
    const active = ranges.byDetector[ranges.active];
    const yMax = yOpen(hzToMidi(active.fmax, a4));
    const yMin = yOpen(hzToMidi(active.fmin, a4));
    const bottom = plotTop + plotHeight;
    ctx.fillStyle = "rgba(8, 6, 4, 0.72)";
    if (yMax > plotTop) {
      const edge = Math.min(yMax, bottom);
      ctx.fillRect(plotLeft, plotTop, plotWidth, edge - plotTop);
    }
    if (yMin < bottom) {
      const edge = Math.max(yMin, plotTop);
      ctx.fillRect(plotLeft, edge, plotWidth, bottom - edge);
    }
    drawLimit(ctx, active.fmin, ranges.active, "下限", "left", plotLeft, plotTop, plotWidth, plotHeight, ratio, a4, yOpen, distinguish);
    drawLimit(ctx, active.fmax, ranges.active, "上限", "right", plotLeft, plotTop, plotWidth, plotHeight, ratio, a4, yOpen, distinguish);
  }

  paintMetronomeMarks(ctx, frame.metronomeMarks, now, plotLeft, plotTop, plotWidth, plotHeight, ratio);

  return { ratio, plotLeft, plotTop, plotWidth, plotHeight, midiLow, midiHigh };
}

function paintMetronomeMarks(
  ctx: CanvasRenderingContext2D,
  marks: readonly number[] | undefined,
  now: number,
  left: number,
  top: number,
  width: number,
  height: number,
  ratio: number,
): void {
  if (!marks || marks.length === 0) return;
  const oldest = now - WINDOW_SECONDS;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = METRONOME_MARK_COLOR;
  ctx.lineWidth = METRONOME_MARK_CSS * ratio;
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
  for (const time of marks) {
    if (time < oldest || time > now) continue;
    const x = pitchTimeX(time, now, left, width);
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + height);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLimit(
  ctx: CanvasRenderingContext2D,
  hz: number,
  detector: DetectorId,
  edge: "下限" | "上限",
  align: "left" | "right",
  left: number,
  top: number,
  width: number,
  height: number,
  ratio: number,
  a4: number,
  yOpen: (midi: number) => number,
  distinguish: boolean,
): void {
  const y = yOpen(hzToMidi(hz, a4));
  if (y < top || y > top + height) return;
  const color = distinguish ? COLOR[detector] : UNIFIED_PITCH_COLOR;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 * ratio;
  ctx.setLineDash([7 * ratio, 5 * ratio]);
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(left + width, y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.font = `${12 * ratio}px "Segoe UI", "Yu Gothic UI", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = y + 16 * ratio > top + height ? "bottom" : "top";
  const note = noteName(hzToMidi(hz, a4));
  const label = distinguish ? `${detectorLimitLabel(detector)} ${edge} ${note}` : `${edge} ${note}`;
  const x = align === "left" ? left + 10 * ratio : left + width - 10 * ratio;
  const textY = ctx.textBaseline === "top" ? y + 5 * ratio : y - 5 * ratio;
  ctx.fillText(label, x, textY);
  ctx.restore();
}

export class PitchGraph {
  private readonly ctx: CanvasRenderingContext2D;
  private a4 = 440;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas を初期化できません");
    this.ctx = ctx;
  }

  setA4(a4: number): void {
    this.a4 = a4;
  }

  resize(): void {
    const ratio = pitchPixelRatio();
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.floor(width * ratio));
    this.canvas.height = Math.max(1, Math.floor(height * ratio));
  }

  draw(points: PitchPoint[], now: number, frame: GraphFrame = {}, levels: readonly LevelSample[] = []): void {
    const layout = paintPitchTimeAxes(this.ctx, this.canvas.width, this.canvas.height, now, this.a4, frame);
    const { ctx } = this;
    const { ratio, plotLeft, plotTop, plotWidth, plotHeight, midiLow, midiHigh } = layout;
    const distinguish = frame.style?.distinguish !== false;
    const trace = distinguish
      ? null
      : pitchLineStroke(
          "trace",
          ratio,
          pitchGridLineCount(midiLow, midiHigh, frame.style?.scale),
          frame.style?.pitchLines,
        );
    ctx.lineWidth = trace ? trace.lineWidth : PITCH_TRACE_CSS * ratio;
    ctx.setLineDash(trace ? trace.lineDash : []);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const voice of pitchVoices(points, now, this.a4, {
      splitProvisional: distinguish,
      levels,
      levelFloor: frame.levelFloor,
    })) {
      ctx.beginPath();
      ctx.strokeStyle = trace ? trace.strokeStyle : pointColor(voice.detector, voice.provisional, distinguish);
      const first = voice.points[0];
      ctx.moveTo(pitchTimeX(first.time, now, plotLeft, plotWidth), pitchY(first.midi, midiLow, midiHigh, plotTop, plotHeight, true));
      for (let i = 1; i < voice.points.length; i++) {
        const point = voice.points[i];
        ctx.lineTo(
          pitchTimeX(point.time, now, plotLeft, plotWidth),
          pitchY(point.midi, midiLow, midiHigh, plotTop, plotHeight, true),
        );
      }
      ctx.stroke();
    }

    const playhead = plotLeft + plotWidth;
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(243,234,215,0.35)";
    ctx.lineWidth = ratio;
    ctx.beginPath();
    ctx.moveTo(playhead, plotTop);
    ctx.lineTo(playhead, plotTop + plotHeight);
    ctx.stroke();
  }
}
