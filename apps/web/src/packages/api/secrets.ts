// What June does not keep, as the fake refuses it and the Memory form hints at it. Only June's own
// gates decide for real. The last secret pattern is a card number: 13 to 19 digits, spaced or dashed.
const SECRETS = [
  /password|passcode|api[ _-]?key|token|secret|\bpin\b|\bssn\b|card number/i,
  /\bsk-[a-z0-9]/i,
  /\b(?:\d[ -]?){12,18}\d\b/,
];

// Email and phone, in the shapes of the server's PII check.
const PERSONAL = [
  /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i,
  /(?<![\w+])(?:\+\d{1,3}[\s.-]?\(?\d{2,4}\)?(?:[\s.-]?\d{2,4}){2,3}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4})(?!\d)/,
];

export const looksSecret = (text: string): boolean => SECRETS.some((shape) => shape.test(text));

/** A secret or a personal detail: neither is taken into Memory from a user's own write. */
export const looksPrivate = (text: string): boolean =>
  looksSecret(text) || PERSONAL.some((shape) => shape.test(text));
