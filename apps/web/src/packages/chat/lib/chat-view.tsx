import { Button } from "../../ui/index.ts";
import { MessageRow } from "./message-row.tsx";
import { toRows } from "./rows.ts";
import { type StepRef, ToolGroup } from "./tool-group.tsx";
import { useMessages } from "./use-messages.ts";

export type ChatViewProps = {
  /** Called when the user picks a tool row. */
  readonly onOpenStep?: (step: StepRef) => void;
};

const note = "py-2 text-center text-muted";

function Log({ onOpenStep }: ChatViewProps) {
  const { messages, loading, failed, retry } = useMessages();
  if (failed) {
    return (
      <div className="flex flex-col items-center gap-2">
        <p role="alert" className={note}>
          The log didn't load.
        </p>
        <Button onClick={retry}>Retry</Button>
      </div>
    );
  }
  if (loading) return <p className={note}>Reading the log.</p>;
  if (messages.length === 0) return <p className={note}>Nothing on the wire yet.</p>;
  return toRows(messages).map((row) =>
    row.type === "tools" ? (
      <ToolGroup key={row.key} steps={row.steps} onOpenStep={onOpenStep} />
    ) : (
      <MessageRow key={row.key} message={row.message} />
    ),
  );
}

/** The open thread as June's log. */
export function ChatView({ onOpenStep }: ChatViewProps) {
  return (
    <section aria-label="Chat" className="h-full overflow-auto">
      <div className="mx-auto flex max-w-chat-max flex-col gap-4 px-8 pt-6 pb-6 max-phone:px-3">
        <Log {...(onOpenStep ? { onOpenStep } : {})} />
      </div>
    </section>
  );
}
