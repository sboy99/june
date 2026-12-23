import { fireEvent } from "@testing-library/react";

/** Presses a key where focus is, as a keyboard user does. */
export function press(key: string): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}
