import { InMemoryMemoryRepository } from "./in-memory-memory-repository.ts";
import { describeMemoryRepository } from "./memory-repository.contract.ts";

describeMemoryRepository("in-memory fake", async () => new InMemoryMemoryRepository());
