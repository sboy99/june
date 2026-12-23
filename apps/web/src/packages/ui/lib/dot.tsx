const tones = {
  live: "bg-green",
  fail: "bg-red",
  warn: "bg-yellow",
  accent: "bg-accent",
  off: "bg-text-muted",
} as const;

export type DotTone = keyof typeof tones;

export type DotProps = {
  readonly tone?: DotTone;
  /** Names the state for screen readers. Leave it out when text beside the dot already does. */
  readonly label?: string;
};

export function Dot({ tone = "off", label }: DotProps) {
  const recipe = `inline-block size-dot shrink-0 rounded-full ${tones[tone]}`;
  return label ? (
    <span role="img" aria-label={label} className={recipe} />
  ) : (
    <span aria-hidden="true" className={recipe} />
  );
}
