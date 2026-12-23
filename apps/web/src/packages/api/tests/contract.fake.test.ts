import { createFakeClient } from "../fake.ts";
import { describeContract } from "./contract.ts";
import { manualClock } from "./manual-clock.ts";

const client = createFakeClient({ clock: manualClock(), seed: { threads: [] } });

describeContract(() => client);
