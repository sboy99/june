import { useEffect, useLayoutEffect, useState } from "react";
import { useJumpStore } from "./jump.ts";
import type { Row } from "./rows.ts";
import type { ThreadVirtualizer } from "./use-thread-virtualizer.ts";

/** As long as the flash in the styles runs. */
const FLASH_MS = 1200;

type Jump = {
  readonly threadId: string;
  readonly rows: readonly Row[];
  readonly virtualizer: ThreadVirtualizer;
  /** Lets the list leave the newest line. */
  readonly unpin: () => void;
};

/** Goes to the row asked for, when it is in this thread. Answers with the key of the row to flash. */
export function useJump({ threadId, rows, virtualizer, unpin }: Jump) {
  "use no memo";
  const target = useJumpStore((state) => state.target);
  const aim = useJumpStore((state) => state.aim);
  const [flashed, setFlashed] = useState<string>();

  useLayoutEffect(() => {
    if (target?.threadId !== threadId) return;
    const index = rows.findIndex((row) => row.key === target.rowKey);
    if (index < 0) return;
    unpin();
    virtualizer.scrollToIndex(index, { align: "center" });
    setFlashed(target.rowKey);
    aim(null);
  }, [target, threadId, rows, virtualizer, unpin, aim]);

  useEffect(() => {
    if (flashed === undefined) return;
    const over = setTimeout(() => setFlashed(undefined), FLASH_MS);
    return () => clearTimeout(over);
  }, [flashed]);

  return flashed;
}
