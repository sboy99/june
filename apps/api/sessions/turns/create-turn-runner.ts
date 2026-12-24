import { type ITurnRunner, SPAN_NAME } from "@june/core";
import { narrowToCeiling } from "@june/guard";
import { TurnRunner } from "@june/turn";

import { ChatContextBuilder } from "./chat-context-builder.ts";
import type { TurnDeps } from "./deps.ts";
import { traced } from "./traced.ts";

/** The Turn module wired for chat: its context selects tools, and storing the user message is traced. */
export const createTurnRunner = (deps: TurnDeps): ITurnRunner =>
  new TurnRunner({
    context: new ChatContextBuilder(deps),
    sessions: {
      appendUser: (userId, sessionId, message, parent) =>
        traced(deps, parent, SPAN_NAME.messageStore, () =>
          deps.sessions.appendUser(userId, sessionId, message),
        ),
    },
    gates: deps.gates,
    loop: deps.loop,
    toolCalls: deps.toolCalls,
    ...(deps.skillInjections ? { skillInjections: deps.skillInjections } : {}),
    narrowToCeiling,
    clock: deps.clock,
  });
