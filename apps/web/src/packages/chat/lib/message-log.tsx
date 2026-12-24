import { useRef } from "react";
import { MessageRow } from "./message-row.tsx";
import type { Row } from "./rows.ts";
import { type StepRef, ToolGroup } from "./tool-group.tsx";
import type { OlderMessages } from "./use-messages.ts";
import { useReadOlder } from "./use-read-older.ts";
import { useKeptPlace, useThreadVirtualizer } from "./use-thread-virtualizer.ts";

type OnOpenStep = ((step: StepRef) => void) | undefined;

type RowBodyProps = { readonly row: Row; readonly onOpenStep: OnOpenStep };

/** A row, in the log's column. */
function RowBody({ row, onOpenStep }: RowBodyProps) {
  return (
    <div className="mx-auto flex max-w-chat-max flex-col gap-4 px-8 py-2 max-phone:px-3">
      {row.type === "tools" ? (
        <ToolGroup steps={row.steps} onOpenStep={onOpenStep} />
      ) : (
        <MessageRow message={row.message} />
      )}
    </div>
  );
}

type MessageLogProps = {
  readonly threadId: string;
  readonly rows: readonly Row[];
  readonly older: OlderMessages;
  readonly onOpenStep: OnOpenStep;
};

/** The rows of one thread, of which only those near the screen are in the page. */
export function MessageLog({ threadId, rows, older, onOpenStep }: MessageLogProps) {
  // The virtualizer is one mutable object, which the React Compiler would memoize reads of.
  "use no memo";
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useThreadVirtualizer(threadId, rows, scroller);
  const noteWhereTheReaderIs = useKeptPlace(threadId, virtualizer);
  const readOlder = useReadOlder(scroller, older, rows.length);

  return (
    <div
      ref={scroller}
      data-testid="chat-log"
      onScroll={(event) => {
        noteWhereTheReaderIs(event.currentTarget);
        readOlder();
      }}
      className="h-full overflow-auto py-4"
    >
      <div data-sizer className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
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
              <RowBody row={row} onOpenStep={onOpenStep} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
