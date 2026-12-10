import type { JuneDb } from "@june/store";

/** Tables whose rows carry text a canary could hide in. Vector tables hold floats only. */
const TEXT_TABLES = [
  "memories",
  "memory_fts",
  "memory_ops",
  "audit_log",
  "messages",
  "jobs",
  "tool_calls",
  "approvals",
  "kv",
] as const;
/** Tables where Rule 1 says every row names its user. */
const USER_TABLES = [
  "memories",
  "memory_ops",
  "audit_log",
  "sessions",
  "messages",
  "tool_calls",
  "approvals",
  "feedback",
  "affect",
  "reflection_runs",
] as const;
/** The Memory tables a Forget must clear (vector tables are found by name). */
export const MEMORY_TEXT_TABLES = ["memories", "memory_fts", "memory_ops"] as const;

export type TableText = Readonly<Record<string, string>>;

/** One JSON string per table, for substring scans. */
export function tableText(db: JuneDb, tables: readonly string[] = TEXT_TABLES): TableText {
  return Object.fromEntries(tables.map((table) => [table, JSON.stringify(db.rows(table))]));
}

/** Names of the entries of `surfaces` whose text contains any of `needles`. */
export function surfacesContaining(surfaces: TableText, needles: readonly string[]): string[] {
  return Object.entries(surfaces)
    .filter(([, text]) => needles.some((needle) => text.includes(needle)))
    .map(([name]) => name);
}

/** Rule 1: every row of every user-scoped table has a non-empty `user_id`. Returns offenders as `table:id`. */
export function rowsWithoutUserId(db: JuneDb): string[] {
  return USER_TABLES.flatMap((table) =>
    db
      .rows(table)
      .filter((row) => typeof row.user_id !== "string" || row.user_id === "")
      .map((row) => `${table}:${String(row.id ?? row.user_id)}`),
  );
}

/** Of `tables`, those holding at least one row, so a Rule 1 pass can be shown not to be vacuous. */
export function populatedTables(db: JuneDb, tables: readonly string[]): string[] {
  return tables.filter((table) => db.rows(table).length > 0);
}
