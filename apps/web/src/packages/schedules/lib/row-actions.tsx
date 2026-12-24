import type { Schedule } from "@june/contracts/schedules";
import { useState } from "react";
import { Button, Switch } from "../../ui/index.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import type { ScheduleActions } from "./use-schedule-actions.ts";

type RowActionsProps = {
  readonly schedule: Schedule;
  readonly actions: Omit<ScheduleActions, "error">;
  /** Told the button that asked, to hand the focus back to. */
  readonly onEdit: (opener: HTMLElement) => void;
};

/** The switch and the buttons of one Schedule's row, with the delete confirm. */
export function RowActions({ schedule: { name, status }, actions, onEdit }: RowActionsProps) {
  const { runNow, running, setActive, remove } = actions;
  const [confirming, setConfirming] = useState(false);
  const runLabel = running ? "Running…" : "Run now";
  return (
    <>
      <div className="ml-auto flex items-center gap-3">
        <Switch
          label={`${name} active`}
          checked={status === "active"}
          onCheckedChange={setActive}
        />
        {/* The name starts with the words on the button, as speech input reads them. */}
        <Button aria-label={`${runLabel}: ${name}`} disabled={running} onClick={runNow}>
          {runLabel}
        </Button>
        <Button aria-label={`Edit ${name}`} onClick={(event) => onEdit(event.currentTarget)}>
          Edit
        </Button>
        <Button aria-label={`Delete ${name}`} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </div>
      <DeleteDialog name={name} open={confirming} onOpenChange={setConfirming} onDelete={remove} />
    </>
  );
}
