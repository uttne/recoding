import type { PitchPoint } from "../../../audio/engine";
import { hzToMidi, noteName } from "../../../audio/notes";
import { droppedByLevel } from "../../pitch/model/loudness";

const HEADER = "time_s,detector,pitch_hz,midi,note,confidence,voiced";

export type PitchCsvRow = { point: PitchPoint; db: number | null };

/**
 * Same columns and level gate as the in-memory CSV download.
 * `origin` is subtracted from each point time so a take can start at 0 seconds.
 * An unvoiced row keeps the historical field spacing from that download.
 */
export function formatPitchCsv(
  rows: readonly PitchCsvRow[],
  options: { floor: number; a4: number; origin: number },
): string {
  const lines = [HEADER];
  for (const row of rows) {
    const point = row.point;
    if (droppedByLevel(point, row.db, options.floor)) continue;
    const time = (point.time - options.origin).toFixed(4);
    const events = point.pitches?.length
      ? point.pitches
      : point.hz == null
        ? []
        : [{ hz: point.hz, confidence: point.confidence }];
    if (events.length === 0) {
      lines.push(`${time},${point.detector},,,${point.confidence.toFixed(3)},false`);
      continue;
    }
    for (const event of events) {
      const midi = hzToMidi(event.hz, options.a4);
      lines.push(
        [time, point.detector, event.hz.toFixed(2), midi.toFixed(3), noteName(midi), event.confidence.toFixed(3), "true"].join(","),
      );
    }
  }
  return `\uFEFF${lines.join("\n")}\n`;
}
