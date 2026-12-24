/**
 * Gathers changes and applies them together on the next animation frame, so that however fast they
 * come there is one update, and one render, per frame.
 */
export function createFrameBatch<T>(apply: (change: (value: T) => T) => void) {
  let pending: ((value: T) => T)[] = [];
  let applied = Promise.resolve();

  const schedule = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        const changes = pending;
        pending = [];
        apply((value) => changes.reduce((next, change) => change(next), value));
        resolve();
      });
    });

  return {
    add(change: (value: T) => T) {
      if (pending.length === 0) applied = schedule();
      pending.push(change);
    },
    /** Resolves once everything added so far has been applied. */
    applied: () => applied,
  };
}
