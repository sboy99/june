import type { Memory } from "@june/contracts/memory";
import { keyValue } from "../../api/key-value.ts";
import { age } from "../../ui/age.ts";
import { Button } from "../../ui/index.ts";

const row =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,3fr)_var(--space-8)_var(--size-label-col)_auto] items-center gap-3 border-b border-border-variant px-3 py-1p5 last:border-b-0 max-phone:grid-cols-[var(--space-8)_minmax(0,1fr)_auto] max-phone:gap-y-1";
// A phone has no room for columns: the key and the value each take a line of their own.
const line = "max-phone:col-span-full";

function Importance({ value }: { readonly value: number }) {
  const label = `Importance ${value}`;
  return (
    <span role="img" aria-label={label} title={label} className="h-1 rounded-sm bg-selection">
      <span className="block h-full rounded-sm bg-accent" style={{ width: `${value * 100}%` }} />
    </span>
  );
}

type MemoryRowProps = {
  readonly memory: Memory;
  readonly now: number;
  readonly onForget: (memory: Memory) => void;
};

export function MemoryRow({ memory, now, onForget }: MemoryRowProps) {
  const { key, value } = keyValue(memory.content);
  return (
    <li className={row}>
      <span title={key} className={`truncate font-mono text-mono text-accent ${line}`}>
        {key}
      </span>
      <span className={`break-words ${line}`}>
        {value} <span className="text-small text-muted">· {memory.kind}</span>
      </span>
      <Importance value={memory.importance} />
      <span className="text-right font-mono text-mono text-muted max-phone:text-left">
        {age(memory.createdAt, now)}
      </span>
      <Button aria-label={`Forget ${key || value}`} onClick={() => onForget(memory)}>
        Forget
      </Button>
    </li>
  );
}
