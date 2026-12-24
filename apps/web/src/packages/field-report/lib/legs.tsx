import type { Leg } from "@june/contracts/threads";

const looks: Record<Leg["status"], { readonly mark: string; readonly colour: string }> = {
  done: { mark: "✓", colour: "text-text" },
  current: { mark: "▸", colour: "text-accent" },
  ahead: { mark: " ", colour: "text-muted" },
};

export function legRows(legs: readonly Leg[]) {
  return legs.map(({ name, status }, index) => (
    <li key={name} className={`whitespace-pre-wrap ${looks[status].colour}`}>
      {looks[status].mark} {String(index + 1).padStart(2, "0")} {name}
      <span className="sr-only">{status}</span>
    </li>
  ));
}
