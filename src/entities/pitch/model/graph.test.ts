import { afterEach, describe, expect, it, vi } from "vitest";
import type { PitchPoint } from "../../../audio/engine";
import {
  METRONOME_MARK_COLOR,
  METRONOME_MARK_CSS,
  PITCH_GRID_CSS,
  PITCH_TRACE_CSS,
  PitchGraph,
  defaultPitchLines,
  paintPitchTimeAxes,
  pitchGridLineCount,
  pitchGridStroke,
  pitchLineBlend,
  pitchLineStroke,
  pitchVoices,
  type GraphStyle,
} from "./graph";

function point(partial: Partial<PitchPoint> & Pick<PitchPoint, "time" | "hz">): PitchPoint {
  return {
    confidence: 1,
    detector: "acf2",
    ...partial,
  };
}

describe("pitchVoices", () => {
  it("joins a small step and breaks a jump, a long gap, and silence", () => {
    const now = 1.1;
    expect(pitchVoices([point({ time: 1, hz: 440 }), point({ time: 1.02, hz: 450 })], now, 440)).toHaveLength(1);
    expect(pitchVoices([point({ time: 1, hz: 440 }), point({ time: 1.02, hz: 880 })], now, 440)).toHaveLength(2);
    expect(pitchVoices([point({ time: 1, hz: 440 }), point({ time: 1.06, hz: 440 })], now, 440).map((voice) => voice.points.length)).toEqual([
      1, 1,
    ]);
    expect(
      pitchVoices(
        [point({ time: 1, hz: 440 }), point({ time: 1.01, hz: null }), point({ time: 1.02, hz: 440 })],
        now,
        440,
      ),
    ).toHaveLength(2);
  });

  it("lets Basic Pitch bridge a wider step than ACF2+", () => {
    const hz = 440 * 2 ** (0.7 / 12);
    const pair = (detector: PitchPoint["detector"]) =>
      pitchVoices(
        [
          point({ time: 1, hz: 440, detector }),
          point({ time: 1.02, hz, detector }),
        ],
        1.02,
        440,
      );
    expect(pair("basic-mono")).toHaveLength(1);
    expect(pair("acf2")).toHaveLength(2);
  });

  it("shares the boundary when a provisional color takes over", () => {
    const voices = pitchVoices(
      [
        point({ time: 1, hz: 440, detector: "acf-basic", provisional: true }),
        point({ time: 1.01, hz: 440, detector: "acf-basic", provisional: false }),
      ],
      1.01,
      440,
    );
    expect(voices.map((voice) => voice.provisional)).toEqual([true, false]);
    expect(voices[0].points.map((item) => item.time)).toEqual([1, 1.01]);
    expect(voices[1].points.map((item) => item.time)).toEqual([1, 1.01]);
  });

  it("keeps an ACF2+ to Basic handoff as one stroke when the colors are unified", () => {
    const voices = pitchVoices(
      [
        point({ time: 1, hz: 440, detector: "acf-basic", provisional: true }),
        point({ time: 1.01, hz: 440, detector: "acf-basic", provisional: false }),
      ],
      1.01,
      440,
      { splitProvisional: false },
    );
    expect(voices).toHaveLength(1);
    expect(voices[0].points.map((item) => item.time)).toEqual([1, 1.01]);
  });

  it("breaks on a quiet chunk and would join if that point were only removed", () => {
    const now = 1.08;
    const notes = [1, 1.02, 1.04, 1.06, 1.08].map((time) => point({ time, hz: 440 }));
    const levels = notes.map((note, index) => ({ time: note.time, rms: 10 ** ((index === 2 ? -52 : -18) / 20) }));
    const gated = pitchVoices(notes, now, 440, { levels, levelFloor: -40 });
    expect(gated.map((voice) => voice.points.map((item) => item.time))).toEqual([[1, 1.02], [1.06, 1.08]]);
    const removed = pitchVoices([notes[0], notes[1], notes[3], notes[4]], now, 440);
    expect(removed).toHaveLength(1);
    expect(removed[0].points.map((item) => item.time)).toEqual([1, 1.02, 1.06, 1.08]);
  });

  it("uses chunk loudness for every detector and ignores confidence", () => {
    const now = 1.02;
    const voices = pitchVoices(
      [
        point({ time: 1, hz: 440, confidence: 0.99, detector: "crepe" }),
        point({ time: 1.02, hz: 442, confidence: 0.05, detector: "mpm" }),
      ],
      now,
      440,
      {
        levels: [
          { time: 1, rms: 10 ** (-55 / 20) },
          { time: 1.02, rms: 10 ** (-12 / 20) },
        ],
        levelFloor: -40,
      },
    );
    expect(voices).toHaveLength(1);
    expect(voices[0].detector).toBe("mpm");
    expect(voices[0].points.map((item) => item.time)).toEqual([1.02]);
  });

  it("keeps a chord at the floor and breaks when the same chunk is quieter", () => {
    const chord = (time: number) =>
      point({
        time,
        hz: 440,
        detector: "basic-poly",
        pitches: [
          { hz: 440, confidence: 1 },
          { hz: 554, confidence: 1 },
        ],
      });
    const kept = pitchVoices([chord(1)], 1, 440, { levels: [{ time: 1, rms: 10 ** (-40 / 20) }], levelFloor: -40 });
    expect(kept).toHaveLength(2);
    const broken = pitchVoices([chord(1), chord(1.02), chord(1.04)], 1.04, 440, {
      levels: [
        { time: 1, rms: 10 ** (-15 / 20) },
        { time: 1.02, rms: 10 ** (-50 / 20) },
        { time: 1.04, rms: 10 ** (-15 / 20) },
      ],
      levelFloor: -40,
    });
    expect(broken.every((voice) => voice.points.length === 1)).toBe(true);
    expect(broken.filter((voice) => voice.points[0].time === 1.02)).toHaveLength(0);
  });
});

