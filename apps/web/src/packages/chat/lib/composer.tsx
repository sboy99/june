import type { SessionId } from "@june/contracts/ids";
import { useRef } from "react";
import { MessageInput, SendOrStop } from "./composer-controls.tsx";
import { ComposerMenu } from "./composer-menu.tsx";
import { MemoryChips } from "./memory-chips.tsx";
import { useComposerActions } from "./use-composer-actions.ts";
import { type Send, useComposerDraft } from "./use-composer-draft.ts";

export type ComposerViews = {
  /** Opens a new schedule with what is typed. Without it, "Schedule this…" is disabled. */
  readonly onSchedule?: (prompt: string) => void;
  /** Shows the run just sent. Without it, "Visualize next send" is disabled. */
  readonly onVisualize?: () => void;
};

type ComposerProps = ComposerViews & {
  /** Undefined when there is no thread to send to. */
  readonly threadId: SessionId | undefined;
  /** June is still answering: the draft waits, and Send becomes Stop. */
  readonly busy: boolean;
  /** An ask is open: it is answered before anything more is written or sent. */
  readonly asking: boolean;
  readonly onSend: Send;
  readonly onStop: () => void;
};

/** Where a message is written. Enter sends it, Shift+Enter starts a new line. */
export function Composer(props: ComposerProps) {
  const { threadId, busy, asking, onSend, onStop, onSchedule, onVisualize } = props;
  const input = useRef<HTMLTextAreaElement>(null);
  const { draft, chips, ready, write, removeChip, send, sendNow } = useComposerDraft({
    threadId,
    busy: busy || asking,
    onSend,
    onVisualize,
  });
  const { menu, note } = useComposerActions({
    threadId,
    busy: busy || asking,
    draft,
    input,
    onSend: sendNow,
    onSchedule,
    canVisualize: Boolean(onVisualize),
  });

  const stop = () => {
    onStop();
    // Stop goes when June does: the focus goes back to where the next message is written.
    input.current?.focus();
  };

  return (
    <div className="mx-auto w-full max-w-chat-max px-8 pb-3 max-phone:px-3">
      <p aria-live="polite" className="text-small text-muted">
        {note}
      </p>
      <MemoryChips chips={chips} onRemove={removeChip} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex items-end gap-4 rounded-lg border border-border bg-panel py-2p5 pr-2p5 pl-4 focus-within:border-accent"
      >
        <ComposerMenu {...menu} />
        <MessageInput ref={input} value={draft} locked={asking} onWrite={write} onEnter={send} />
        <SendOrStop busy={busy} ready={ready} onStop={stop} />
      </form>
    </div>
  );
}
