import { useId } from "react";
import { keyValue } from "../../api/key-value.ts";
import { LoadFailed } from "../../ui/index.ts";
import { newest } from "./order.ts";
import { useMemories } from "./use-memories.ts";

const PEEKED = 5;
const note = "text-small text-muted";

function Newest() {
  const heading = useId();
  const { data: memories, isError, refetch } = useMemories();
  return (
    <div className="px-3 pt-3 pb-2">
      <h2 id={heading} className="pb-1 text-label font-semibold text-muted uppercase">
        What June remembers
      </h2>
      {memories && memories.length > 0 ? (
        <ul aria-labelledby={heading} className="flex flex-col gap-1p5 font-mono text-mono">
          {newest(memories, PEEKED).map((memory) => {
            const { key, value } = keyValue(memory.content);
            return (
              <li key={memory.id} className="break-words">
                {key ? <span className="text-accent">{key} </span> : null}
                <span className="text-muted">{value}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {memories?.length === 0 ? <p className={note}>Nothing yet.</p> : null}
      {!memories && isError ? (
        <LoadFailed
          message="Memories didn't load. Retry to read them."
          onRetry={() => void refetch()}
        />
      ) : null}
      {!memories && !isError ? <p className={note}>Reading memory.</p> : null}
    </div>
  );
}

/** The newest memories, for the left sidebar. It lays itself out in the panel's column. */
export function MemoryPeek() {
  return (
    <>
      <Newest />
      {/* The design has it subtle, too faint to read as 12px text in two themes. */}
      <p className="mt-auto shrink-0 border-t border-border-variant px-3 py-2 text-small text-muted">
        Secrets are never stored.
      </p>
    </>
  );
}
