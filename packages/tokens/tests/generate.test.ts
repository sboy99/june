import { expect, test } from "bun:test";

import tokens from "../../../docs/design-system/tokens.json";
import { generate } from "../generate.ts";

const { themeCss, tokensTs } = generate(tokens);

/** Evaluates the generated module's array literals without writing it to disk. */
function tokenNames(source: string): Record<string, string[]> {
  const lists = source.matchAll(/export const (\w+Tokens) = \[([^\]]*)\] as const;/g);
  return Object.fromEntries(
    [...lists].map(([, group, body]) => [
      group,
      [...(body ?? "").matchAll(/"([^"]+)"/g)].map(([, name]) => name),
    ]),
  );
}

/** The body of the first rule whose selector list is exactly `selector`. */
function block(selector: string): string {
  const start = themeCss.indexOf(`${selector} {\n`);
  if (start === -1) return "";
  return themeCss.slice(start, themeCss.indexOf("\n}", start));
}

test("emits one block per theme, with Modest Dark also under :root and first", () => {
  expect(block(':root,\n[data-theme="modest-dark"]')).toContain("--panel: #232325;");
  expect(block('[data-theme="one-dark"]')).toContain("--panel: #2f343e;");
  expect(block('[data-theme="gruvbox-dark"]')).toContain("--panel: #32302f;");
  expect(block('[data-theme="one-light"]')).toContain("--panel: #ebebec;");
  expect(block('[data-theme="gruvbox-light"]')).toContain("--panel: #f2e5bc;");
  expect(themeCss.indexOf(":root,")).toBeLessThan(themeCss.indexOf('[data-theme="one-dark"]'));
});

const allTokens = [
  tokens.color,
  tokens.shadow,
  tokens.spacing,
  tokens.radius,
  tokens.size,
  tokens.breakpoint,
].flatMap((group) => group.tokens.map((token) => token.name));

test("emits every token name as a custom property and in the name list", () => {
  const listed: string[] = Object.values(tokenNames(tokensTs)).flat();

  for (const name of allTokens) expect(themeCss).toContain(`--${name}: `);
  expect(listed.sort()).toEqual([...allTokens].sort());
});

test("rejects a token that lacks a value for one of the themes", () => {
  const broken = structuredClone(tokens);
  delete (broken.color.tokens[0]?.value as Record<string, string>)["one-light"];

  expect(() => generate(broken)).toThrow('Token "bg" has no value for theme "one-light"');
});

test("matches the theme.css snapshot", () => {
  expect(themeCss).toMatchSnapshot();
});

test("checked-in theme.css and tokens.ts are up to date (bun run --cwd packages/tokens build)", async () => {
  expect(await Bun.file(`${import.meta.dir}/../theme.css`).text()).toBe(themeCss);
  expect(await Bun.file(`${import.meta.dir}/../tokens.ts`).text()).toBe(tokensTs);
});

test("lists each theme with its bg, chrome and accent swatches", async () => {
  const { themes } = await import("../tokens.ts");

  expect(themes.map((theme) => theme.id)).toEqual([
    "modest-dark",
    "one-dark",
    "gruvbox-dark",
    "one-light",
    "gruvbox-light",
  ]);
  expect(themes[0]).toEqual({
    id: "modest-dark",
    name: "Modest Dark",
    swatches: { bg: "#1c1c1e", chrome: "#2a2a2c", accent: "#8fa6c4" },
  });
});

test("gives the breakpoints' widths to code that cannot read a custom property", () => {
  expect(tokensTs).toContain(
    'export const breakpoints = {\n  "bp-wide": "1100px",\n  "bp-medium": "820px",\n  "bp-phone": "600px",\n} as const;',
  );
});
