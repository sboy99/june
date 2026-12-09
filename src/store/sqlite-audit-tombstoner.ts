import type { IAuditTombstoner } from "@june/core";
import { eq } from "drizzle-orm";
import type { JuneDb } from "./june-db.ts";
import { auditLog, kv } from "./schema.ts";

const KEY_NAME = "audit.tombstone_key";
const KEY_BYTES = 32;
export const TOMBSTONE_PREFIX = "tombstone:";
/** Tables whose user rows are tombstoned instead of deleted; no `IUserDataSource` claims them, and the schema walk Eval allows them. */
export const TOMBSTONED_TABLES: readonly string[] = ["audit_log"];

const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The narrow update path of the audit log (ADR-0010). It swaps `user_id` for an HMAC-SHA-256 of the id
 * and touches no other column; a database trigger refuses any other audit update. The HMAC key is
 * random, made on first use and kept in `kv`, so a tombstone cannot be reversed by guessing ids.
 */
export class SqliteAuditTombstoner implements IAuditTombstoner {
  constructor(private readonly db: JuneDb) {}

  async tombstoneUser(userId: string): Promise<{ tombstone: string; rows: number }> {
    const tombstone = await this.tombstoneOf(userId);
    const moved = this.db.orm
      .update(auditLog)
      .set({ userId: tombstone })
      .where(eq(auditLog.userId, userId))
      .returning({ id: auditLog.id })
      .all();
    return { tombstone, rows: moved.length };
  }

  private async tombstoneOf(userId: string): Promise<string> {
    const key = await crypto.subtle.importKey("raw", this.key(), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(userId));
    return `${TOMBSTONE_PREFIX}${toHex(new Uint8Array(mac))}`;
  }

  private key(): Uint8Array<ArrayBuffer> {
    const existing = this.db.orm.select().from(kv).where(eq(kv.key, KEY_NAME)).get();
    const hex = existing?.value ?? toHex(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
    if (!existing) this.db.orm.insert(kv).values({ key: KEY_NAME, value: hex }).onConflictDoNothing().run();
    return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  }
}
