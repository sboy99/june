import { expect, test } from "bun:test";

import { compile } from "tailwindcss";

import tokens from "../../../docs/design-system/tokens.json";
import { generate } from "../generate.ts";

const { themeCss } = generate(tokens);

/** The CSS Tailwind produces for a class name on top of the generated theme. */
async function utilities(className: string): Promise<string> {
  const defaults = await Bun.file(Bun.resolveSync("tailwindcss/theme.css", import.meta.dir)).text();
  const compiler = await compile(`${defaults}\n${themeCss}\n@tailwind utilities;`);
  const css = compiler.build([className]);
  const at = css.indexOf(`.${className.replace(/[:./]/g, "\\$&")} {`);
  return at === -1 ? "" : css.slice(at);
}

test.each([
  ["bg-panel", "background-color: var(--panel)"],
  ["bg-scrim", "background-color: var(--scrim)"],
  ["text-muted", "color: var(--text-muted)"],
  ["text-text", "color: var(--text)"],
  ["border-border-variant", "border-color: var(--border-variant)"],
  ["p-3", "padding: var(--space-3)"],
  ["gap-1p5", "gap: var(--space-1p5)"],
  ["rounded-lg", "border-radius: var(--radius-lg)"],
  ["h-titlebar", "height: var(--size-titlebar)"],
  ["max-w-chat-max", "max-width: var(--size-chat-max)"],
  ["shadow-popover", "var(--shadow-popover)"],
  ["font-mono", "font-family: var(--font-mono)"],
  ["text-label", "font-size: var(--text-label)"],
  ["text-glyph", "font-size: var(--text-glyph)"],
  ["size-dot", "width: var(--size-dot)"],
  ["w-sidebar-left", "width: var(--size-sidebar-left)"],
  ["p-px", "padding: 1px"],
  ["w-full", "width: 100%"],
  ["p-0", "padding: 0px"],
  ["min-w-0", "min-width: 0px"],
])("%s resolves to its token", async (className, expected) => {
  expect(await utilities(className)).toContain(expected);
});

test.each(["bg-red-500", "rounded-2xl", "shadow-lg", "lg:flex", "p-5", "w-64", "-mt-5", "p-0.5"])(
  "%s is not available, so a name outside the tokens cannot slip in",
  async (className) => {
    expect(await utilities(className)).toBe("");
  },
);

test("a breakpoint token is a variant", async () => {
  const compiler = await compile(`${themeCss}\n@tailwind utilities;`);

  expect(compiler.build(["wide:flex"])).toContain("@media (width >= 1100px)");
});

test("the glyph style is 16px with no leading, as the design's ⋯", () => {
  expect(themeCss).toContain("--text-glyph: 16px;");
  expect(themeCss).toContain("--text-glyph--line-height: 1;");
});
