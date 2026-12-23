import { useEffect, useEffectEvent, useState } from "react";
import { parseCombo } from "./combo.ts";
import { isEditable } from "./editable.ts";
import { register, setDescription } from "./registry.ts";

export type ShortcutOptions = {
  /** Fire even while the user is typing in a field. */
  readonly allowInInputs?: boolean;
  /** What the shortcut does, as `ShortcutSheet` shows it. */
  readonly description?: string;
};

export function useShortcut(combo: string, handler: () => void, options?: ShortcutOptions): void {
  const parsed = parseCombo(combo);
  const description = options?.description;
  const [token] = useState(() => Symbol("shortcut"));

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!options?.allowInInputs && isEditable(event.target)) return;
    event.preventDefault();
    handler();
  });

  const add = useEffectEvent(() =>
    register({ token, combo: parsed, description, press: (event) => press(event) }, combo),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new combo is a new registration.
  useEffect(() => add(), [combo]);

  useEffect(() => setDescription(token, description), [token, description]);
}
