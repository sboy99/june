import { embeddingVersionKey, type MemoryVector } from "@june/core";

import type { JuneDb } from "./june-db.ts";
import { assertVectorDim } from "./memory-text.ts";

const VEC_TABLE = /^memory_vec_\d+$/;

/** sqlite-vec fixes the dimension per table, so there is one `vec0` table per dimension; `version` separates models. */
export function vecTableName(dim: number): string {
  if (!Number.isInteger(dim) || dim <= 0) throw new Error(`invalid embedding dimension: ${dim}`);
  return `memory_vec_${dim}`;
}

/** Creates the table for `dim` if missing. Call outside a transaction so a rollback never drops it. */
export function ensureVecTable(db: JuneDb, dim: number): void {
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS ${vecTableName(dim)} USING vec0(` +
      `version text partition key, memory_id text, embedding float[${dim}] distance_metric=cosine)`,
  );
}

export function vecTableExists(db: JuneDb, dim: number): boolean {
  const rows = db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE name = ?",
    vecTableName(dim),
  );
  return rows.length > 0;
}

/** Every `memory_vec_<dim>` table (not the vec0 shadow tables). */
export function allVecTables(db: JuneDb): readonly string[] {
  return db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE name LIKE 'memory_vec_%'")
    .map((row) => row.name)
    .filter((name) => VEC_TABLE.test(name));
}

/** Replaces the vector of one Memory under one version. Must run inside the caller's transaction. */
export function writeVector(db: JuneDb, memoryId: string, vector: MemoryVector): void {
  const table = vecTableName(vector.version.dim);
  const version = embeddingVersionKey(vector.version);
  db.run(`DELETE FROM ${table} WHERE version = ? AND memory_id = ?`, version, memoryId);
  db.run(
    `INSERT INTO ${table}(version, memory_id, embedding) VALUES (?, ?, ?)`,
    version,
    memoryId,
    vector.embedding,
  );
}

/** Checks dimensions and creates the needed tables before a write transaction starts. */
export function prepareVectors(db: JuneDb, vectors: readonly MemoryVector[]): void {
  for (const vector of vectors) {
    assertVectorDim(vector.embedding, vector.version.dim);
    ensureVecTable(db, vector.version.dim);
  }
}
