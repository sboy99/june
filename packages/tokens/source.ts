import { z } from "zod";

const usedName = z.string().regex(/^[a-z][a-z0-9-]*$/);
const cssValue = z.string().regex(/^[^;{}]+$/);
const fixedTokens = z.object({
  tokens: z.array(z.object({ name: usedName, value: cssValue })),
});
const themedTokens = z.array(z.object({ name: usedName, value: z.record(z.string(), cssValue) }));

/** The parts of the design system's tokens.json that end up in CSS. */
export const tokenSource = z.object({
  color: z.object({
    themes: z.array(z.object({ id: usedName, name: z.string().min(1) })).min(1),
    tokens: themedTokens,
  }),
  shadow: z.object({ tokens: themedTokens }),
  type: z.object({
    families: z.record(usedName, cssValue),
    groups: z.array(
      z.object({
        family: usedName,
        styles: z.array(
          z.object({
            name: usedName,
            fontSize: cssValue,
            lineHeight: cssValue,
            fontWeight: z.number(),
            letterSpacing: cssValue.optional(),
          }),
        ),
      }),
    ),
  }),
  spacing: fixedTokens,
  radius: fixedTokens,
  size: fixedTokens,
  breakpoint: fixedTokens,
});

export type TokenSource = z.infer<typeof tokenSource>;
