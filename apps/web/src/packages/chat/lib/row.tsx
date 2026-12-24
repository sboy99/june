import type { ReactNode } from "react";

/** A row's frame. Below the phone breakpoint the label takes its own line, above the text. */
export const rowClass =
  "flex items-start gap-4 rounded-lg border text-chat max-phone:flex-wrap max-phone:gap-y-1";

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

type WhoProps = {
  readonly className: string;
  readonly children: ReactNode;
};

export function Who({ className, children }: WhoProps) {
  return (
    <span className={`w-label-col shrink-0 text-label max-phone:w-full ${className}`}>
      {children}
    </span>
  );
}

/** When a row was written. Hidden on a phone, where the text takes the width. */
export function Stamp({ at, className }: { readonly at: string; readonly className: string }) {
  return (
    <time dateTime={at} className={`shrink-0 text-small max-phone:hidden ${className}`}>
      {clock.format(new Date(at))}
    </time>
  );
}