type RecordedStroke = {
  lineWidth: number;
  strokeStyle: string;
  lineDash: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

function recordingContext(): { ctx: CanvasRenderingContext2D; strokes: RecordedStroke[] } {
  const strokes: RecordedStroke[] = [];
  let lineWidth = 1;
  let strokeStyle = "";
  let lineDash: number[] = [];
  let x0 = 0;
  let y0 = 0;
  let x1 = 0;
  let y1 = 0;
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, prop) {
      if (prop === "stroke") return () => strokes.push({ lineWidth, strokeStyle, lineDash: [...lineDash], x0, y0, x1, y1 });
      if (prop === "setLineDash") {
        return (segments: number[]) => {
          lineDash = [...segments];
        };
      }
      if (prop === "moveTo") {
        return (x: number, y: number) => {
          x0 = x;
          y0 = y;
          x1 = x;
          y1 = y;
        };
      }
      if (prop === "lineTo") {
        return (x: number, y: number) => {
          x1 = x;
          y1 = y;
        };
      }
      return () => undefined;
    },
    set(_target, prop, value) {
      if (prop === "lineWidth") lineWidth = Number(value);
      if (prop === "strokeStyle") strokeStyle = String(value);
      return true;
    },
  });
  return { ctx, strokes };
}

const octave: GraphStyle = {
  guides: false,
  pending: false,
  distinguish: false,
  pitchSpan: { low: 60, high: 72 },
};

const GRID_COLOR = "rgba(243,234,215,1)";

function horizontalGrid(strokes: RecordedStroke[]): RecordedStroke[] {
  return strokes.filter((stroke) => stroke.y0 === stroke.y1);
}

