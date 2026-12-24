import { VIEWS, type View } from "./routes.ts";
import { viewDetails } from "./views.ts";

// Links, so each view opens like any address. The ring sits inside: the group clips its corners.
const item =
  "flex items-center px-2 py-1 text-muted not-first:border-l not-first:border-border hover:text-text aria-[current=page]:bg-selection aria-[current=page]:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

export function ViewSwitch({ current }: { readonly current: View }) {
  return (
    <nav aria-label="View" className="flex overflow-hidden rounded-sm border border-border">
      {VIEWS.map((view) => {
        const { name, Icon } = viewDetails[view];
        return (
          <a
            key={view}
            href={`#${view}`}
            aria-label={name}
            aria-current={view === current ? "page" : undefined}
            title={name}
            className={item}
          >
            <Icon />
          </a>
        );
      })}
    </nav>
  );
}
