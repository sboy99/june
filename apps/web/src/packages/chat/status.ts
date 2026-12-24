import type { AlertKind } from "@june/contracts/threads";
import { useActiveThread, useThreads } from "../threads/index.ts";
import { useJumpStore } from "./lib/jump.ts";
import { useNotices } from "./lib/use-notices.ts";

export type StatusKind = "warn" | "err";

const noticeKinds: Readonly<Record<StatusKind, AlertKind>> = { warn: "warn", err: "error" };

/** The warnings and errors across the threads, for the status bar. */
export function useChatStatus() {
  const { threads } = useThreads();
  const { setActive } = useActiveThread();
  const aim = useJumpStore((state) => state.aim);
  const { notices, busy } = useNotices(threads.map((thread) => thread.id));
  const of = (kind: AlertKind) => notices.filter((notice) => notice.kind === kind);
  return {
    warnings: of("warn").length,
    errors: of("error").length,
    busy,
    /** Opens the thread with the latest row of this kind, at that row. Showing Chat is the app's. */
    jumpTo: (kind: StatusKind) => {
      const latest = of(noticeKinds[kind])
        .toSorted((a, b) => a.at.localeCompare(b.at))
        .at(-1);
      if (!latest) return;
      aim({ threadId: latest.threadId, rowKey: latest.rowKey });
      setActive(latest.threadId);
    },
  };
}
