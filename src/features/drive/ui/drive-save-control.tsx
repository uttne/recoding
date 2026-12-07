import { useState } from "react";
import { reloadRecordings } from "@/entities/session/model/recording";
import { sessionPorts } from "@/entities/session/model/runtime";
import { useSessionSlice } from "@/entities/session/model/use-session";
import { saveSelectedRecording } from "../model/drive";
import { DriveSaveButton } from "./drive-save-button";

let saving = false;

export function DriveSaveControl() {
  const selectedId = useSessionSlice((state) => state.selectedId);
  const [busy, setBusy] = useState(false);

  return (
    <DriveSaveButton
      disabled={selectedId == null || busy}
      onSave={() => {
        if (!selectedId || saving) return;
        const id = selectedId;
        saving = true;
        setBusy(true);
        const notify = (message: string) => {
          const ports = sessionPorts();
          ports.setStatus(message);
          ports.publish();
        };
        void (async () => {
          try {
            const result = await saveSelectedRecording(id, notify);
            if (result === "missing-recording") await reloadRecordings();
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            notify(`Google Drive に保存できませんでした: ${message}`);
          } finally {
            saving = false;
            setBusy(false);
          }
        })();
      }}
    />
  );
}
