import { InMemorySkillRepository } from "./in-memory-skill-repository.ts";
import { describeSkillRepository } from "./skill-repository.contract.ts";

describeSkillRepository("in-memory", async () => new InMemorySkillRepository());
