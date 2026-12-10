/** A prompt text with the id of its content. */
export interface Prompt {
  readonly text: string;
  /** Hash of `text`: it changes exactly when the text does. */
  readonly versionId: string;
}

/** Where modules get their prompts. No module holds prompt text inline. */
export interface IPromptRegistry {
  /** The current text of `prompts/<name>.md`. Throws when there is none. */
  get(name: string): Prompt;
}

/** Replaces each `{{NAME}}` in a prompt with its value. A placeholder with no value is left as written. */
export function fillPrompt(
  text: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

const FAKE_TEXTS: Readonly<Record<string, string>> = {
  "skill-guidance": "[skill-guidance] {{BODY}}",
};

/** A registry for tests: every prompt reads `[<name>]` with the version id `v-<name>`, unless `texts` says otherwise. */
export function fakePrompts(texts: Readonly<Record<string, string>> = {}): IPromptRegistry {
  return {
    get: (name) => ({
      text: texts[name] ?? FAKE_TEXTS[name] ?? `[${name}]`,
      versionId: `v-${name}`,
    }),
  };
}
