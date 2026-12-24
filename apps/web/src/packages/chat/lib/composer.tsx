import type { Attachment } from "@june/contracts/threads";
import { type FormEvent, type KeyboardEvent, useRef } from "react";
import { Button } from "../../ui/index.ts";
import { ComposerMenu } from "./composer-menu.tsx";
import { type Chip, useDraftStore } from "./drafts.ts";
import { MemoryChips } from "./memory-chips.tsx";
import { useComposerActions } from "./use-composer-actions.ts";

const NONE: readonly Chip[] = [];

export type ComposerViews = {
  /** Opens a new schedule with what is typed. Without it, "Schedule this…" is disabled. */
  readonly onSchedule?: (prompt: string) => void;
  /** Shows the run just sent. Without it, "Visualize next send" is disabled. */
  readonly onVisualize?: () => void;
};

type ComposerProps = ComposerViews & {
  /** Undefined when there is no thread to send to. */
  readonly threadId: string | undefined;
  /** June is still answering: the draft waits, and Send becomes Stop. */
  readonly busy: boolean;
  readonly onSend: (text: string, attachments?: readonly Attachment[]) => void;
  readonly onStop: () => void;
};

/** Where a message is written. Enter sends it, Shift+Enter starts a new line. */
export function Composer(props: ComposerProps) {
  const { threadId, busy, onSend, onStop, onSchedule, onVisualize } = props;
  const draft = useDraftStore((state) => (threadId ? (state.drafts[threadId] ?? "") : ""));
  const chips = useDraftStore((state) => (threadId ? (state.chips[threadId] ?? NONE) : NONE));
  const write = useDraftStore((state) => state.write);
  const setChips = useDraftStore((state) => state.setChips);
  const input = useRef<HTMLTextAreaElement>(null);
  const text = draft.trim();
  const ready = Boolean(threadId && text) && !busy;

  /** Every send goes through here, so that "Visualize next send" catches whichever comes next. */
  const sendNow = (message: string, attachments?: readonly Attachment[]) => {
    onSend(message, attachments);
    const { visualizeNext, setVisualizeNext } = useDraftStore.getState();
    if (!visualizeNext || !onVisualize) return;
    setVisualizeNext(false);
    onVisualize();
  };

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (!threadId || !ready) return;
    write(threadId, "");
    setChips(threadId, NONE);
    sendNow(
      text,
      chips.map(({ memoryId }) => ({ type: "memory", memoryId })),
    );
  };

  const { menu, note } = useComposerActions({
    threadId,
    busy,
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

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // An Enter that picks a word from an input method is part of the typing.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <div className="mx-auto w-full max-w-chat-max px-8 pb-3 max-phone:px-3">
      <p aria-live="polite" className="text-small text-muted">
        {note}
      </p>
      <MemoryChips
        chips={chips}
        onRemove={({ memoryId }) =>
          threadId &&
          setChips(
            threadId,
            chips.filter((chip) => chip.memoryId !== memoryId),
          )
        }
      />
      <form
        onSubmit={send}
        className="flex items-end gap-4 rounded-lg border border-border bg-panel py-2p5 pr-2p5 pl-4 focus-within:border-accent"
      >
        <ComposerMenu {...menu} />
        <textarea
          ref={input}
          aria-label="Message June"
          placeholder="Tell June where you need to be…"
          rows={1}
          value={draft}
          onChange={(event) => threadId && write(threadId, event.target.value)}
          onKeyDown={onKeyDown}
          className="my-0p5 max-h-[5lh] min-w-0 flex-1 resize-none field-sizing-content bg-transparent text-chat outline-none placeholder:text-subtle"
        />
        {/* Keyed, so that a click on Stop can never submit the form as Send. */}
        {busy ? (
          <Button key="stop" onClick={stop}>
            Stop
          </Button>
        ) : (
          <Button key="send" type="submit" variant="primary" disabled={!ready}>
            Send <span aria-hidden="true">⏎</span>
          </Button>
        )}
      </form>
    </div>
  );
}
