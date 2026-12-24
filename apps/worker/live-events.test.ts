import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { JuneDb } from "@june/store";

import { createLiveEventSweep } from "./live-events.ts";

test("removes change log rows older than an hour, once every ten minutes", async () => {
  const db = JuneDb.open(":memory:");
  const now = Date.parse("2026-03-01T12:00:00Z");
  const clock = fakeClock(now);
  const add = (ageMinutes: number) =>
    db.run(
      "INSERT INTO live_events(user_id, type, payload, created_at) VALUES ('me', 'memory_changed', '{}', ?)",
      now - ageMinutes * 60_000,
    );
  add(61);
  add(55);
  const sweep = createLiveEventSweep(db, clock);

  await sweep();
  expect(db.rows("live_events")).toHaveLength(1);
  clock.advance(10 * 60_000);
  await sweep();

  expect(db.rows("live_events")).toEqual([]);
  db.close();
});
