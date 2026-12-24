import type { KindFilter } from "./match.ts";

const KINDS = ["all", "semantic", "episodic"] as const;

const focus = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";
const input = `h-control min-w-0 flex-1 rounded-md border border-border bg-panel px-2p5 text-text placeholder:text-subtle ${focus}`;
const pill = `h-control cursor-pointer rounded-md border border-border px-2p5 text-muted hover:text-text aria-pressed:bg-selection aria-pressed:text-text ${focus}`;

type FiltersProps = {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly kind: KindFilter;
  readonly onKindChange: (kind: KindFilter) => void;
};

/** The search box and the kind pills. */
export function Filters({ query, onQueryChange, kind, onKindChange }: FiltersProps) {
  return (
    <div className="flex flex-wrap gap-2">
      <input
        type="search"
        aria-label="Search memories"
        placeholder="Search memories"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        className={input}
      />
      <fieldset className="flex gap-1">
        <legend className="sr-only">Kind</legend>
        {KINDS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === kind}
            onClick={() => onKindChange(option)}
            className={pill}
          >
            {option}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
