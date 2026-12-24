import { pill } from "../../ui/index.ts";
import type { KindFilter } from "./match.ts";
import { field } from "./recipes.ts";

const KINDS = ["all", "semantic", "episodic"] as const;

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
        className={`flex-1 ${field}`}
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
