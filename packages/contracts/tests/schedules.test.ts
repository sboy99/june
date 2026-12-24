import {
  runListSchema,
  runSchema,
  scheduleCreateRequestSchema,
  scheduleListSchema,
  schedulePatchRequestSchema,
  scheduleSchema,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";

import { checkSchema } from "./fixtures.ts";

const AT = "2026-12-24T10:00:00.000Z";

const schedule = {
  id: "sc-1",
  cron: "0 18 * * 1-5",
  timezone: "Asia/Kolkata",
  name: "Depot check",
  prompt: "check the depot",
  sessionId: "s-1",
  status: "paused",
  nextRunAt: AT,
  createdAt: AT,
};

const run = {
  id: "r-1",
  scheduleId: "sc-1",
  sessionId: "s-1",
  fireTime: AT,
  status: "running",
  error: null,
  startedAt: AT,
  finishedAt: null,
};

checkSchema("schedule", scheduleSchema, schedule, { ...schedule, status: "off" });
checkSchema(
  "schedule with no thread",
  scheduleSchema,
  { ...schedule, sessionId: null },
  { ...schedule, sessionId: undefined },
);
checkSchema("scheduleList", scheduleListSchema, [schedule], schedule);
checkSchema("schedulePatchRequest", schedulePatchRequestSchema, { status: "active" }, {});
checkSchema("run", runSchema, run, { ...run, status: "ok" });
checkSchema("denied run", runSchema, { ...run, status: "denied" }, { ...run, status: "refused" });
checkSchema("runList", runListSchema, [run], [{ ...run, startedAt: 0 }]);
checkSchema(
  "scheduleCreateRequest",
  scheduleCreateRequestSchema,
  { cron: "0 9 * * *", prompt: "look", name: "Look", sessionId: "s-1" },
  { cron: "0 9 * * *", prompt: "look", name: "" },
);
checkSchema(
  "scheduleUpdateRequest",
  scheduleUpdateRequestSchema,
  { cron: "0 9 * * *" },
  {
    status: "off",
  },
);
