import type { Memory } from "@june/contracts/memory";
import { useState } from "react";
import { useNow } from "../../ui/age.ts";
import { Filters } from "./filters.tsx";
import { LoadFailed } from "./load-failed.tsx";
import { type KindFilter, matching } from "./match.ts";
import { MemoryRow } from "./memory-row.tsx";
import { byImportance } from "./order.ts";
import { useDebounced } from "./use-debounced.ts";
import { useMemories } from "./use-memories.ts";

const note = "text-small text-muted";
const SEARCH_DEBOUNCE_MS = 100;

function MemoryList({ memories }: { readonly memories: readonly Memory[] }) {
  const now = useNow();
  return (
    <ul aria-label="Memories" className="rounded-lg border border-border bg-panel">
      {byImportance(memories).map((memory) => (
        <MemoryRow key={memory.id} memory={memory} now={now} />
      ))}
    </ul>
  );
}

/** The filters and what they leave of `memories`. */
function Browser({ memories }: { readonly memories: readonly Memory[] }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const shown = matching(memories, kind, useDebounced(query, SEARCH_DEBOUNCE_MS));
  return (
    <>
      <Filters query={query} onQueryChange={setQuery} kind={kind} onKindChange={setKind} />
      {shown.length > 0 ? (
        <MemoryList memories={shown} />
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
  return (
    <section
      aria-label="Memory"
      className="mx-auto flex w-full max-w-chat-max flex-col gap-3 px-8 py-6 max-phone:px-3"
    >
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-strong">What June remembers</h1>
        {memories ? (
          <p className={note}>
            {memories.length} {memories.length === 1 ? "memory" : "memories"}
          </p>
        ) : null}
      </div>
      {memories ? <Browser memories={memories} /> : null}
      {!memories && isError ? <LoadFailed onRetry={() => void refetch()} /> : null}
      {!memories && !isError ? <p className={note}>Reading memory.</p> : null}
    </section>
  );
}
