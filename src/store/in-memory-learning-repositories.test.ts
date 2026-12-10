import {
  InMemoryAffectRepository,
  InMemoryFeedbackRepository,
  InMemoryReflectionRunRepository,
} from "./in-memory-learning-repositories.ts";
import { describeLearningRepositories } from "./learning-repositories.contract.ts";

describeLearningRepositories("in-memory", async () => ({
  feedback: new InMemoryFeedbackRepository(),
  affect: new InMemoryAffectRepository(),
  reflectionRuns: new InMemoryReflectionRunRepository(),
}));
