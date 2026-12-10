import type { SkillStatus } from "@june/core";
import { z } from "zod";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const statusSchema = z.enum(["draft", "staged", "active", "deprecated"]);
const versionSchema = z.coerce.number().int().min(1);

export type Parsed<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** A Skill name is one safe path segment, so a bad one never reaches a store. */
export function parseName(name: string): Parsed<string> {
  return NAME.test(name) && !name.includes("..")
    ? { ok: true, value: name }
    : { ok: false, error: "invalid skill name" };
}

/** `?status=` of `GET /skills`, absent for all. */
export function parseStatus(raw: string | undefined): Parsed<SkillStatus | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  const parsed = statusSchema.safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: "status must be draft, staged, active or deprecated" };
}

/** A Version number from a query (`?version=`) or a body (`{ "version": 2 }`), absent for the default. */
export function parseVersion(raw: unknown): Parsed<number | undefined> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: undefined };
  const parsed = versionSchema.safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: "version must be a positive integer" };
}
