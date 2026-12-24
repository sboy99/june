import type { KeyboardEvent, Ref } from "react";
import { Button } from "../../ui/index.ts";

type MessageInputProps = {
  readonly ref: Ref<HTMLTextAreaElement>;
  readonly value: string;
  /** An ask is open, which the placeholder says. */
  readonly locked: boolean;
  readonly onWrite: (text: string) => void;
  readonly onEnter: () => void;
};

export function MessageInput({ ref, value, locked, onWrite, onEnter }: MessageInputProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // An Enter that picks a word from an input method is part of the typing.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  };
  return (
    <textarea
      ref={ref}
      aria-label="Message June"
      placeholder={locked ? "Answer the ask first." : "Tell June where you need to be…"}
      disabled={locked}
      rows={1}
      value={value}
      onChange={(event) => onWrite(event.target.value)}
      onKeyDown={onKeyDown}
      className="my-0p5 max-h-[5lh] min-w-0 flex-1 resize-none field-sizing-content bg-transparent text-chat outline-none placeholder:text-subtle"
    />
  );
}

type SendOrStopProps = {
  readonly busy: boolean;
  /** There is something to send. */
  readonly ready: boolean;
  readonly onStop: () => void;
};

export function SendOrStop({ busy, ready, onStop }: SendOrStopProps) {
  // Keyed, so that a click on Stop can never submit the form as Send.
  return busy ? (
    <Button key="stop" onClick={onStop}>
      Stop
    </Button>
  ) : (
    <Button key="send" type="submit" variant="primary" disabled={!ready}>
      Send <span aria-hidden="true">⏎</span>
    </Button>
  );
}
