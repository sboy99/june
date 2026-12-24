import type { ReactNode } from "react";

const dot = "size-2p5 rounded-full bg-traffic";

export type TitleBarProps = {
  readonly breadcrumb: ReactNode;
  readonly titleActions: ReactNode;
};

export function TitleBar({ breadcrumb, titleActions }: TitleBarProps) {
  return (
    <header className="flex h-titlebar shrink-0 items-center gap-2p5 border-b border-border bg-chrome pr-2 pl-3">
      <span aria-hidden="true" className="flex gap-1p5 max-phone:hidden">
        <span className={dot} />
        <span className={dot} />
        <span className={dot} />
      </span>
      <strong>june</strong>
      <span className="min-w-0 truncate max-phone:hidden">{breadcrumb}</span>
      <span className="flex-1" />
      {titleActions}
    </header>
  );
}
