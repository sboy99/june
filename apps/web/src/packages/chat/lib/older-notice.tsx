import { Button } from "../../ui/index.ts";
import type { OlderMessages } from "./use-messages.ts";

/** Says how reading further back is going, over the top of the log so that no row moves. */
export function OlderNotice({ older }: { readonly older: OlderMessages }) {
  if (!older.failed && !older.loading) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
      <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-border-variant bg-panel px-3 py-1p5 text-small text-muted">
        {older.failed ? (
          <>
            <p role="alert">Older lines didn't load.</p>
            <Button onClick={older.load}>Retry</Button>
          </>
        ) : (
          <p>Reading older lines.</p>
        )}
      </div>
    </div>
  );
}
