import type { Memory } from "@june/contracts/memory";
import { useState } from "react";
import { useNow } from "../../ui/age.ts";
import { Toast } from "../../ui/index.ts";
import { Filters } from "./filters.tsx";
import { LoadFailed } from "./load-failed.tsx";
import { type KindFilter, matching } from "./match.ts";
import { MemoryRow } from "./memory-row.tsx";
import { byImportance } from "./order.ts";
import { TeachForm } from "./teach-form.tsx";
import { useDebounced } from "./use-debounced.ts";
import { useForget } from "./use-forget.ts";
import { useMemories } from "./use-memories.ts";

const note = "text-small text-muted";
const SEARCH_DEBOUNCE_MS = 100;

type Listed = {
  readonly memories: readonly Memory[];
  readonly onForget: (memory: Memory) => void;
};

function MemoryList({ memories, onForget }: Listed) {
  const now = useNow();
  return (
    <ul aria-label="Memories" className="rounded-lg border border-border bg-panel">
      {byImportance(memories).map((memory) => (
        <MemoryRow key={memory.id} memory={memory} now={now} onForget={onForget} />
      ))}
    </ul>
  );
}

/** The filters and what they leave of `memories`. */
function Browser({ memories, onForget }: Listed) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const shown = matching(memories, kind, useDebounced(query, SEARCH_DEBOUNCE_MS));
  return (
    <>
      <Filters query={query} onQueryChange={setQuery} kind={kind} onKindChange={setKind} />
      {shown.length > 0 ? (
        <MemoryList memories={shown} onForget={onForget} />
      ) : (
        <p className={note}>
          {memories.length === 0 ? "June remembers nothing. Clean slate." : "Nothing matches."}
        </p>
      )}
    </>
  );
}

/** Everything June remembers. */
export function MemoryView() {
  const { data: memories, isError, refetch } = useMemories();
  const { forget, problem, toast } = useForget();
  return (
    <section
      aria-label="Memory"
      className="mx-auto flex w-full max-w-chat-max flex-col gap-3 px-8 py-6 max-phone:px-3"
    >
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-strong">What June remembers</h1>
        {memories ? (
          <p className={note}>
            {memories.length} {memories.length === 1 ? "memory" : "memories"} · forgetting is
            immediate, and recall stops on the next turn
          </p>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="text-small text-error-text">
          {problem}
        </p>
      ) : null}
      {memories ? <Browser memories={memories} onForget={forget} /> : null}
      {!memories && isError ? <LoadFailed onRetry={() => void refetch()} /> : null}
      {!memories && !isError ? <p className={note}>Reading memory.</p> : null}
      {memories ? <TeachForm /> : null}
      <Toast {...toast} />
    </section>
  );
}
