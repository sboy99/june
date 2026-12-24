/** The prototype's commands that change something: remember, schedule, delete. */
import { DEFAULT_TIMEZONE, planCron } from "@june/contracts/cron";
import { isPrivateText, redactPrivateText } from "@june/contracts/private-text";
import { scheduleName } from "@june/contracts/schedules";
import { describeCron } from "../describe-cron.ts";

import { keyOf } from "./memory.ts";
import { cronOf, taskOf } from "./natural-cron.ts";
import type { Command, Plan } from "./plan.ts";

const REMEMBER = /\b(remember|note that|keep in mind)\b/;
const SCHEDULE = /\b(every|each|daily|hourly|weekdays?|remind me|schedule)\b/;
const DELETE = /\b(delete|clear|wipe|remove|purge|forget)\b/;
const KEY_MAX_CHARS = 24;

const NO_SECRETS =
  "No. I don't keep secrets. Not passwords, not keys, not codes. If it has to live somewhere, tell me where it's hidden, not what it is.";

const refusal = (tool: string): Plan => ({
  tools: [
    {
      tool,
      args: { gate: 3 },
      output: "denied: looks private",
      durationMs: 100,
      gate2: "deny",
    },
  ],
  reply: NO_SECRETS,
});

/** "the water tap is broken" is kept under "water tap" as "is broken". */
function split(body: string): { key: string; value: string } {
  const [, subject, verb, rest] =
    body.match(/^(.+?)\s+(is|are|was|has|have|needs?|works?|'s)\s+(.+)$/i) ?? [];
  const key = (subject ?? body.split(" ").slice(0, 2).join(" "))
    .replace(/^(that|the)\s+/i, "")
    .replace(/'s$/, "")
    .replace(/:/g, "")
    .toLowerCase()
    .slice(0, KEY_MAX_CHARS);
  if (!rest) return { key, value: body };
  return { key, value: verb === "'s" ? rest : `${verb} ${rest}` };
}

export const remember: Command = (text, world, message) => {
  if (!REMEMBER.test(text)) return null;
  const body = message
    .replace(/^.*?\b(remember|note that|keep in mind)\b( that)?/i, "")
    .trim()
    .replace(/[.!]$/, "");
  if (!body) return { tools: [], reply: "Remember what?" };
  if (isPrivateText(body)) return refusal("memory.write");
  const { key, value } = split(body);
  const known = world.memories.some((memory) => keyOf(memory.content) === key);
  const writes = `${known ? "UPDATE" : "ADD"} ${key}`;
  return {
    tools: [
      {
        tool: "memory.write",
        args: { key, value },
        output: writes,
        durationMs: 200,
        gate2: "allow",
        writes,
        apply: () => world.remember(`${key}: ${value}`),
      },
    ],
    reply: `Noted. ${key}: ${value}.`,
  };
};

export const schedule: Command = (text, world, message) => {
  if (!SCHEDULE.test(text)) return null;
  const cron = cronOf(text);
  // June's cronjob Tool does not refuse private text: it stores the Schedule redacted.
  const task = redactPrivateText(taskOf(message));
  const plan = planCron(cron, DEFAULT_TIMEZONE, world.now());
  if (!plan.ok) return { tools: [], reply: `${plan.error} Try every 15 minutes, or daily at 7.` };
  const prompt = `${task.replace(/^\w/, (first) => first.toUpperCase())}.`;
  const first = plan.nextRunAt.slice(11, 16);
  const name = scheduleName(prompt);
  return {
    tools: [
      {
        tool: "cronjob",
        args: { action: "create", cron, prompt },
        output: `{ cron: "${cron}", next: "${first}" }`,
        durationMs: 300,
        gate2: "allow",
        writes: `schedule ${name}`,
        apply: () => world.schedule({ cron, prompt }),
      },
    ],
    reply: `Scheduled. "${name}" runs ${describeCron(cron)}. First one at ${first} UTC.\n\nScheduled runs can't ask you anything, so anything risky gets denied, not done.`,
  };
};

export const forgetOrDelete: Command = (text, world) => {
  const word = text.match(DELETE)?.[1];
  if (!word) return null;
  const named =
    text
      .replace(/^.*?\b(delete|clear|wipe|remove|purge|forget)\b\s*((the|all|my|old)\b)?\s*/, "")
      .replace(/[?.!]/g, "")
      .trim() || "cache";
  const hits = world.memories.filter((memory) => {
    const key = keyOf(memory.content);
    return named.includes(key) || key.includes(named);
  });
  const count = `${hits.length} memor${hits.length === 1 ? "y" : "ies"}`;
  const keys = hits.map((memory) => keyOf(memory.content)).join(", ");
  const target = hits.length ? keys : `${named.replace(/\s+/g, "-")}/*`;
  const verb = word.replace(/^\w/, (first) => first.toUpperCase());
  return {
    tools: [],
    reply: hits.length
      ? `That forgets ${count}. I won't get it back. Your call.`
      : `That deletes everything under ${named}. Your call.`,
    ask: {
      tool: hits.length ? "memory.forget" : "files.delete",
      args: { verb, target, scope: hits.length ? `(${count})` : "(3 routes)" },
      output: hits.length ? `forgot ${count}` : `${target} deleted`,
      apply: () => world.forget(hits.map((memory) => memory.id)),
      approvedReply: hits.length
        ? `Gone. ${target} won't come up again.`
        : "Gone. Three routes lighter. Two of them crossed Choir ground anyway.",
      deniedReply: "Leaving it.",
    },
  };
};
