import type { ThreadState } from "@june/contracts/threads";

/** One bar stands for this many, up to `MAX_BARS`. */
const PER_BAR = 5;
const MAX_BARS = 8;

const bars = (count: number) => "▮".repeat(Math.min(MAX_BARS, Math.ceil(count / PER_BAR)));

type CountProps = {
  readonly name: string;
  readonly value: string;
  readonly colour?: string;
};

function Count({ name, value, colour = "" }: CountProps) {
  return (
    <li className="flex justify-between gap-2">
      <span>{name}</span>
      <span className={colour}>{value}</span>
    </li>
  );
}

export function threatRows(threat: ThreadState["threat"]) {
  if (!threat) return [];
  const { choir, weepers, crowned } = threat;
  return [
    <Count key="choir" name="choir" value={`${choir} ${bars(choir)}`.trim()} />,
    // Weepers are heard rather than seen, so their count is a guess.
    <Count
      key="weepers"
      name="weepers"
      value={`~${weepers} ${bars(weepers)}`.trim()}
      colour="text-warn-text"
    />,
    <Count
      key="crowned"
      name="crowned"
      value={String(crowned)}
      colour={crowned > 0 ? "text-error-text" : "text-muted"}
    />,
  ];
}
