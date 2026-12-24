import type { Thread } from "@june/contracts/threads";
import { age, useNow } from "../../ui/age.ts";
import { Button, Dot, Toast, threadStates } from "../../ui/index.ts";
import { useActiveThread } from "./use-active-thread.ts";
import { useNewRoute } from "./use-new-route.ts";
import { stateOf, useThreads } from "./use-threads.ts";

const note = "px-3 py-1 text-small text-muted";
const row =
  "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-0p5 text-left text-muted hover:text-text aria-current:bg-selection aria-current:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
// The colour is the dot's: as 12px text on the panel it is too faint to read in most themes.
const words = { live: "live", failed: "fail" } as const;

/** What stands on a row's right: its state, else how long since its last activity. */
function Right({ thread, now }: { readonly thread: Thread; readonly now: number }) {
  const state = stateOf(thread);
  return (
    <span className="flex shrink-0 items-center gap-1p5 text-small">
      {state ? <Dot tone={threadStates[state].tone} /> : null}
      {state ? words[state] : age(thread.lastActivityAt, now)}
    </span>
  );
}

type RouteRowProps = {
  readonly thread: Thread;
  readonly now: number;
  readonly current: boolean;
  readonly onPick: () => void;
};

function RouteRow({ thread, now, current, onPick }: RouteRowProps) {
  return (
    <li>
      <button
        type="button"
        title={thread.title}
        aria-current={current ? "true" : undefined}
        onClick={onPick}
        className={row}
      >
        <span className="truncate">{thread.title}</span>
        <Right thread={thread} now={now} />
      </button>
    </li>
  );
}

function RoutesFailed({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-1">
      <p role="alert" className="text-small text-muted">
        Routes didn't load.
      </p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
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

  if (failed) return <RoutesFailed onRetry={() => retry()} />;
  if (!loaded) return <p className={note}>Loading routes.</p>;
  return (
    <div className="flex flex-col pb-1p5">
      {threads.length === 0 ? <p className={note}>No routes yet.</p> : null}
      <ul aria-label="Routes">
        {threads.map((thread) => (
          <RouteRow
            key={thread.id}
            thread={thread}
            now={now}
            current={thread.id === active?.id}
            onPick={() => {
              setActive(thread.id);
              onOpen?.();
            }}
          />
        ))}
      </ul>
      <div className="px-3 pt-1p5">
        <Button onClick={newRoute.start}>New route</Button>
      </div>
      <Toast {...newRoute.failure} />
    </div>
  );
}
