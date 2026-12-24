import { useState } from "react";
import { useThreadActions } from "./use-thread-actions.ts";

/** What a "New route" button does: it starts one, or says it could not. */
export function useNewRoute(onOpen?: () => void) {
  const { create } = useThreadActions();
  // Counts the failures, so that each one's toast is a new one; 0 shows none.
  const [failure, setFailure] = useState({ count: 0, open: false });
  const start = async () => {
    try {
      await create();
      onOpen?.();
    } catch (error) {
      console.error("Could not start a route.", error);
      setFailure(({ count }) => ({ count: count + 1, open: true }));
    }
  };
  return {
    start,
    failure: {
      open: failure.open,
      toastId: failure.count,
      message: "No new route. Try again.",
      onOpenChange: (open: boolean) => setFailure((last) => ({ ...last, open })),
    },
  };
}
