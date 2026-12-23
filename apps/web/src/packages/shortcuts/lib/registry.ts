import { type Combo, comboId, matches } from "./combo.ts";

export type Registration = {
  readonly token: symbol;
  readonly combo: Combo;
  readonly description: string | undefined;
  readonly press: (event: KeyboardEvent) => void;
};

/** Oldest first. Replaced on every change, never mutated, so React can compare snapshots. */
let registrations: readonly Registration[] = [];
const subscribers = new Set<() => void>();

/** The newest registration of a combo wins, so only one handler runs per key press. */
function dispatch(event: KeyboardEvent): void {
  if (event.repeat || event.isComposing) return;
  registrations.findLast(({ combo }) => matches(combo, event))?.press(event);
}

function replace(next: readonly Registration[]): void {
  registrations = next;
  // Adding a listener that is already there does nothing.
  if (next.length > 0) window.addEventListener("keydown", dispatch);
  else window.removeEventListener("keydown", dispatch);
  for (const notify of subscribers) notify();
}

/** Returns the function that removes the registration again. */
export function register(registration: Registration, written: string): () => void {
  const id = comboId(registration.combo);
  if (import.meta.env.DEV && registrations.some(({ combo }) => comboId(combo) === id)) {
    console.warn(`Shortcut "${written}" is already registered. Only the newest handler runs.`);
  }
  replace([...registrations, registration]);
  return () => replace(registrations.filter(({ token }) => token !== registration.token));
}

/** Changes a description without moving its registration to the front of the queue. */
export function setDescription(token: symbol, description: string | undefined): void {
  replace(
    registrations.map((current) =>
      current.token === token ? { ...current, description } : current,
    ),
  );
}

export function subscribe(notify: () => void): () => void {
  subscribers.add(notify);
  return () => subscribers.delete(notify);
}

export function snapshot(): readonly Registration[] {
  return registrations;
}
