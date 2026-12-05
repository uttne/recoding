import { afterEach, describe, expect, it, vi } from "vitest";
import type { PitchEngine } from "../../../audio/engine";
import { bindRuntime } from "../../../entities/session/model/runtime";
import { getTempo, setTempo } from "../../../entities/session/model/settings";
import {
  metronomeIsRunning,
  metronomeMarksForFrame,
  recordMetronomeMark,
  startMetronome,
  stopMetronome,
} from "../../../entities/session/model/stage";

class FakeContext {
  state: AudioContextState = "suspended";
  currentTime = 0;
  destination = {};

  resume(): Promise<void> {
    this.state = "running";
    return Promise.resolve();
  }

  createOscillator(): OscillatorNode {
    return {
      type: "sine",
      frequency: { setValueAtTime() {} },
      connect() {},
      start() {},
      stop() {},
    } as unknown as OscillatorNode;
  }

  createGain(): GainNode {
    return {
      gain: {
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
    } as unknown as GainNode;
  }
}

describe("metronome", () => {
  afterEach(() => {
    stopMetronome();
    setTempo(60);
    metronomeMarksForFrame(1e15);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function bind(): void {
    bindRuntime({
      engine: {} as PitchEngine,
      publish() {},
      getClock: () => 0,
      setClock() {},
      getEngagedAt: () => 0,
      setEngagedAt() {},
      setStatus() {},
      resetReadout() {},
      setArmingMic() {},
    });
  }

  it("stays stopped until start, and a tempo change replaces the wait", async () => {
    bind();
    vi.stubGlobal("window", { AudioContext: FakeContext });
    vi.useFakeTimers();
    expect(metronomeIsRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(metronomeIsRunning()).toBe(false);

    const ticks: number[] = [];
    await startMetronome(() => ticks.push(ticks.length));
    expect(ticks).toHaveLength(1);
    expect(getTempo()).toBe(60);
    setTempo(240);
    await vi.advanceTimersByTimeAsync(249);
    expect(ticks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(ticks).toHaveLength(2);
    expect(getTempo()).toBe(240);
  });

  it("does not keep a shorter remainder when the new interval is longer", async () => {
    bind();
    vi.stubGlobal("window", { AudioContext: FakeContext });
    vi.useFakeTimers();
    setTempo(240);
    const ticks: number[] = [];
    await startMetronome(() => ticks.push(ticks.length));
    await vi.advanceTimersByTimeAsync(100);
    setTempo(60);
    await vi.advanceTimersByTimeAsync(200);
    expect(ticks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(800);
    expect(ticks).toHaveLength(2);
  });

  it("rounds a typed tempo and leaves an out-of-range value unchanged", () => {
    bind();
    setTempo(60.4);
    expect(getTempo()).toBe(60);
    setTempo(60.5);
    expect(getTempo()).toBe(61);
    setTempo(10);
    expect(getTempo()).toBe(61);
    setTempo(Number.NaN);
    expect(getTempo()).toBe(61);
    setTempo(240);
    expect(getTempo()).toBe(240);
  });

  it("keeps click times after stop until they leave the window", () => {
    bind();
    recordMetronomeMark(2);
    recordMetronomeMark(2);
    recordMetronomeMark(6);
    recordMetronomeMark(30);
    stopMetronome();
    expect([...metronomeMarksForFrame(8)]).toEqual([2, 6]);
    expect([...metronomeMarksForFrame(8)]).toEqual([2, 6]);
    expect([...metronomeMarksForFrame(15)]).toEqual([]);
  });
});
