import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { App } from "./App.tsx";

afterEach(cleanup);

test("renders the app's main region, named june", () => {
  render(<App />);

  expect(screen.getByRole("main", { name: "june" })).toBeDefined();
});
