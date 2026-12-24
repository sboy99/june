import { Dot } from "../packages/ui/index.ts";

/** What stands in each slot until its feature stage replaces it. */

/** June's state, the world and the time left. The last two make room on narrow screens. */
export function StatusPlaceholder() {
  return (
    <>
      <span className="flex items-center gap-1p5">
        <Dot tone="live" />
        walking point
      </span>
      <span className="max-medium:hidden">wind: unknown</span>
      <span className="max-phone:hidden">dusk: unknown</span>
    </>
  );
}
