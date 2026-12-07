import { describe, expect, it } from "vitest";
import type { PitchPoint } from "../../../audio/engine";
import { hzToMidi, noteName } from "../../../audio/notes";
import { formatPitchCsv, type PitchCsvRow } from "./pitch-csv";

function row(point: PitchPoint, db: number | null = -10): PitchCsvRow {
  return { point, db };
}

function point(overrides: Partial<PitchPoint> = {}): PitchPoint {
  return { time: 12.5, hz: 440, confidence: 0.5, detector: "acf2", ...overrides };
}

describe("formatPitchCsv", () => {
  it("keeps the download columns and counts time from the take start", () => {
    const text = formatPitchCsv([row(point())], { floor: -40, a4: 440, origin: 10 });
    expect(text).toBe("\uFEFFtime_s,detector,pitch_hz,midi,note,confidence,voiced\n2.5000,acf2,440.00,69.000,A4,0.500,true\n");
  });

  it("leaves session time unchanged when the origin is zero", () => {
    const text = formatPitchCsv([row(point({ time: 1.25 }))], { floor: -40, a4: 440, origin: 0 });
    expect(text).toContain("\n1.2500,acf2,440.00,69.000,A4,0.500,true\n");
  });

  it("writes an unvoiced row with the same spacing as the download", () => {
    const text = formatPitchCsv([row(point({ time: 4, hz: null, confidence: 0.2 }), -50)], {
      floor: -40,
      a4: 440,
      origin: 1,
    });
    expect(text).toContain("\n3.0000,acf2,,,0.200,false\n");
  });

  it("drops voiced rows below the level floor and keeps silence", () => {
    const text = formatPitchCsv(
      [row(point({ time: 2, hz: 440 }), -50), row(point({ time: 3, hz: null, confidence: 0.1 }), -50)],
      { floor: -40, a4: 440, origin: 0 },
    );
    expect(text).toBe("\uFEFFtime_s,detector,pitch_hz,midi,note,confidence,voiced\n3.0000,acf2,,,0.100,false\n");
  });

  it("writes one row per polyphonic note", () => {
    const lower = { hz: 554.37, confidence: 0.4 };
    const text = formatPitchCsv(
      [
        row(
          point({
            time: 8,
            detector: "basic-poly",
            pitches: [
              { hz: 440, confidence: 0.8 },
              lower,
            ],
          }),
        ),
      ],
      { floor: -40, a4: 440, origin: 8 },
    );
    const midi = hzToMidi(lower.hz, 440);
    const lines = text.replace(/^\uFEFF/, "").trimEnd().split("\n");
    expect(lines[0]).toBe("time_s,detector,pitch_hz,midi,note,confidence,voiced");
    expect(lines[1]).toBe("0.0000,basic-poly,440.00,69.000,A4,0.800,true");
    expect(lines[2]).toBe(
      `0.0000,basic-poly,${lower.hz.toFixed(2)},${midi.toFixed(3)},${noteName(midi)},0.400,true`,
    );
  });
});
