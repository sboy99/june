import { useTheme } from "../../theme/index.ts";
import { Button, Dialog } from "../../ui/index.ts";

export type ResetDialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
};

export function ResetDialog({ open, onOpenChange }: ResetDialogProps) {
  const { theme, setTheme } = useTheme();

  function reset() {
    try {
      localStorage.clear();
      // The theme stays: storing the current one again puts it back.
      setTheme(theme);
    } catch (error) {
      console.warn("Could not clear the stored data.", error);
    }
    // What is held in memory goes with the page.
    location.reload();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Reset local data?"
      description="Everything saved in this browser is cleared and June reloads. Your theme stays."
    >
      <Button onClick={() => onOpenChange(false)}>Leave it</Button>
      <Button variant="danger" onClick={reset}>
        Reset
      </Button>
    </Dialog>
  );
}
