import type { Message, ModelMessage } from "@june/core";
import type { PersonaProvider } from "./persona-provider.ts";

/** Builds the model context: Persona, then history, then the new user message. */
export class ContextBuilder {
  constructor(private readonly persona: PersonaProvider) {}

  /** v1 sends the whole history; the history window (#14) trims it here. */
  build(history: readonly Message[], userMessage: string): ModelMessage[] {
    return [
      { role: "system", content: this.persona.text },
      ...history.filter((m) => m.content !== "").map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userMessage },
    ];
  }
}
