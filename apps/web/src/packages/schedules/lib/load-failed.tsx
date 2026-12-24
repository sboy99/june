import { Button } from "../../ui/index.ts";

type LoadFailedProps = {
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
