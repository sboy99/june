import { Dot } from "../packages/ui/index.ts";
import type { View } from "./routes.ts";
import { viewDetails } from "./views.ts";

/** What stands in each slot until its feature stage replaces it. */

export function ViewPlaceholder({ view }: { readonly view: View }) {
  const { name } = viewDetails[view];
  return (
    <section aria-label={name} className="px-4 py-8 text-center text-muted">
      {name}: nothing yet.
    </section>
  );
}

export function TabsPlaceholder() {
  return <span className="flex h-full items-center truncate px-3 text-muted">new route</span>;
}

export function PanelPlaceholder() {
  return <p className="px-3 py-1 text-small text-muted">Nothing yet.</p>;
}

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
