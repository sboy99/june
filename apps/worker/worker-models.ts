import type { Models as ModelServices } from "@app/api/shared/models.ts";
import type { IMetrics, IPromptRegistry } from "@june/core";

/** The shared model services plus what the worker's handlers read from them. */
export interface WorkerModels extends ModelServices {
  readonly prompts: IPromptRegistry;
  readonly metrics: IMetrics;
}
