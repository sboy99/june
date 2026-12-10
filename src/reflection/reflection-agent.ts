import { completeText, fillPrompt } from "@june/core";
import type {
  Envelope,
  Feedback,
  IModelGateway,
  IPromptRegistry,
  ITraceSpan,
  Memory,
} from "@june/core";

import {
  MAX_REFLECTION_CORRECTIONS,
  MAX_REFLECTION_FACTS,
  MAX_REFLECTION_LESSONS,
  parseReflection,
} from "./reflection-output.ts";
import type { ReflectionOutput } from "./reflection-output.ts";
import type { FinishedTurn } from "./reflection-trigger.ts";

const TAG_CLOSE = /<\/(turns|feedback|memories|user_model)/gi;
const escapeTags = (text: string): string => text.replace(TAG_CLOSE, "&lt;/$1");
const oneLine = (text: string): string => escapeTags(text).replace(/[\r\n]+/g, " ");

export interface ReflectionInput {
  /** The Window, oldest first; shown to the model as `t1`, `t2`, ... */
  readonly turns: readonly FinishedTurn[];
  /** Feedback on the Window's Turns. */
  readonly feedback: readonly Feedback[];
  /** The user's live Semantic memories, without the user model. */
  readonly memories: readonly Memory[];
  /** The current user model, if there is one. */
  readonly userModel: Memory | null;
}

/** The ref the model sees for the Turn at `index` in the Window. */
export const turnRef = (index: number): string => `t${index + 1}`;

/**
 * Reads a Window with its Feedback and the user's existing Memories and proposes facts, Lessons and
 * a user model. It never writes: the caller hands the proposals to Gate 3. Invalid output throws
 * `ReflectionOutputInvalid`.
 */
export class ReflectionAgent {
  /** `gateway` is used with the `small` Tier; `prompts` holds the `reflection` prompt. */
  constructor(
    private readonly gateway: IModelGateway,
    private readonly prompts: IPromptRegistry,
  ) {}

  public async reflect(
    input: ReflectionInput,
    envelope: Envelope,
    parentSpan?: ITraceSpan,
  ): Promise<ReflectionOutput> {
    const system = this.prompts.get("reflection");
    const response = await completeText(
      this.gateway,
      {
        envelope,
        messages: [
          {
            role: "system",
            content: fillPrompt(system.text, {
              MAX_REFLECTION_FACTS,
              MAX_REFLECTION_LESSONS,
              MAX_REFLECTION_CORRECTIONS,
            }),
          },
          { role: "user", content: this.prompt(input) },
        ],
        promptVersionId: system.versionId,
        ...(parentSpan ? { parentSpan } : {}),
      },
      "small",
    );
    parentSpan?.setAttribute("reflection.model", response.model);
    return parseReflection(response.content);
  }

  private prompt({ turns, feedback, memories, userModel }: ReflectionInput): string {
    const turnLines = turns.map(
      (t, i) =>
        `${turnRef(i)}: User: ${oneLine(t.user.content)} | Assistant: ${oneLine(t.reply.content)}`,
    );
    const feedbackLines = feedback.flatMap((f) => {
      const index = turns.findIndex((t) => t.user.id === f.turnId);
      return index < 0 ? [] : [`${turnRef(index)}: ${f.kind}`];
    });
    return [
      '<turns untrusted="true">',
      ...turnLines,
      "</turns>",
      '<feedback untrusted="true">',
      ...feedbackLines,
      "</feedback>",
      '<memories untrusted="true">',
      ...memories.map((m, i) => `m${i + 1}: ${oneLine(m.content)}`),
      "</memories>",
      '<user_model untrusted="true">',
      userModel ? oneLine(userModel.content) : "",
      "</user_model>",
    ].join("\n");
  }
}
