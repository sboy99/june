import { afterEach, expect, test, vi } from "vitest";
import { createSafeStorage } from "../index.ts";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const blocked = () => {
  throw new Error("blocked");
};

test("reads back what it saved, until it is cleared", () => {
  const storage = createSafeStorage("tabs");

  storage.setItem("key", "value");
  expect(storage.getItem("key")).toBe("value");

  storage.removeItem("key");
  expect(storage.getItem("key")).toBeNull();
});

test("warns instead of throwing when storage is blocked", () => {
  const storage = createSafeStorage("tabs");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(blocked);
  }

  expect(storage.getItem("key")).toBeNull();
  storage.setItem("key", "value");
  storage.removeItem("key");

  expect(warn.mock.calls.map(([message]) => message)).toEqual([
    "Could not read the saved tabs.",
    "Could not save the tabs. They last until the page closes.",
    "Could not clear the saved tabs.",
  ]);
});
