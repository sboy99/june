import { AffectTracker } from "@june/affect";
import type { AffectConfig, FeedbackConfig } from "@june/config";
import type { IClock, IIdGenerator, IModelGateway, IPromptRegistry } from "@june/core";
import { AbandonSweep, FeedbackClassifier, InferredFeedbackRecorder } from "@june/feedback";
import {
  JuneDb,
  SqliteAffectRepository,
  SqliteFeedbackRepository,
  SqliteMessageRepository,
} from "@june/store";

/** What the worker needs to infer Feedback. Optional: a worker without it leaves `feedback.classify` jobs pending. */
export interface FeedbackDeps {
  /** Its `small` Tier classifies the Turn. */
  readonly gateway: IModelGateway;
  readonly prompts: IPromptRegistry;
  readonly config: FeedbackConfig;
  readonly affect: AffectConfig;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface InferredFeedback {
  /** The `feedback.classify` job handler body. */
  readonly classifier: FeedbackClassifier;
  /** Call on a timer: records an Abandon for each Session left idle past the timeout. */
  readonly abandon: AbandonSweep;
}

/** Builds the classifier and the Abandon sweep over the real store; the worker and the evals share it. */
export function createFeedback(
  deps: FeedbackDeps,
  { db, clock, ids }: Collaborators,
): InferredFeedback {
  const messages = new SqliteMessageRepository(db);
  const recorder = new InferredFeedbackRecorder({
    feedback: new SqliteFeedbackRepository(db),
    affect: new AffectTracker({
      affect: new SqliteAffectRepository(db),
      config: deps.affect,
      clock,
    }),
    clock,
    ids,
  });
  return {
    classifier: new FeedbackClassifier({
      gateway: deps.gateway,
      messages,
      recorder,
      config: deps.config,
      prompts: deps.prompts,
    }),
    abandon: new AbandonSweep({ messages, recorder, config: deps.config, clock }),
  };
}