describe("pitch grid weight", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws C thicker than the other white keys, and those thicker than the black keys", () => {
    const { ctx, strokes } = recordingContext();
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, { style: { ...octave, scale: { kind: "chromatic" } } });
    const grid = horizontalGrid(strokes);
    const c = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("main", 1).lineWidth);
    const white = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("middle", 1).lineWidth);
    const black = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("guide", 1).lineWidth);
    expect(c).toHaveLength(2);
    expect(white).toHaveLength(6);
    expect(black).toHaveLength(5);
    expect(c.length + white.length + black.length).toBe(grid.length);
    expect(grid.every((stroke) => stroke.strokeStyle === GRID_COLOR)).toBe(true);
    expect(pitchGridStroke("main", 1).strokeStyle).toBe(GRID_COLOR);
    expect(pitchGridStroke("middle", 1).strokeStyle).toBe(GRID_COLOR);
    expect(pitchGridStroke("guide", 1).strokeStyle).toBe(GRID_COLOR);
    expect(c[0].lineWidth).toBeGreaterThan(white[0].lineWidth);
    expect(white[0].lineWidth).toBeGreaterThan(black[0].lineWidth);
    expect(PITCH_GRID_CSS.main).toBeGreaterThan(PITCH_GRID_CSS.middle);
    expect(PITCH_GRID_CSS.middle).toBeGreaterThan(PITCH_GRID_CSS.guide);
    expect(PITCH_GRID_CSS.guide).toBeGreaterThanOrEqual(1);
  });

  it("draws the root thicker than chord tones, and those thicker than the other scale tones", () => {
    const { ctx, strokes } = recordingContext();
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, {
      style: { ...octave, scale: { kind: "chord", root: 0, quality: "major" } },
    });
    const grid = horizontalGrid(strokes);
    const root = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("main", 1).lineWidth);
    const chord = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("middle", 1).lineWidth);
    const degree = grid.filter((stroke) => stroke.lineWidth === pitchGridStroke("guide", 1).lineWidth);
    expect(strokes).toHaveLength(8);
    expect(root).toHaveLength(2);
    expect(chord).toHaveLength(2);
    expect(degree).toHaveLength(4);
    expect(root.length + chord.length + degree.length).toBe(grid.length);
    expect(grid.every((stroke) => stroke.strokeStyle === GRID_COLOR)).toBe(true);
    expect(root[0].lineWidth).toBeGreaterThan(chord[0].lineWidth);
    expect(chord[0].lineWidth).toBeGreaterThan(degree[0].lineWidth);
    expect(pitchGridStroke("main", 1).strokeStyle).toBe(GRID_COLOR);
    expect(pitchGridStroke("middle", 1).strokeStyle).toBe(GRID_COLOR);
    expect(pitchGridStroke("guide", 1).strokeStyle).toBe(GRID_COLOR);
  });

  it("multiplies every grid tier by the device pixel ratio", () => {
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    const { ctx, strokes } = recordingContext();
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, { style: { ...octave, scale: { kind: "chromatic" } } });
    const grid = horizontalGrid(strokes);
    const c = grid.filter((stroke) => stroke.lineWidth === PITCH_GRID_CSS.main * 2);
    const white = grid.filter((stroke) => stroke.lineWidth === PITCH_GRID_CSS.middle * 2);
    const black = grid.filter((stroke) => stroke.lineWidth === PITCH_GRID_CSS.guide * 2);
    expect(c).toHaveLength(2);
    expect(white).toHaveLength(6);
    expect(black).toHaveLength(5);
    expect(black[0].lineWidth).toBeGreaterThan(1);
    expect(grid.every((stroke) => stroke.strokeStyle === GRID_COLOR)).toBe(true);
  });
});

describe("PitchGraph", () => {
  it("strokes the sung pitch thicker than the heaviest grid line", () => {
    const { ctx, strokes } = recordingContext();
    const canvas = {
      width: 800,
      height: 400,
      clientWidth: 800,
      clientHeight: 400,
      getContext: () => ctx,
    };
    const graph = new PitchGraph(canvas as unknown as HTMLCanvasElement);
    graph.draw([point({ time: 1, hz: 440 }), point({ time: 1.02, hz: 442 })], 1.02);
    const trace = strokes.filter((stroke) => stroke.strokeStyle === "#e6a15c");
    const grid = strokes.filter((stroke) => stroke.y0 === stroke.y1);
    expect(trace).toHaveLength(1);
    expect(trace[0].lineWidth).toBe(PITCH_TRACE_CSS);
    expect(trace[0].lineWidth).toBeGreaterThan(Math.max(...grid.map((stroke) => stroke.lineWidth)));
    expect(trace[0].lineWidth).toBeGreaterThan(PITCH_GRID_CSS.main);
  });

  it("paints the unified trace in orange, apart from the cream grid", () => {
    const { ctx, strokes } = recordingContext();
    const canvas = {
      width: 800,
      height: 400,
      clientWidth: 800,
      clientHeight: 400,
      getContext: () => ctx,
    };
    const graph = new PitchGraph(canvas as unknown as HTMLCanvasElement);
    graph.draw([point({ time: 1, hz: 440, detector: "mpm" }), point({ time: 1.02, hz: 442, detector: "mpm" })], 1.02, {
      style: { distinguish: false, guides: false, pending: false },
    });
    const trace = strokes.filter((stroke) => stroke.strokeStyle === "#e6a15c");
    const grid = strokes.filter((stroke) => stroke.strokeStyle.startsWith("rgba(243,234,215"));
    expect(trace).toHaveLength(1);
    expect(strokes.some((stroke) => stroke.strokeStyle === "#e6d36a")).toBe(false);
    expect(trace[0].lineWidth).toBeGreaterThan(Math.max(...grid.map((stroke) => stroke.lineWidth)));
  });
});

