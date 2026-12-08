import { describeToolCallRepositories } from "./tool-call-repositories.contract.ts";
import { InMemoryApprovalRepository, InMemoryToolCallRepository } from "./in-memory-tool-call-repositories.ts";

describeToolCallRepositories("in-memory fake", async () => ({
  toolCalls: new InMemoryToolCallRepository(),
  approvals: new InMemoryApprovalRepository(),
  seedSession: async () => {},
}));
