import type { TokenSource } from "./source.ts";

/** Tailwind defaults that are removed, so a class name outside the tokens produces nothing. */
const CLEARED_NAMESPACES = ["color", "radius", "shadow", "breakpoint", "text", "font"];

function colorVariables({ color }: TokenSource): string[] {
  return color.tokens.flatMap(({ name }) => {
    const variables = [`--color-${name}: var(--${name});`];
    // `text-muted` must colour text with the text-muted token, not only `text-text-muted`.
    if (name.startsWith("text-")) {
      variables.push(`--text-color-${name.slice("text-".length)}: var(--${name});`);
    }
    return variables;
  });
}

function typeVariables({ type }: TokenSource): string[] {
  const families = Object.entries(type.families).map(
    ([name, value]) => `--font-${name}: ${value};`,
  );
  const styles = type.groups.flatMap((group) => group.styles);
  const sizes = styles.flatMap(({ name, fontSize, lineHeight, fontWeight, letterSpacing }) => [
    `--text-${name}: ${fontSize};`,
    `--text-${name}--line-height: ${lineHeight};`,
    `--text-${name}--font-weight: ${fontWeight};`,
    ...(letterSpacing ? [`--text-${name}--letter-spacing: ${letterSpacing};`] : []),
  ]);
  return [...families, ...sizes];
}

/**
 * `space-3` is used as `p-3`, `size-titlebar` as `h-titlebar`. Tailwind's `--spacing` multiplier is
 * removed, so `p-5` produces nothing; zero is not a design value, so `p-0` and `inset-0` stay.
 */
function spacingVariables({ spacing, size }: TokenSource): string[] {
  return [
    "--spacing-0: 0px;",
    ...spacing.tokens.map(
      ({ name }) => `--spacing-${name.replace(/^space-/, "")}: var(--${name});`,
    ),
    ...size.tokens.map(({ name }) => `--spacing-${name.replace(/^size-/, "")}: var(--${name});`),
  ];
}

/**
 * Values that live in `@theme` itself. A radius token already has Tailwind's name, and a media query
 * cannot read a custom property, so `bp-wide` (the `wide:` variant) carries its value.
 */
function literalVariables({ radius, breakpoint }: TokenSource): string[] {
  return [
    ...radius.tokens.map(({ name, value }) => `--${name}: ${value};`),
    ...breakpoint.tokens.map(
      ({ name, value }) => `--breakpoint-${name.replace(/^bp-/, "")}: ${value};`,
    ),
  ];
}

export function tailwindBlocks(
  source: TokenSource,
): { selector: string; declarations: string[] }[] {
  const cleared = [
    ...CLEARED_NAMESPACES.map((namespace) => `--${namespace}-*: initial;`),
    "--spacing: initial;",
  ];
  // Shadows share their name with the themed property, so `reference` keeps Tailwind from
  // re-declaring `--shadow-popover: var(--shadow-popover)`, which would be a cycle.
  const shadows = source.shadow.tokens.map(({ name }) => `--${name}: var(--${name});`);
  return [
    {
      // `static` emits every variable, used by a utility or not.
      selector: "@theme static",
      declarations: [...cleared, ...typeVariables(source), ...literalVariables(source)],
    },
    {
      selector: "@theme inline",
      declarations: [...colorVariables(source), ...spacingVariables(source)],
    },
    { selector: "@theme inline reference", declarations: shadows },
  ];
}
