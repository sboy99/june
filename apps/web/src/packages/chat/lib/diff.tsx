import type { DiffLine } from "@june/contracts/threads";

const marks = {
  did: { label: "+ did", color: "text-green" },
  cost: { label: "− cost", color: "text-orange" },
} as const;

/** What a reply did and what that cost. */
export function Diff({ lines }: { readonly lines: readonly DiffLine[] }) {
  return (
    <ul
      aria-label="Outcome"
      className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border-variant pt-2 font-mono text-mono"
    >
      {lines.map(({ kind, text }) => (
        <li key={`${kind} ${text}`}>
          <span className={marks[kind].color}>{marks[kind].label}</span> {text}
        </li>
      ))}
    </ul>
  );
}
