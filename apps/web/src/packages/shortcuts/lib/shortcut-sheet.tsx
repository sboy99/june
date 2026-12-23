import { useSyncExternalStore } from "react";
import { comboId, formatCombo } from "./combo.ts";
import { snapshot, subscribe } from "./registry.ts";

export function ShortcutSheet() {
  const registrations = useSyncExternalStore(subscribe, snapshot);
  // Keyed by combo, so a duplicate shows once, as its newest registration describes it.
  const listed = new Map(registrations.map((entry) => [comboId(entry.combo), entry]));

  return (
    <table aria-label="Keyboard shortcuts" className="w-full text-body text-text">
      <tbody>
        {[...listed].map(([id, { combo, description }]) => (
          <tr key={id}>
            <td className="py-0p5">{description}</td>
            <td className="py-0p5 text-right">
              <kbd className="font-mono text-kbd text-subtle">{formatCombo(combo)}</kbd>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
