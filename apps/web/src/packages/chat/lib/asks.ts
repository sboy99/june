import type { ShownCall } from "./live-calls.ts";

/** True while June waits on the user for this call. */
export const isOpenAsk = ({ approvalId, answer, ok, running }: ShownCall) =>
  approvalId !== undefined && answer === undefined && ok === null && running === true;

const valueText = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(valueText).join(", ");
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** A call's arguments on one line. A lone argument needs no name. */
export function argsText(args: ShownCall["args"]) {
  const entries = Object.entries(args);
  if (entries.length === 1) return valueText(entries[0]?.[1]);
  return entries.map(([name, value]) => `${name}: ${valueText(value)}`).join(" · ");
}

const textOf = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** What an ask is about, in words. A tool that does not name them is run, with its arguments. */
export function askedOf({ tool, args }: Pick<ShownCall, "tool" | "args">) {
  const verb = textOf(args.verb);
  const target = textOf(args.target);
  if (verb && target) return { verb, target, scope: textOf(args.scope) };
  const all = argsText(args);
  return { verb: "Run", target: tool, scope: all ? `(${all})` : undefined };
}
