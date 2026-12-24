import { Button } from "../../ui/index.ts";
import { Composer, type ComposerViews } from "./composer.tsx";
import { MessageLog } from "./message-log.tsx";
import { OlderNotice } from "./older-notice.tsx";
import { toRows } from "./rows.ts";
import type { StepRef } from "./tool-group.tsx";
import { withTurns } from "./turns.ts";
import { useMessages } from "./use-messages.ts";
import { useRun } from "./use-run.ts";

export type ChatViewProps = ComposerViews & {
  /** Called when the user picks a tool row. */
  readonly onOpenStep?: (step: StepRef) => void;
};

const note = "py-2 text-center text-muted";
/** Where the log's column stands, when there is no log to put in it. */
const column = "mx-auto flex max-w-chat-max flex-col items-center gap-2 px-8 pt-6 max-phone:px-3";

type LogProps = Pick<ChatViewProps, "onOpenStep"> & {
  readonly log: ReturnType<typeof useMessages>;
  readonly run: ReturnType<typeof useRun>;
};

function Log({ log, run, onOpenStep }: LogProps) {
  const { threadId, messages, loading, failed, retry, older } = log;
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
  const shown = withTurns(messages, run.turns);
  if (!threadId || shown.length === 0)
    return <p className={`${column} ${note}`}>Nothing on the wire yet.</p>;
  // Keyed, so that each thread has a list and a scroll position of its own.
  return (
    <>
      <MessageLog
        key={threadId}
        threadId={threadId}
        rows={toRows(shown)}
        older={older}
        onOpenStep={onOpenStep}
        onRetry={run.busy ? undefined : run.retry}
        onAnswer={run.answer}
        latestTurn={run.turns.at(-1)?.id}
      />
      <OlderNotice older={older} />
    </>
  );
}

/** The open thread as June's log, with the composer under it. */
export function ChatView({ onOpenStep, ...views }: ChatViewProps) {
  const log = useMessages();
  const run = useRun(log.threadId);
  return (
    <section aria-label="Chat" className="flex h-full flex-col">
      <div className="relative min-h-0 flex-1">
        <Log log={log} run={run} {...(onOpenStep ? { onOpenStep } : {})} />
      </div>
      <Composer
        threadId={log.threadId}
        busy={run.busy}
        asking={run.asking}
        onSend={run.send}
        onStop={run.stop}
        {...views}
      />
    </section>
  );
}
