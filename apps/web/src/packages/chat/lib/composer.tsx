import { type FormEvent, type KeyboardEvent, useRef } from "react";
import { Button } from "../../ui/index.ts";
import { useDraftStore } from "./drafts.ts";

type ComposerProps = {
  /** Undefined when there is no thread to send to. */
  readonly threadId: string | undefined;
  /** June is still answering: the draft waits, and Send becomes Stop. */
  readonly busy: boolean;
  readonly onSend: (text: string) => void;
  readonly onStop: () => void;
};

/** Where a message is written. Enter sends it, Shift+Enter starts a new line. */
export function Composer({ threadId, busy, onSend, onStop }: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const draft = useDraftStore((state) => (threadId ? (state.drafts[threadId] ?? "") : ""));
  const write = useDraftStore((state) => state.write);
  const text = draft.trim();
  const ready = Boolean(threadId && text) && !busy;

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (!threadId || !ready) return;
    write(threadId, "");
    onSend(text);
  };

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
      <form
        onSubmit={send}
        className="flex items-end gap-4 rounded-lg border border-border bg-panel py-2p5 pr-2p5 pl-4 focus-within:border-accent"
      >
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
