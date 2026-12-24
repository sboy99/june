import { useLayoutEffect, useRef } from "react";
import { AskRow, type OnAnswer } from "./ask-row.tsx";
import { MessageRow } from "./message-row.tsx";
import type { Row } from "./rows.ts";
import { ToolGroup, type TraceStepRef } from "./tool-group.tsx";
import { useJump } from "./use-jump.ts";
import type { OlderMessages } from "./use-messages.ts";
import { useReadOlder } from "./use-read-older.ts";
import { useKeptPlace, usePinned, useThreadVirtualizer } from "./use-thread-virtualizer.ts";

type OnOpenTraceStep = ((traceStep: TraceStepRef) => void) | undefined;

type RowBodyProps = {
  readonly row: Row;
  readonly onOpenTraceStep: OnOpenTraceStep;
  /** Undefined while a message cannot be asked again. */
  readonly onRetry: ((turnId: string) => void) | undefined;
  readonly onAnswer: OnAnswer;
  /** It has just been jumped to. */
  readonly flashed: boolean;
};

/** A row, in the log's column. */
function RowBody({ row, onOpenTraceStep, onRetry, onAnswer, flashed }: RowBodyProps) {
  return (
    <div className="mx-auto flex max-w-chat-max flex-col gap-4 px-8 py-2 max-phone:px-3">
      {row.type === "tools" ? (
        <ToolGroup steps={row.steps} onOpenTraceStep={onOpenTraceStep} />
      ) : null}
      {row.type === "ask" ? <AskRow call={row.step.call} onAnswer={onAnswer} /> : null}
      {row.type === "message" ? (
        <MessageRow message={row.message} onRetry={onRetry} flashed={flashed} />
      ) : null}
    </div>
  );
}

type MessageLogProps = {
  readonly threadId: string;
  readonly rows: readonly Row[];
  readonly older: OlderMessages;
  readonly onOpenTraceStep: OnOpenTraceStep;
  /** Undefined while a message cannot be asked again. */
  readonly onRetry: ((turnId: string) => void) | undefined;
  readonly onAnswer: OnAnswer;
  /** The last Turn sent from this page, which the list goes to the end for. */
  readonly latestTurn: string | undefined;
};

/** The rows of one thread, of which only those near the screen are in the page. */
export function MessageLog(props: MessageLogProps) {
  // The virtualizer is one mutable object, which the React Compiler would memoize reads of.
  "use no memo";
  const { threadId, rows, older, onOpenTraceStep, onRetry, onAnswer, latestTurn } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useThreadVirtualizer(threadId, rows, scroller);
  const noteWhereTheReaderIs = useKeptPlace(threadId, virtualizer);
  const readOlder = useReadOlder(scroller, older, rows.length);
  const height = virtualizer.getTotalSize();
  const { note: notePinned, unpin } = usePinned(threadId, scroller, height);
  // The one the list opened with is where the reader left it.
  const seenTurn = useRef(latestTurn);
  useLayoutEffect(() => {
    if (seenTurn.current === latestTurn) return;
    seenTurn.current = latestTurn;
    virtualizer.scrollToEnd();
  }, [latestTurn, virtualizer]);
  // After the above, so that a row asked for wins over the place the list opens at.
  const flashed = useJump({ threadId, rows, virtualizer, unpin });

  return (
    <div
      ref={scroller}
      data-testid="chat-log"
      onScroll={(event) => {
        noteWhereTheReaderIs(event.currentTarget);
        notePinned(event.currentTarget);
        readOlder();
      }}
      className="h-full overflow-auto"
    >
      <div data-sizer className="relative w-full" style={{ height }}>
        {virtualizer.getVirtualItems().map(({ index, key, start }) => {
          const row = rows[index];
          if (!row) return null;
          return (
            <div
              key={key}
              data-index={index}
              ref={virtualizer.measureElement}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${start}px)` }}
            >
              <RowBody
                row={row}
                onOpenTraceStep={onOpenTraceStep}
                onRetry={onRetry}
                onAnswer={onAnswer}
                flashed={row.key === flashed}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
