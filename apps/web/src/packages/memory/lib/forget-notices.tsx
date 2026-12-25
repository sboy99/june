import { useEffect, useRef } from "react";
import { useForgets, useForgetsState } from "../../api/react.ts";
import { Button, floating } from "../../ui/index.ts";

const notice = `flex items-center gap-3 py-1p5 pl-4 pr-1p5 text-body ${floating}`;
const stack = "flex flex-col items-center gap-2";

type UndoNoticeProps = {
  readonly name: string;
  readonly onUndo: () => void;
};

/** Takes focus as it appears: the row that was forgotten took it away, and the window is short. */
function UndoNotice({ name, onUndo }: UndoNoticeProps) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <div className={notice}>
      <p>Forgot {name}.</p>
      <Button ref={button} aria-label={`Undo forgetting ${name}`} onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}

/**
 * An Undo for every forget still inside its window, newest first, and every forget that failed.
 * The app renders it outside its views, so both stay whichever view is open.
 */
export function ForgetNotices() {
  const { pending, failed } = useForgetsState();
  const { undo, dismiss } = useForgets();
  return (
    // Bottom centre, above the status bar.
    <div
      className={`fixed bottom-[calc(var(--size-statusbar)+var(--space-3))] left-1/2 z-60 w-max max-w-[calc(100%-var(--space-8))] -translate-x-1/2 ${stack}`}
    >
      {failed.map(({ id, name }) => (
        <div key={id} className={notice}>
          <p role="alert" className="text-error-text">
            June didn't forget {name}. Try again.
          </p>
          <Button onClick={() => dismiss(id)}>Dismiss</Button>
        </div>
      ))}
      <div role="status" className={stack}>
        {pending
          .toReversed()
          .map(({ id, name, undoable }) =>
            undoable ? <UndoNotice key={id} name={name} onUndo={() => undo(id)} /> : null,
          )}
      </div>
    </div>
  );
}
