import { selectHistoryWindow, type Message, type ModelMessage } from "@june/core";
import type { PersonaProvider } from "./persona-provider.ts";

/** Builds the model context: Persona, then history, then the new user message. */
export class ContextBuilder {
  constructor(
    private readonly persona: PersonaProvider,
    private readonly historyTokens: number,
  ) {}

  /** The history window is the newest whole Turns within `historyTokens`; the new message is always sent. */
  build(history: readonly Message[], userMessage: string): ModelMessage[] {
    return [
      { role: "system", content: this.persona.text },
      ...selectHistoryWindow(history, this.historyTokens).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userMessage },
    ];
  }
}
