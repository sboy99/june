import type { Thread } from "@june/contracts/threads";
import { Button, Dot, Toast } from "../../ui/index.ts";
import { age, useNow } from "./age.ts";
import { useActiveThread } from "./use-active-thread.ts";
import { useNewRoute } from "./use-new-route.ts";
import { stateOf, useThreads } from "./use-threads.ts";

const note = "px-3 py-1 text-small text-muted";
const row =
  "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-0p5 text-left text-muted hover:text-text aria-current:bg-selection aria-current:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
// The colour is the dot's: as 12px text on the panel it is too faint to read in most themes.
const marks = {
  live: { word: "live", tone: "live" },
  failed: { word: "fail", tone: "fail" },
} as const;

/** What stands on a row's right: its state, else how long since its last activity. */
function Right({ thread, now }: { readonly thread: Thread; readonly now: number }) {
  const state = stateOf(thread);
  return (
    <span className="flex shrink-0 items-center gap-1p5 text-small">
      {state ? <Dot tone={marks[state].tone} /> : null}
      {state ? marks[state].word : age(thread.lastActivityAt, now)}
    </span>
  );
}

type RoutesListProps = {
  /** Called when the user picks or starts a thread here. */
  readonly onOpen?: () => void;
};

/** Every thread, last activity first: the left panel's Routes. */
export function RoutesList({ onOpen }: RoutesListProps) {
  const { threads, loaded, failed, retry } = useThreads();
  const { thread: active, setActive } = useActiveThread();
  const newRoute = useNewRoute(onOpen);
  const now = useNow();

  if (failed) {
    return (
      <div className="flex flex-col items-start gap-2 px-3 py-1">
        <p role="alert" className="text-small text-muted">
          Routes didn't load.
        </p>
        <Button onClick={() => retry()}>Retry</Button>
      </div>
    );
  }
  if (!loaded) return <p className={note}>Loading routes.</p>;
  return (
    <div className="flex flex-col pb-1p5">
      {threads.length === 0 ? <p className={note}>No routes yet.</p> : null}
      <ul aria-label="Routes">
        {threads.map((thread) => (
          <li key={thread.id}>
            <button
              type="button"
              title={thread.title}
              aria-current={thread.id === active?.id ? "true" : undefined}
              onClick={() => {
                setActive(thread.id);
                onOpen?.();
              }}
              className={row}
            >
              <span className="truncate">{thread.title}</span>
              <Right thread={thread} now={now} />
            </button>
          </li>
        ))}
      </ul>
      <div className="px-3 pt-1p5">
        <Button onClick={newRoute.start}>New route</Button>
      </div>
      <Toast {...newRoute.failure} />
    </div>
  );
}
