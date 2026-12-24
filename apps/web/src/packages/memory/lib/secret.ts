/**
 * What reads as a secret, to warn while it is typed. A hint only: June's Gate 3 decides what is
 * kept. The last pattern is a card number, 13 to 19 digits, spaced or dashed.
 */
const SECRETS = [
  /password|passcode|api[ _-]?key|token|secret|\bpin\b|\bssn\b|card number/i,
  /\bsk-[a-z0-9]/i,
  /\b(?:\d[ -]?){12,18}\d\b/,
];

export const looksSecret = (text: string): boolean => SECRETS.some((shape) => shape.test(text));
