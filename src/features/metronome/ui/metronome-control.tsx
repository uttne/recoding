import { TEMPO_MAX, TEMPO_MIN } from "@/entities/session/model/preferences";
import { Button } from "@/shared/ui/button";
import { NumberField } from "@/shared/ui/number-field";

export function MetronomeControl({
  running,
  tempo,
  onStart,
  onStop,
  onTempo,
}: {
  running: boolean;
  tempo: number;
  onStart: () => void;
  onStop: () => void;
  onTempo: (tempo: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        aria-pressed={running}
        className={running ? "border-ink/40 bg-ink/10" : undefined}
        onClick={running ? onStop : onStart}
      >
        {running ? "メトロノームを停止" : "メトロノームを開始"}
      </Button>
      <label
        className="flex min-h-11 items-center gap-1 rounded-full border border-line bg-panel pr-1 pl-3 text-sm"
        htmlFor="metronome-tempo"
      >
        <span className="text-muted">テンポ</span>
        <NumberField
          id="metronome-tempo"
          inputLabel="テンポ"
          min={TEMPO_MIN}
          max={TEMPO_MAX}
          step={1}
          value={tempo}
          onCommit={onTempo}
          align="right"
        />
      </label>
    </div>
  );
}
