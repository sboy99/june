import { Check, type CheckResult } from "./check.ts";
import { type RedactionRule, redactWithRules } from "./pattern-redactor.ts";

const MIN_CARD_DIGITS = 13;
const MAX_CARD_DIGITS = 19;
const LUHN_MODULUS = 10;
const LUHN_DOUBLE_OVERFLOW = 9;

export function isLuhnValid(digits: string): boolean {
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

// Cards run before phones so a valid card is never half-eaten by a phone shape. Phone shapes are
// deliberately strict (international with +, or grouped 3-3-4) so Luhn-invalid card-like numbers survive.
const PII_RULES: readonly RedactionRule[] = [
  { kind: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { kind: "card", pattern: /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, accept: isCardNumber },
  {
    kind: "phone",
    pattern:
      /(?<![\w+])(?:\+\d{1,3}[\s.-]?\(?\d{2,4}\)?(?:[\s.-]?\d{2,4}){2,3}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g,
  },
];

/** Email, phone and Luhn-validated payment-card numbers. */
export class PiiPatternCheck extends Check {
  public check(content: string): CheckResult {
    return redactWithRules(content, PII_RULES);
  }
}
