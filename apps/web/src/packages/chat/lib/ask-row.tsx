import type { ApprovalId } from "@june/contracts/ids";
import { Button } from "../../ui/index.ts";
import { askedOf } from "./asks.ts";
import type { Decision, ShownCall } from "./live-calls.ts";
import { rowClass, Who } from "./row.tsx";

export type OnAnswer = (approvalId: ApprovalId, decision: Decision) => void;

type AskRowProps = {
  readonly call: ShownCall;
  readonly onAnswer: OnAnswer;
};

/** June stops and asks before a step that cannot be undone. The safe choice comes first. */
export function AskRow({ call, onAnswer }: AskRowProps) {
  const { verb, target, scope } = askedOf(call);
  const rest = scope ? ` ${scope}` : "";
  // An open ask has the id its answer names.
  const answer = (decision: Decision) => call.approvalId && onAnswer(call.approvalId, decision);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and this is a row.
    <div
      role="group"
      aria-label={`${verb} ${target}${rest}?`}
      className={`${rowClass} flex-wrap border-border bg-panel py-2p5 pr-2p5 pl-4`}
    >
      <Who className="text-red">ASK</Who>
      <p className="min-w-0 flex-1 wrap-anywhere">
        {verb} <span className="font-mono text-mono text-red">{target}</span>
        {rest}?
      </p>
      <div className="flex shrink-0 gap-2 max-phone:w-full max-phone:justify-end">
        <Button onClick={() => answer("deny")}>Leave it</Button>
        <Button variant="danger" onClick={() => answer("approve")}>
          {verb}
        </Button>
      </div>
    </div>
  );
}