describe("pitch line density", () => {
  it("counts a chromatic octave as twelve semitones and a scale by the tones it draws", () => {
    expect(pitchGridLineCount(60, 72, { kind: "chromatic" })).toBe(12);
    expect(pitchGridLineCount(30, 108, { kind: "chromatic" })).toBe(78);
    expect(pitchGridLineCount(60, 72, { kind: "chord", root: 0, quality: "major" })).toBe(8);
    expect(pitchGridLineCount(0, 48, { kind: "chord", root: 0, quality: "major" })).toBe(29);
  });

  it("stays on the sparse side through 12 lines and the dense side from 48", () => {
    expect(pitchLineBlend(12)).toBe(0);
    expect(pitchLineBlend(0)).toBe(0);
    expect(pitchLineBlend(48)).toBe(1);
    expect(pitchLineBlend(78)).toBe(1);
    expect(pitchLineBlend(30)).toBeCloseTo(0.5, 5);
    const midpoint = pitchGridStroke("main", 1, 30);
    expect(midpoint.strokeStyle).toBe("rgba(243,234,215,0.64)");
    expect(midpoint.lineWidth).toBe(PITCH_GRID_CSS.main);
  });

  it("switches the dash at the middle of the blend and keeps interpolating width", () => {
    const lines = defaultPitchLines();
    lines.sparse.main = { color: "#ff0000", opacity: 1, dash: "dashed", width: 1 };
    lines.dense.main = { color: "#0000ff", opacity: 0, dash: "dotted", width: 7 };
    const below = pitchGridStroke("main", 2, 29, lines);
    const above = pitchGridStroke("main", 2, 30, lines);
    expect(below.lineDash).toEqual([16, 10]);
    expect(above.lineDash).toEqual([3, 7]);
    expect(below.lineWidth).toBeLessThan(above.lineWidth);
    expect(above.lineWidth).toBeCloseTo((1 + (7 - 1) * pitchLineBlend(30)) * 2, 5);
    expect(pitchLineStroke("trace", 1, 12).strokeStyle).toBe("#e6a15c");
    expect(pitchLineStroke("trace", 1, 12).lineDash).toEqual([]);
  });

  it("draws the full chromatic axis with the dense preset", () => {
    const { ctx, strokes } = recordingContext();
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, { style: { guides: false, pending: false, distinguish: false } });
    const grid = horizontalGrid(strokes);
    expect(grid).toHaveLength(79);
    for (const tier of ["main", "middle", "guide"] as const) {
      const stroke = pitchGridStroke(tier, 1, 78);
      const rows = grid.filter((line) => line.lineWidth === stroke.lineWidth);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((line) => line.strokeStyle === stroke.strokeStyle && line.lineDash.length === 0)).toBe(true);
    }
    expect(pitchGridStroke("guide", 1, 78).strokeStyle).toBe("rgba(243,234,215,0.05)");
  });

  it("uses the edited preset on the next draw for both ends of the blend", () => {
    const lines = defaultPitchLines();
    lines.sparse.guide = { color: "#00ff00", opacity: 1, dash: "dashed", width: 3 };
    lines.dense.main = { color: "#336699", opacity: 0.5, dash: "dotted", width: 4 };
    const { ctx, strokes } = recordingContext();
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, {
      style: { ...octave, pitchLines: lines, scale: { kind: "chromatic" } },
    });
    const sparseGuide = pitchGridStroke("guide", 1, 12, lines);
    const guides = horizontalGrid(strokes).filter((stroke) => stroke.lineWidth === sparseGuide.lineWidth);
    expect(guides.length).toBeGreaterThan(0);
    expect(guides.every((stroke) => stroke.strokeStyle === "rgba(0,255,0,1)" && stroke.lineDash.join() === "8,5")).toBe(true);

    strokes.length = 0;
    paintPitchTimeAxes(ctx, 800, 400, 1, 440, {
      style: { guides: false, pending: false, distinguish: false, pitchLines: lines },
    });
    const denseMain = pitchGridStroke("main", 1, 78, lines);
    const mains = horizontalGrid(strokes).filter((stroke) => stroke.lineWidth === denseMain.lineWidth);
    expect(mains.length).toBeGreaterThan(0);
    expect(mains.every((stroke) => stroke.strokeStyle === denseMain.strokeStyle && stroke.lineDash.join() === denseMain.lineDash.join())).toBe(
      true,
    );
  });

  it("keeps detector colors when distinguish is on and uses the sung setting when it is off", () => {
    const lines = defaultPitchLines();
    lines.sparse.trace = { color: "#112233", opacity: 1, dash: "solid", width: 6 };
    lines.dense.trace = { color: "#112233", opacity: 0.4, dash: "dashed", width: 6 };
    const draw = (style: GraphStyle) => {
      const { ctx, strokes } = recordingContext();
      const canvas = {
        width: 800,
        height: 400,
        clientWidth: 800,
        clientHeight: 400,
        getContext: () => ctx,
      };
      new PitchGraph(canvas as unknown as HTMLCanvasElement).draw(
        [point({ time: 1, hz: 440, detector: "mpm" }), point({ time: 1.02, hz: 442, detector: "mpm" })],
        1.02,
        { style },
      );
      return strokes.find((stroke) => stroke.x0 !== stroke.x1 && stroke.y0 !== stroke.y1);
    };
    const split = draw({ ...octave, distinguish: true, pitchLines: lines });
    expect(split?.strokeStyle).toBe("#e6d36a");
    expect(split?.lineWidth).toBe(PITCH_TRACE_CSS);
    expect(split?.lineDash).toEqual([]);
    const unified = draw({ ...octave, distinguish: false, pitchLines: lines });
    expect(unified?.strokeStyle).toBe("rgba(17,34,51,1)");
    expect(unified?.lineWidth).toBe(6);
  });
});

