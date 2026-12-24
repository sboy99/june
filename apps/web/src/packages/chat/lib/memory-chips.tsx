import type { Chip } from "./drafts.ts";

type MemoryChipsProps = {
  readonly chips: readonly Chip[];
  readonly onRemove: (chip: Chip) => void;
};

/** The memories that go with the draft. */
export function MemoryChips({ chips, onRemove }: MemoryChipsProps) {
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Attached memories" className="mb-2 flex flex-wrap gap-1p5">
      {chips.map((chip) => (
        <li
          key={chip.memoryId}
          className="flex max-w-full items-center gap-1p5 rounded-md border border-border pl-2 text-small text-muted"
        >
          <span className="truncate">@{chip.content}</span>
          <button
            type="button"
            aria-label={`Remove ${chip.content}`}
            onClick={() => onRemove(chip)}
            className="shrink-0 cursor-pointer px-1 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
