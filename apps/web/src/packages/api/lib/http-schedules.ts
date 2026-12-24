import type { ScheduleId } from "@june/contracts/ids";
import {
  type RunListQuery,
  runListSchema,
  type ScheduleCreateRequest,
  type ScheduleUpdateRequest,
  scheduleListSchema,
  scheduleSchema,
} from "@june/contracts/schedules";
import type { Http } from "./http.ts";

const pathOf = (id: ScheduleId) => `/schedules/${encodeURIComponent(id)}`;

const write = (method: "POST" | "PATCH", input: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(input),
});

/** `JuneClient.schedules` over the June API. */
export function createHttpSchedules(http: Http) {
  return {
    list: () => http.json(scheduleListSchema, "/schedules"),
    create: (input: ScheduleCreateRequest) =>
      http.json(scheduleSchema, "/schedules", write("POST", input)),
    update: (id: ScheduleId, input: ScheduleUpdateRequest) =>
      http.json(scheduleSchema, pathOf(id), write("PATCH", input)),
    delete: async (id: ScheduleId) => {
      await http.request(pathOf(id), { method: "DELETE" });
    },
    runNow: async (id: ScheduleId) => {
      await http.request(`${pathOf(id)}/run`, { method: "POST" });
    },
  };
}

/** `JuneClient.jobRuns` over the June API. */
export function createHttpJobRuns(http: Http) {
  return {
    list: ({ scheduleId, status, limit }: RunListQuery = {}) => {
      const params = new URLSearchParams();
      if (scheduleId !== undefined) params.set("scheduleId", scheduleId);
      if (status !== undefined) params.set("status", status);
      if (limit !== undefined) params.set("limit", String(limit));
      return http.json(runListSchema, params.size > 0 ? `/runs?${params}` : "/runs");
    },
  };
}
