import { Toast as ToastPrimitive } from "radix-ui";
import { Button } from "./button.tsx";
import { floating } from "./recipes.ts";

/** How long a toast, and so its Undo, stays. */
const DURATION_MS = 5000;

export type ToastProps = {
  readonly open: boolean;
  /** Called with `false` when it times out, is dismissed or is undone. */
  readonly onOpenChange: (open: boolean) => void;
  /** What happened. */
  readonly message: string;
  /**
   * Identifies the call. Give every new toast a new one, even with the same words: that starts the
   * time again.
   */
  readonly toastId: string | number;
  /** Gives the toast its Undo button. */
  readonly onUndo?: () => void;
};

export function Toast({ open, onOpenChange, message, toastId, onUndo }: ToastProps) {
  return (
    <ToastPrimitive.Provider duration={DURATION_MS}>
      <ToastPrimitive.Root
        key={toastId}
        open={open}
        onOpenChange={onOpenChange}
        // The Undo button brings its own room on the right.
        className={`flex items-center gap-3 py-1p5 pl-4 text-body ${onUndo ? "pr-1p5" : "pr-4"} ${floating}`}
      >
        <ToastPrimitive.Description>{message}</ToastPrimitive.Description>
        {onUndo ? (
          <ToastPrimitive.Action asChild altText="Undo">
            <Button onClick={onUndo}>Undo</Button>
          </ToastPrimitive.Action>
        ) : null}
      </ToastPrimitive.Root>
      {/* Bottom centre, above the status bar. */}
      <ToastPrimitive.Viewport className="fixed bottom-[calc(var(--size-statusbar)+var(--space-3))] left-1/2 z-60 w-max max-w-[calc(100%-var(--space-8))] -translate-x-1/2" />
    </ToastPrimitive.Provider>
  );
}