function metronomeMarks(strokes: RecordedStroke[]): RecordedStroke[] {
  return strokes.filter((stroke) => stroke.strokeStyle === METRONOME_MARK_COLOR && stroke.x0 === stroke.x1);
}

describe("metronome marks", () => {
  const quiet = { guides: false, pending: false, distinguish: false } as const;

  it("draws clicks inside the window and leaves the grid colors alone", () => {
    const { ctx, strokes } = recordingContext();
    const now = 8;
    paintPitchTimeAxes(ctx, 800, 400, now, 440, {
      metronomeMarks: [now - 8, now - 4, now, now - 8.01, now + 0.01],
      style: { ...octave, ...quiet, scale: { kind: "chromatic" } },
    });
    const marks = metronomeMarks(strokes);
    const grid = horizontalGrid(strokes);
    expect(marks).toHaveLength(3);
    expect(marks.every((stroke) => stroke.lineWidth === METRONOME_MARK_CSS && stroke.y0 !== stroke.y1)).toBe(true);
    expect(grid).toHaveLength(13);
    expect(grid.every((stroke) => stroke.strokeStyle === GRID_COLOR)).toBe(true);
    const xs = marks.map((stroke) => stroke.x0).sort((a, b) => a - b);
    expect(xs[1] - xs[0]).toBeCloseTo(xs[2] - xs[1], 5);
    expect(xs[1] - xs[0]).toBeGreaterThan(0);
  });

  it("slides a click left as now advances and stays thinner than the playhead", () => {
    const { ctx, strokes } = recordingContext();
    const canvas = {
      width: 800,
      height: 400,
      clientWidth: 800,
      clientHeight: 400,
      getContext: () => ctx,
    };
    const graph = new PitchGraph(canvas as unknown as HTMLCanvasElement);
    const click = 4;
    graph.draw([], 8, { metronomeMarks: [click], style: quiet });
    const first = metronomeMarks(strokes);
    const playhead = strokes.filter((stroke) => stroke.strokeStyle === "rgba(243,234,215,0.35)" && stroke.x0 === stroke.x1);
    expect(first).toHaveLength(1);
    expect(playhead).toHaveLength(1);
    expect(first[0].lineWidth).toBeLessThan(playhead[0].lineWidth);
    expect(playhead[0].lineWidth).toBe(1);
    expect(first[0].x0).toBeLessThan(playhead[0].x0);
    expect(Math.abs(first[0].y1 - first[0].y0)).toBeCloseTo(Math.abs(playhead[0].y1 - playhead[0].y0), 5);

    strokes.length = 0;
    graph.draw([], 10, { metronomeMarks: [click], style: quiet });
    const later = metronomeMarks(strokes);
    expect(later).toHaveLength(1);
    expect(later[0].x0).toBeLessThan(first[0].x0);
    expect(later[0].strokeStyle).toBe(METRONOME_MARK_COLOR);
    expect(later[0].lineWidth).toBe(METRONOME_MARK_CSS);
  });
});
