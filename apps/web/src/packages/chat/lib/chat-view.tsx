import { Button } from "../../ui/index.ts";
import { MessageLog } from "./message-log.tsx";
import { OlderNotice } from "./older-notice.tsx";
import { toRows } from "./rows.ts";
import type { StepRef } from "./tool-group.tsx";
import { useMessages } from "./use-messages.ts";

export type ChatViewProps = {
  /** Called when the user picks a tool row. */
  readonly onOpenStep?: (step: StepRef) => void;
};

const note = "py-2 text-center text-muted";
/** Where the log's column stands, when there is no log to put in it. */
const column = "mx-auto flex max-w-chat-max flex-col items-center gap-2 px-8 pt-6 max-phone:px-3";

function Log({ onOpenStep }: ChatViewProps) {
  const { threadId, messages, loading, failed, retry, older } = useMessages();
  if (failed) {
    return (
      <div className={column}>
        <p role="alert" className={note}>
          The log didn't load.
        </p>
        <Button onClick={retry}>Retry</Button>
      </div>
    );
  }
  if (loading) return <p className={`${column} ${note}`}>Reading the log.</p>;
  if (!threadId || messages.length === 0)
    return <p className={`${column} ${note}`}>Nothing on the wire yet.</p>;
  // Keyed, so that each thread has a list and a scroll position of its own.
  return (
    <>
      <MessageLog
        key={threadId}
        threadId={threadId}
        rows={toRows(messages)}
        older={older}
        onOpenStep={onOpenStep}
      />
      <OlderNotice older={older} />
    </>
  );
}

/** The open thread as June's log. */
export function ChatView({ onOpenStep }: ChatViewProps) {
  return (
    <section aria-label="Chat" className="relative h-full">
      <Log {...(onOpenStep ? { onOpenStep } : {})} />
    </section>
  );
}
