import { type ReactNode, useId } from "react";

type SectionProps = {
  readonly title: string;
  /** What to say instead of an empty list. */
  readonly empty: string;
  /** The section's `li` rows; undefined while they are read. */
  readonly rows: readonly ReactNode[] | undefined;
};

export function Section({ title, empty, rows }: SectionProps) {
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading} className="mb-1 text-muted uppercase">
        {title}
      </h3>
      {rows && rows.length > 0 ? <ul>{rows}</ul> : null}
      {rows?.length === 0 ? <p className="text-muted">{empty}</p> : null}
    </section>
  );
}
