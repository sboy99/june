import { Button } from "../../ui/index.ts";

export function LoadFailed({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 py-1">
      <p role="alert" className="text-small text-muted">
        Memories didn't load. Retry to read them.
      </p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  );
}
