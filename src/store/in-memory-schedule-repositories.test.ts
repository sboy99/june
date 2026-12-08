import { describeScheduleRepositories } from "./schedule-repositories.contract.ts";
import { InMemoryRunRepository, InMemoryScheduleRepository } from "./in-memory-schedule-repositories.ts";

describeScheduleRepositories("in-memory", async () => ({
  schedules: new InMemoryScheduleRepository(),
  runs: new InMemoryRunRepository(),
  seedSession: async () => {},
}));
