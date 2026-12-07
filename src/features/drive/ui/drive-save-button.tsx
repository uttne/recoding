import { Button } from "@/shared/ui/button";

export function DriveSaveButton({ disabled, onSave }: { disabled: boolean; onSave: () => void }) {
  return (
    <Button type="button" className="w-full whitespace-nowrap" disabled={disabled} onClick={onSave}>
      Google Drive に保存
    </Button>
  );
}
