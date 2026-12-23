import { fireEvent, waitFor } from "@testing-library/react";
import { expect } from "vitest";

/** Presses a key where focus is, as a keyboard user does. */
export function press(key: string): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}

export function focused(element: () => HTMLElement): Promise<void> {
  return waitFor(() => expect(document.activeElement).toBe(element()));
}
