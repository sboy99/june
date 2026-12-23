import { type TokenSource, tokenSource } from "./source.ts";
import { tailwindBlocks } from "./tailwind.ts";

const NOTICE = "Generated from docs/design-system/tokens.json by packages/tokens. Do not edit.";
const HEADER_CSS = `/* ${NOTICE} */\n`;
const HEADER_TS = `// ${NOTICE}\n`;
const LINE_WIDTH = 100;

function rule(selector: string, declarations: string[]): string {
  return `${selector} {\n${declarations.map((line) => `  ${line}`).join("\n")}\n}\n`;
}

function themeBlocks({ color, shadow }: TokenSource): string[] {
  return color.themes.map(({ id }, index) => {
    const selector = `[data-theme="${id}"]`;
    const declarations = [...color.tokens, ...shadow.tokens].map(({ name, value }) => {
      const themed = value[id];
      if (themed === undefined) throw new Error(`Token "${name}" has no value for theme "${id}"`);
      return `--${name}: ${themed};`;
    });
    // The first theme is the fallback when <html> carries no data-theme.
    return rule(index === 0 ? `:root,\n${selector}` : selector, declarations);
  });
}

function fixedBlock({ spacing, size, breakpoint }: TokenSource): string {
  const all = [spacing, size, breakpoint].flatMap((group) => group.tokens);
  return rule(
    ":root",
    all.map(({ name, value }) => `--${name}: ${value};`),
  );
}

/** Laid out as `bun fmt` would, so formatting never makes the checked-in file stale. */
function nameList(constant: string, names: string[]): string {
  const oneLine = `export const ${constant} = [${names.join(", ")}] as const;`;
  if (oneLine.length <= LINE_WIDTH) return `${oneLine}\n`;
  const lines = names.map((name) => `  ${name},`).join("\n");
  return `export const ${constant} = [\n${lines}\n] as const;\n`;
}

/** What a theme picker draws: the app background, the chrome and June's accent. */
const SWATCH_TOKENS = ["bg", "chrome", "accent"];

function themeList({ color }: TokenSource): string {
  const themes = color.themes.map(({ id, name }) => {
    const swatches = SWATCH_TOKENS.map((swatch) => {
      const value = color.tokens.find((token) => token.name === swatch)?.value[id];
      if (value === undefined) throw new Error(`Theme "${id}" has no "${swatch}" swatch`);
      return `${swatch}: ${JSON.stringify(value)}`;
    });
    const fields = [
      `id: "${id}"`,
      `name: ${JSON.stringify(name)}`,
      `swatches: { ${swatches.join(", ")} }`,
    ];
    return `  {\n${fields.map((field) => `    ${field},\n`).join("")}  },\n`;
  });
  return `export const themes = [\n${themes.join("")}] as const;\n`;
}

/** `matchMedia` takes a width, not a custom property. */
function breakpointValues({ breakpoint }: TokenSource): string {
  const entries = breakpoint.tokens.map(
    ({ name, value }) => `  "${name}": ${JSON.stringify(value)},\n`,
  );
  return `export const breakpoints = {\n${entries.join("")}} as const;\n`;
}

function namesModule(source: TokenSource): string {
  const { color, shadow, spacing, radius, size, breakpoint } = source;
  const groups = { color, shadow, spacing, radius, size, breakpoint };
  const lists = Object.entries(groups).map(([group, { tokens }]) =>
    nameList(
      `${group}Tokens`,
      tokens.map(({ name }) => `"${name}"`),
    ),
  );
  return [HEADER_TS, ...lists, breakpointValues(source), themeList(source)].join("\n");
}

export function generate(input: unknown): { themeCss: string; tokensTs: string } {
  const source = tokenSource.parse(input);
  const mappings = tailwindBlocks(source).map((b) => rule(b.selector, b.declarations));
  return {
    themeCss: [HEADER_CSS, ...themeBlocks(source), fixedBlock(source), ...mappings].join("\n"),
    tokensTs: namesModule(source),
  };
}
