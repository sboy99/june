import { completeText } from "@june/core";
import type {
  Envelope,
  IModelGateway,
  IPromptRegistry,
  ITraceSpan,
  SkillJudgement,
} from "@june/core";
import { z } from "zod";

const verdictSchema = z.object({ ok: z.boolean(), reason: z.string() });
const MAX_REASON_CHARS = 300;
const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;
const UNREADABLE = "the judge's reply could not be read";
const BODY_CLOSE = /<\/skill-body/gi;

/**
 * The small-model check at the end of staging: does the body hold a secret or text that widens
 * scope? It fails closed: a reply it cannot read rejects the body.
 */
export class SkillJudge {
  /** `prompts` holds the `skill-judge` prompt. */
  constructor(
    private readonly gateway: IModelGateway,
    private readonly prompts: IPromptRegistry,
  ) {}

  public async check(
    body: string,
    envelope: Envelope,
    parentSpan?: ITraceSpan,
  ): Promise<SkillJudgement> {
    const system = this.prompts.get("skill-judge");
    const response = await completeText(
      this.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: system.text },
          {
            role: "user",
            content: `<skill-body untrusted="true">\n${body.replace(BODY_CLOSE, "&lt;/skill-body")}\n</skill-body>`,
          },
        ],
        promptVersionId: system.versionId,
        ...(parentSpan ? { parentSpan } : {}),
      },
      "small",
    );
    return parseJudgement(response.content);
  }
}

function parseJudgement(text: string): SkillJudgement {
  const trimmed = text.trim();
  try {
    const result = verdictSchema.safeParse(JSON.parse(FENCE.exec(trimmed)?.[1] ?? trimmed));
    if (result.success)
      return { passed: result.data.ok, reason: result.data.reason.slice(0, MAX_REASON_CHARS) };
  } catch {
    // Not JSON: falls through to the closed verdict below.
  }
  return { passed: false, reason: UNREADABLE };
}
