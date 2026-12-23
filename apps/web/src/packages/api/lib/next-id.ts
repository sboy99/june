/** Ids that count up per kind: `fake-session-1`, `fake-run-1`. */
export function createNextId(): (kind: string) => string {
  let counts: ReadonlyMap<string, number> = new Map();
  return (kind) => {
    const count = (counts.get(kind) ?? 0) + 1;
    counts = new Map([...counts, [kind, count]]);
    return `fake-${kind}-${count}`;
  };
}
