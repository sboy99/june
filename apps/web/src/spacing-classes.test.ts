import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";
import { expect, test } from "vitest";

/**
 * The theme has no spacing multiplier, so `p-0.5` or `w-5` is silently no CSS at all. Every spacing
 * class written in the app must produce some.
 */
const sources = import.meta.glob<string>(
  ["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}", "!./**/tests/**"],
  { query: "?raw", import: "default", eager: true },
);

const SPACING_UTILITY =
  /^(?:\S*:)?-?(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy]|(?:min-|max-)?[wh]|size|basis|inset(?:-[xy])?|top|right|bottom|left|translate-[xy])-[^\s:]+$/;
const STRING_LITERAL = /"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g;

/** The words in string literals that are spacing classes. Comments are not class names. */
function spacingClasses(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  return [...code.matchAll(STRING_LITERAL)]
    .flatMap(([, double, single, template]) => (double ?? single ?? template ?? "").split(/\s+/))
    .filter((word) => SPACING_UTILITY.test(word));
}

// Read from disk: Vitest stubs every stylesheet import to an empty string.
const { resolve } = createRequire(import.meta.url);
const stylesheet = (id: string) => readFile(resolve(id), "utf8");

async function withoutCss(classNames: string[]): Promise<string[]> {
  const [defaults, theme] = await Promise.all([
    stylesheet("tailwindcss/theme.css"),
    stylesheet("@june/tokens/theme.css"),
  ]);
  const design = await loadDesignSystem(`${defaults}\n${theme}\n@tailwind utilities;`);
  const css = design.candidatesToCss(classNames);
  return classNames.filter((_, index) => css[index] === null);
}

test("tells a spacing class that produces CSS from one that does not", async () => {
  expect(await withoutCss(["p-0p5", "p-0.5", "w-5", "hover:h-titlebar"])).toEqual(["p-0.5", "w-5"]);
});

test("every spacing class in the app produces CSS", async () => {
  const used = Object.entries(sources).flatMap(([file, source]) =>
    spacingClasses(source).map((className) => ({ file, className })),
  );
  const broken = new Set(await withoutCss(used.map(({ className }) => className)));

  expect(used.filter(({ className }) => broken.has(className))).toEqual([]);
});
