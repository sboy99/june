import { useThreadActions } from "./use-thread-actions.ts";
import { useToast } from "./use-toast.ts";

/** What a "New route" button does: it starts one, or says it could not. */
export function useNewRoute(onOpen?: () => void) {
  const { create } = useThreadActions();
  const failure = useToast();
  const start = async () => {
    try {
      await create();
      onOpen?.();
    } catch (error) {
      console.error("Could not start a route.", error);
      failure.show("No new route. Try again.");
    }
  };
  return { start, failure: failure.props };
}
