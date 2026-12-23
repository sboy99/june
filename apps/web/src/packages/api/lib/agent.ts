/** The prototype's decision logic: what June does with a message. */
import { forgetOrDelete, remember, schedule } from "./action-commands.ts";
import { countNoise, help, planRoute, smallTalk } from "./chat-commands.ts";
import type { Command, Plan, World } from "./plan.ts";

export const TOOL_NAMES: readonly string[] = [
  "memory.recall",
  "memory.write",
  "memory.forget",
  "files.delete",
  "cronjob",
  "noise.count",
  "route.plan",
];

/** First match wins. */
const COMMANDS: readonly Command[] = [
  remember,
  schedule,
  forgetOrDelete,
  countNoise,
  planRoute,
  help,
];

export function decide(message: string, world: World): Plan {
  const text = message.toLowerCase();
  for (const command of COMMANDS) {
    const plan = command(text, world, message);
    if (plan) return plan;
  }
  return smallTalk(text, world);
}
