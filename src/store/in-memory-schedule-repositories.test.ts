import {
  InMemoryRunRepository,
  InMemoryScheduleRepository,
} from "./in-memory-schedule-repositories.ts";
import { describeScheduleRepositories } from "./schedule-repositories.contract.ts";

describeScheduleRepositories("in-memory", async () => ({
  schedules: new InMemoryScheduleRepository(),
  runs: new InMemoryRunRepository(),
  seedSession: async () => {},
}));
