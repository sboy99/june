import { useEffect, useSyncExternalStore } from "react";

/** The four views, in the order the view switch lists them. Each is its own address. */
export const VIEWS = ["chat", "visualize", "schedules", "memory"] as const;

export type View = (typeof VIEWS)[number];

const DEFAULT_VIEW: View = "chat";

const viewAt = (hash: string): View => VIEWS.find((view) => `#${view}` === hash) ?? DEFAULT_VIEW;

const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
};

/** The view the address names. An unknown address is rewritten to `#chat`. */
export function useRoute(): View {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const view = viewAt(hash);
  useEffect(() => {
    // Replaced, not pushed: going back must not land on the unknown address again.
    if (hash !== "" && hash !== `#${view}`) window.history.replaceState(null, "", `#${view}`);
  }, [hash, view]);
  return view;
}
