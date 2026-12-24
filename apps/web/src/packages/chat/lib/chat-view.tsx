import { Button } from "../../ui/index.ts";
import type { AskChannel } from "./ask-channel.ts";
import type { OnAnswer } from "./ask-row.tsx";
import { isOpenAsk } from "./asks.ts";
import { withAsks } from "./asks-view.ts";
import { Composer, type ComposerViews } from "./composer.tsx";
import { MessageLog } from "./message-log.tsx";
import { OlderNotice } from "./older-notice.tsx";
import { type ShownMessage, toRows } from "./rows.ts";
import type { StepRef } from "./tool-group.tsx";
import { withTurns } from "./turns.ts";
import { useAsks } from "./use-asks.ts";
import { useMessages } from "./use-messages.ts";
import { useRun } from "./use-run.ts";

export type ChatViewProps = ComposerViews & {
  /** Tells the other tabs of an answer at once. Without it, they hear of it from June. */
  readonly channel?: AskChannel;
  /** Called when the user picks a tool row. */
  readonly onOpenStep?: (step: StepRef) => void;
};

const note = "py-2 text-center text-muted";
/** Where the log's column stands, when there is no log to put in it. */
const column = "mx-auto flex max-w-chat-max flex-col items-center gap-2 px-8 pt-6 max-phone:px-3";

type LogProps = Pick<ChatViewProps, "onOpenStep"> & {
  /** Without the stored messages, which `shown` holds: see `ChatView`. */
  readonly log: Omit<ReturnType<typeof useMessages>, "messages">;
  readonly run: ReturnType<typeof useRun>;
  /** The log with this page's Turns and the asks in it. */
  readonly shown: readonly ShownMessage[];
  /** An ask of this thread waits for the user. */
  readonly asking: boolean;
  readonly onAnswer: OnAnswer;
};

function Log({ log, run, shown, asking, onAnswer, onOpenStep }: LogProps) {
  const { threadId, loading, failed, retry, older } = log;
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
        onRetry={run.busy || asking ? undefined : run.retry}
        onAnswer={onAnswer}
        latestTurn={run.turns.at(-1)?.id}
      />
      <OlderNotice older={older} />
    </>
  );
}

/** The open thread as June's log, with the composer under it. */
export function ChatView({ channel, onOpenStep, ...views }: ChatViewProps) {
  const log = useMessages();
  // `Log` is given one list of messages, not two: React's development build compares a component's
  // old and new props entry by entry, which on a long thread makes a long task of each older page.
  const { messages, ...read } = log;
  const run = useRun(log.threadId);
  const asks = useAsks(log.threadId, channel);
  const shown = withAsks(withTurns(messages, run.turns), asks.approvals, asks.answers);
  const asking = shown.some(({ toolCalls }) => toolCalls?.some(isOpenAsk));
  return (
    <section aria-label="Chat" className="flex h-full flex-col">
      <div className="relative min-h-0 flex-1">
        <Log
          log={read}
          run={run}
          shown={shown}
          asking={asking}
          onAnswer={asks.answer}
          {...(onOpenStep ? { onOpenStep } : {})}
        />
      </div>
      <Composer
        threadId={log.threadId}
        busy={run.busy}
        asking={asking}
        onSend={run.send}
        onStop={run.stop}
        {...views}
      />
    </section>
  );
}
