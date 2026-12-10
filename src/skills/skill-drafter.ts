import { completeText, fillPrompt } from "@june/core";
import type {
  Envelope,
  IModelGateway,
  IPromptRegistry,
  ITraceSpan,
  Message,
  ToolCallRecord,
} from "@june/core";

import { MIN_SKILL_TESTS, parseSkillDraft } from "./skill-draft.ts";
import type { SkillDraft } from "./skill-draft.ts";

const MAX_ARGS_CHARS = 200;
const TAG_CLOSE = /<\/loop/gi;
const oneLine = (text: string): string =>
  text.replace(TAG_CLOSE, "&lt;/loop").replace(/[\r\n]+/g, " ");

/** One finished Loop: the user's message, the reply, and the top-level Tool calls between them. */
export interface CandidateLoop {
  readonly user: Message;
  readonly reply: Message;
  readonly calls: readonly ToolCallRecord[];
}

/**
 * Reads one successful Loop and asks the `small` Tier whether a reusable procedure is there. It
 * never writes: the miner checks and stores the draft. Invalid output throws `SkillDraftInvalid`.
 */
export class SkillDrafter {
  /** `prompts` holds the `skill-miner` prompt. */
  constructor(
    private readonly gateway: IModelGateway,
    private readonly prompts: IPromptRegistry,
  ) {}

  /** A draft, or null when the model sees no reusable procedure. */
  public async draft(
    loop: CandidateLoop,
    envelope: Envelope,
    parentSpan?: ITraceSpan,
  ): Promise<SkillDraft | null> {
    const system = this.prompts.get("skill-miner");
    const response = await completeText(
      this.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: fillPrompt(system.text, { MIN_SKILL_TESTS }) },
          { role: "user", content: this.prompt(loop) },
        ],
        promptVersionId: system.versionId,
        ...(parentSpan ? { parentSpan } : {}),
      },
      "small",
    );
    parentSpan?.setAttribute("skills.draft.model", response.model);
    return parseSkillDraft(response.content);
  }

  private prompt({ user, reply, calls }: CandidateLoop): string {
    const callLines = calls.map(
      (c, i) =>
        `${i + 1}. ${c.tool} ${oneLine(JSON.stringify(c.args)).slice(0, MAX_ARGS_CHARS)} -> ${c.ok === false ? "failed" : "ok"}`,
    );
    return [
      '<loop untrusted="true">',
      `User: ${oneLine(user.content)}`,
      "Tool calls:",
      ...callLines,
      `Assistant: ${oneLine(reply.content)}`,
      "</loop>",
    ].join("\n");
  }
}
