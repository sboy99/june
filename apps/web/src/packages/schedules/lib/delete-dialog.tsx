import { Button, Dialog } from "../../ui/index.ts";

type DeleteDialogProps = {
  readonly name: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDelete: () => void;
};

export function DeleteDialog({ name, open, onOpenChange, onDelete }: DeleteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${name}?`}
      description="It stops running and its settings are gone. Past runs stay in the log."
    >
      <Button onClick={() => onOpenChange(false)}>Leave it</Button>
      <Button
        variant="danger"
        onClick={() => {
          onOpenChange(false);
          onDelete();
        }}
      >
        Delete
      </Button>
    </Dialog>
  );
}
