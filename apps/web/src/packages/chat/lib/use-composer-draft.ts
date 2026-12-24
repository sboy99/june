import type { SessionId } from "@june/contracts/ids";
import type { Attachment } from "@june/contracts/threads";
import { type Chip, useDraftStore } from "./drafts.ts";

const NONE: readonly Chip[] = [];

export type Send = (text: string, attachments?: readonly Attachment[]) => void;

type ComposerDraftOptions = {
  readonly threadId: SessionId | undefined;
  readonly busy: boolean;
  readonly onSend: Send;
  readonly onVisualize: (() => void) | undefined;
};

/** What is written and attached for a thread, and the ways it is sent. */
export function useComposerDraft({ threadId, busy, onSend, onVisualize }: ComposerDraftOptions) {
  const draft = useDraftStore((state) => (threadId ? (state.drafts[threadId] ?? "") : ""));
  const chips = useDraftStore((state) => (threadId ? (state.chips[threadId] ?? NONE) : NONE));
  const write = useDraftStore((state) => state.write);
  const setChips = useDraftStore((state) => state.setChips);
  const text = draft.trim();
  const ready = Boolean(threadId && text) && !busy;

  /** Every send goes through here, so that "Visualize next send" catches whichever comes next. */
  const sendNow: Send = (message, attachments) => {
    onSend(message, attachments);
    const { visualizeNext, setVisualizeNext } = useDraftStore.getState();
    if (!visualizeNext || !onVisualize) return;
    setVisualizeNext(false);
    onVisualize();
  };

  return {
    draft,
    chips,
    ready,
    sendNow,
    write: (next: string) => {
      if (threadId) write(threadId, next);
    },
    removeChip: ({ memoryId }: Chip) => {
      if (!threadId) return;
      setChips(
        threadId,
        chips.filter((chip) => chip.memoryId !== memoryId),
      );
    },
    /** Sends what is written, and empties the composer. */
    send: () => {
      if (!threadId || !ready) return;
      write(threadId, "");
      setChips(threadId, NONE);
      sendNow(
        text,
        chips.map(({ memoryId }) => ({ type: "memory", memoryId })),
      );
    },
  };
}
