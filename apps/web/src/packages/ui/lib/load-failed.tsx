import { Button } from "./button.tsx";

export type LoadFailedProps = {
  /** What did not load, and what Retry does about it. */
  readonly message: string;
  readonly onRetry: () => void;
};

export function LoadFailed({ message, onRetry }: LoadFailedProps) {
  return (
    <div className="flex flex-col items-start gap-2 py-1">
      <p role="alert" className="text-small text-muted">
        {message}
      </p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  );
}
