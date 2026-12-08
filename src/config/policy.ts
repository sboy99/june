import { z } from "zod";
import type { Budgets, Policy, Principal, ToolRule } from "@june/core";
import type { Config } from "./config.ts";

// Hard-deny patterns run against the canonical JSON of a call's args, so quotes arrive JSON-escaped.
const SUDO = "\\bsudo\\b";
const DOWNLOAD_PIPED_TO_SHELL = "\\b(?:curl|wget)\\b[^|]*\\|\\s*(?:sudo\\s+)?(?:ba|z|da|k)?sh\\b";
const REDIRECT_OR_TEE = "(?:>>?|\\btee\\b(?:\\s+-\\w+)*)\\s*(?:\\\\?[\"'])?";
const WRITE_OUTSIDE_WORK = `${REDIRECT_OR_TEE}(?:/(?!work(?![\\w.-])|dev/null\\b)|[~$])`;
const WRITE_ESCAPING_WORK = `${REDIRECT_OR_TEE}[^\\s;&|"']*\\.\\./`;
const FILE_PATH_OUTSIDE_WORK = '"path":"(?:/(?!work/)|[^"]*\\.\\.)';

/** Checked-in rules for the user Principal. Order matters; deny rules with a pattern run first. */
export const DEFAULT_USER_RULES: readonly ToolRule[] = [
  { tool: "shell", argsPattern: SUDO, verdict: "deny" },
  { tool: "shell", argsPattern: DOWNLOAD_PIPED_TO_SHELL, verdict: "deny" },
  { tool: "shell", argsPattern: WRITE_OUTSIDE_WORK, verdict: "deny" },
  { tool: "shell", argsPattern: WRITE_ESCAPING_WORK, verdict: "deny" },
  { tool: "files.write", argsPattern: FILE_PATH_OUTSIDE_WORK, verdict: "deny" },
  { tool: "files.read", verdict: "allow" },
  { tool: "files.list", verdict: "allow" },
  { tool: "files.write", verdict: "ask" },
  { tool: "shell", verdict: "ask" },
  // The explicit network Grant for the browser tool: without a non-deny rule here it gets no networked Sandbox.
  { tool: "browser", verdict: "ask" },
];

/** The default user Policy: fixed rules, budgets from config. */
export function defaultUserPolicy(budgets: Budgets): Policy {
  return { principal: "user", grant: DEFAULT_USER_RULES, budgets };
}

const positive = z.number().positive();

const policySchema = z.object({
  principal: z.enum(["user", "scheduler", "subagent"]),
  grant: z.array(
    z.object({
      tool: z.string().min(1),
      argsPattern: z
        .string()
        .refine(isValidRegExp, { message: "is not a valid regular expression" })
        .optional(),
      verdict: z.enum(["allow", "ask", "deny"]),
    }),
  ),
  budgets: z.object({
    maxSteps: positive.int(),
    maxTokens: positive.int(),
    maxCostUsd: positive,
    maxWallMs: positive.int(),
    approvalTimeoutMs: positive.int(),
  }),
});

function isValidRegExp(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

/** A Policy that does not validate. `detail` names the offending fields, never their values. */
export class PolicyError extends Error {
  constructor(readonly detail: string) {
    super(`Invalid policy: ${detail}`);
  }
}

/** Validates an untrusted Policy object and fails fast with a message naming every bad field. */
export function parsePolicy(raw: unknown): Policy {
  const result = policySchema.safeParse(raw);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join(".") || "policy"}: ${issue.message}`)
      .join("; ");
    throw new PolicyError(detail);
  }
  return result.data;
}

/** Reads and validates a Policy file (JSON). Any failure names the file and the reason. */
export async function loadPolicyFile(path: string): Promise<Policy> {
  const fail = (reason: string) => new Error(`Invalid policy file ${path}: ${reason}`);
  let text: string;
  try {
    text = await Bun.file(path).text();
  } catch {
    throw fail("cannot be read");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw fail("not valid JSON");
  }
  try {
    return parsePolicy(raw);
  } catch (error) {
    if (error instanceof PolicyError) throw fail(error.detail);
    throw error;
  }
}

/** Policies by Principal, validated at startup. Env reaches budgets only; rules are checked in. */
export function loadPolicies(config: Config): Partial<Record<Principal, Policy>> {
  const user = parsePolicy(defaultUserPolicy(config.budgets));
  return { user };
}
