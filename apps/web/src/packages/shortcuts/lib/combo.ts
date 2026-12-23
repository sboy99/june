export type Combo = {
  readonly key: string;
  readonly mod: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
};

const MODIFIERS = ["mod", "alt", "shift"];

export function parseCombo(combo: string): Combo {
  const parts = combo.toLowerCase().split("+");
  const key = parts.at(-1);
  const modifiers = parts.slice(0, -1);
  if (!key || modifiers.some((modifier) => !MODIFIERS.includes(modifier))) {
    throw new Error(`Invalid shortcut "${combo}": use mod, alt and shift before one key.`);
  }
  return {
    key,
    mod: modifiers.includes("mod"),
    alt: modifiers.includes("alt"),
    shift: modifiers.includes("shift"),
  };
}

/** One spelling per combo, so that "alt+MOD+b" and "mod+alt+b" are the same shortcut. */
export function comboId(combo: Combo): string {
  const modifiers = [combo.mod && "mod", combo.alt && "alt", combo.shift && "shift"];
  return [...modifiers.filter(Boolean), combo.key].join("+");
}

function isMac(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}

/**
 * The typed character follows the keyboard layout, so it wins. When it is not a Latin letter or
 * digit (Option on a Mac, Shift on a digit, a non-Latin layout), the physical key decides.
 */
function matchesKey(key: string, event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() === key) return true;
  if (/^[a-z0-9]$/i.test(event.key)) return false;
  return event.code.replace(/^(Key|Digit)/, "").toLowerCase() === key;
}

export function matches(combo: Combo, event: KeyboardEvent): boolean {
  const mac = isMac();
  return (
    matchesKey(combo.key, event) &&
    event.metaKey === (mac && combo.mod) &&
    event.ctrlKey === (!mac && combo.mod) &&
    event.altKey === combo.alt &&
    event.shiftKey === combo.shift
  );
}

/** The combo as this platform writes it: "⌘⌥B" on a Mac, "Ctrl+Alt+B" elsewhere. */
export function formatCombo(combo: Combo): string {
  const mac = isMac();
  const parts = [
    combo.mod && (mac ? "⌘" : "Ctrl"),
    combo.alt && (mac ? "⌥" : "Alt"),
    combo.shift && (mac ? "⇧" : "Shift"),
    combo.key.length === 1 ? combo.key.toUpperCase() : combo.key,
  ];
  return parts.filter(Boolean).join(mac ? "" : "+");
}
