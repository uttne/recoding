import { describe, expect, it } from "vitest";
import { defaultPitchLines } from "../../pitch/model/graph";
import { loadSettings, normalizeSettings, saveSettings, type Settings } from "./preferences";

const defaults: Settings = {
  format: "wav",
  detector: "acf-basic",
  a4: 440,
  levelFloor: -40,
  ceilings: { acf2: 2000, swiftf0: 2000, mpm: 2000, pyin: 2000, crepe: 2000, "basic-mono": 2000 },
  view: "pitch",
  distinguish: false,
  guides: true,
  pending: false,
  scaleId: "chromatic",
  axisMode: "full",
  axisLow: 48,
  axisHigh: 72,
  axisOctaves: 2,
  micId: "",
  pitchLines: defaultPitchLines(),
  tempo: 60,
};

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("settings storage", () => {
  it("returns the defaults when nothing is stored", () => {
    expect(loadSettings(defaults, memory())).toEqual(defaults);
  });

  it("round-trips the choices that configure the screen", () => {
    const storage = memory();
    const saved: Settings = {
      ...defaults,
      format: "flac",
      detector: "crepe",
      a4: 442,
      levelFloor: -28,
      ceilings: { ...defaults.ceilings, acf2: 1500, crepe: 800 },
      view: "ribbon",
      distinguish: true,
      guides: false,
      pending: true,
      scaleId: "minor:9",
      axisMode: "follow",
      axisLow: 40,
      axisHigh: 64,
      axisOctaves: 1.5,
      micId: "mic-a",
      tempo: 144,
    };
    saveSettings(saved, storage);
    expect(loadSettings(defaults, storage)).toEqual(saved);
  });

  it("keeps valid fields when others are missing or out of range", () => {
    const next = normalizeSettings(
      {
        detector: "nope",
        format: "mp3",
        a4: 10,
        levelFloor: 12,
        view: "loudness",
        ceilings: { acf2: 9000, mpm: 500, crepe: "high" },
        scaleId: "not-a-scale",
        axisMode: "fixed",
        axisLow: 100,
        axisHigh: 20,
        axisOctaves: 9,
        micId: "mic-b",
        distinguish: "yes",
      },
      defaults,
    );
    expect(next.detector).toBe("acf-basic");
    expect(next.format).toBe("mp3");
    expect(next.a4).toBe(440);
    expect(next.levelFloor).toBe(-40);
    expect(next.view).toBe("loudness");
    expect(next.ceilings.acf2).toBe(2000);
    expect(next.ceilings.mpm).toBe(500);
    expect(next.ceilings.crepe).toBe(2000);
    expect(next.scaleId).toBe("chromatic");
    expect(next.axisMode).toBe("fixed");
    expect(next.axisHigh - next.axisLow).toBeGreaterThanOrEqual(12);
    expect(next.axisOctaves).toBe(5);
    expect(next.micId).toBe("mic-b");
    expect(next.distinguish).toBe(false);
  });

  it("keeps a level floor at either end and restores only that field when it is broken", () => {
    expect(normalizeSettings({ levelFloor: -60 }, defaults).levelFloor).toBe(-60);
    expect(normalizeSettings({ levelFloor: 0 }, defaults).levelFloor).toBe(0);
    const next = normalizeSettings({ levelFloor: -61, format: "flac", detector: "mpm" }, defaults);
    expect(next.levelFloor).toBe(-40);
    expect(next.format).toBe("flac");
    expect(next.detector).toBe("mpm");
    expect(normalizeSettings({ levelFloor: "loud" }, defaults).levelFloor).toBe(-40);
  });

  it("restores only the broken pitch-line field and keeps the rest", () => {
    const next = normalizeSettings(
      {
        format: "flac",
        detector: "pyin",
        pitchLines: {
          sparse: {
            main: { color: "nope", opacity: 0.4, dash: "dashed", width: 3 },
            middle: "wide",
          },
          dense: {
            guide: { opacity: 0, color: "rgb(1, 2, 3)", dash: "dotted", width: 0.5 },
            trace: { opacity: 2, color: "#123456", width: 9, dash: "wavy" },
          },
        },
      },
      defaults,
    );
    expect(next.format).toBe("flac");
    expect(next.detector).toBe("pyin");
    expect(next.a4).toBe(440);
    expect(next.pitchLines.sparse.main).toEqual({ color: "#f3ead7", opacity: 0.4, dash: "dashed", width: 3 });
    expect(next.pitchLines.sparse.middle).toEqual(defaults.pitchLines.sparse.middle);
    expect(next.pitchLines.sparse.guide).toEqual(defaults.pitchLines.sparse.guide);
    expect(next.pitchLines.sparse.trace).toEqual(defaults.pitchLines.sparse.trace);
    expect(next.pitchLines.dense.guide).toEqual({ color: "#010203", opacity: 0, dash: "dotted", width: 0.5 });
    expect(next.pitchLines.dense.trace.color).toBe("#123456");
    expect(next.pitchLines.dense.trace.opacity).toBe(defaults.pitchLines.dense.trace.opacity);
    expect(next.pitchLines.dense.trace.width).toBe(defaults.pitchLines.dense.trace.width);
    expect(next.pitchLines.dense.trace.dash).toBe(defaults.pitchLines.dense.trace.dash);
    expect(next.pitchLines.dense.main).toEqual(defaults.pitchLines.dense.main);
    expect(normalizeSettings({}, defaults).pitchLines).toEqual(defaults.pitchLines);
  });

  it("restores only a broken tempo and keeps the other choices", () => {
    expect(normalizeSettings({}, defaults).tempo).toBe(60);
    expect(normalizeSettings({ tempo: 30, format: "flac" }, defaults).tempo).toBe(30);
    expect(normalizeSettings({ tempo: 240 }, defaults).tempo).toBe(240);
    expect(normalizeSettings({ tempo: 90 }, defaults).tempo).toBe(90);
    const next = normalizeSettings({ tempo: 60.5, format: "flac", detector: "mpm" }, defaults);
    expect(next.tempo).toBe(60);
    expect(next.format).toBe("flac");
    expect(next.detector).toBe("mpm");
    expect(normalizeSettings({ tempo: "120", a4: 442 }, defaults).tempo).toBe(60);
    expect(normalizeSettings({ tempo: "120", a4: 442 }, defaults).a4).toBe(442);
    expect(normalizeSettings({ tempo: 29 }, defaults).tempo).toBe(60);
    expect(normalizeSettings({ tempo: 241 }, defaults).tempo).toBe(60);
    expect(normalizeSettings({ tempo: Number.NaN }, defaults).tempo).toBe(60);
  });

  it("uses the defaults when the stored text is not JSON", () => {
    const storage = memory();
    storage.setItem("pitch-recorder-settings", "{");
    expect(loadSettings(defaults, storage)).toEqual(defaults);
  });

  it("ignores a store that refuses to write", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => saveSettings(defaults, storage)).not.toThrow();
  });
});
