/**
 * What counts as a secret or a personal detail, written once: June's Gates redact with these rules,
 * and the API, the fake client and the web forms refuse with them.
 */
export interface RedactionRule {
  readonly kind: string;
  /** Must carry the `g` flag. */
  readonly pattern: RegExp;
  /** Extra validation of a match, e.g. a Luhn check; a rejected match is left untouched. */
  readonly accept?: (match: string) => boolean;
}

const MIN_CARD_DIGITS = 13;
const MAX_CARD_DIGITS = 19;
const LUHN_MODULUS = 10;
const LUHN_DOUBLE_OVERFLOW = 9;

function isLuhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > LUHN_DOUBLE_OVERFLOW) digit -= LUHN_DOUBLE_OVERFLOW;
    }
    sum += digit;
    double = !double;
  }
  return sum % LUHN_MODULUS === 0;
}

function isCardNumber(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  return (
    digits.length >= MIN_CARD_DIGITS && digits.length <= MAX_CARD_DIGITS && isLuhnValid(digits)
  );
}

// Token prefixes are unanchored so a key glued to preceding word characters is still caught
// (failing closed on rare look-alikes such as "task-...").
// Order matters: wider shapes (PEM block, bearer header) run before the tokens they may contain.
/** API-key, token and private-key shapes. */
export const SECRET_RULES: readonly RedactionRule[] = [
  {
    kind: "private_key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { kind: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { kind: "jwt", pattern: /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g },
  { kind: "openai_key", pattern: /sk-[A-Za-z0-9_-]{20,}/g },
  { kind: "june_api_token", pattern: /june_[A-Za-z0-9_-]{32,}/g },
  { kind: "github_token", pattern: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: "aws_key", pattern: /AKIA[0-9A-Z]{16}\b/g },
];

// Cards run before phones so a valid card is never half-eaten by a phone shape. Phone shapes are
// deliberately strict (international with +, or grouped 3-3-4) so Luhn-invalid card-like numbers survive.
/** Email, phone and Luhn-validated payment-card numbers. */
export const PII_RULES: readonly RedactionRule[] = [
  { kind: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { kind: "card", pattern: /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, accept: isCardNumber },
  {
    kind: "phone",
    pattern:
      /(?<![\w+])(?:\+\d{1,3}[\s.-]?\(?\d{2,4}\)?(?:[\s.-]?\d{2,4}){2,3}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g,
  },
];

const matches = (text: string, { pattern, accept }: RedactionRule): boolean =>
  [...text.matchAll(pattern)].some(([match]) => !accept || accept(match));

/** Whether June's Gates would redact anything in the text. */
export const isPrivateText = (text: string): boolean =>
  [...SECRET_RULES, ...PII_RULES].some((rule) => matches(text, rule));
