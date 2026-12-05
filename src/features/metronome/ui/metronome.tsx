import { useState } from "react";
import { setTempo } from "@/entities/session/model/session";
import { graphNow, metronomeIsRunning, recordMetronomeMark, startMetronome, stopMetronome } from "@/entities/session/model/stage";
import { useSessionSlice } from "@/entities/session/model/use-session";
import { MetronomeControl } from "./metronome-control";

export function Metronome() {
  const tempo = useSessionSlice((state) => state.tempo);
  const [running, setRunning] = useState(false);

  function start() {
    void startMetronome(() => {
      recordMetronomeMark(graphNow());
    })
      .then(() => setRunning(metronomeIsRunning()))
      .catch(() => setRunning(false));
  }

  function stop() {
    stopMetronome();
    setRunning(false);
  }

  return <MetronomeControl running={running} tempo={tempo} onStart={start} onStop={stop} onTempo={setTempo} />;
}
