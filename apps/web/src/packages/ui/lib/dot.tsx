const tones = {
  live: "bg-green",
  fail: "bg-red",
  warn: "bg-yellow",
  accent: "bg-accent",
  off: "bg-text-muted",
} as const;

export type DotTone = keyof typeof tones;

/** A thread's states, each with its dot's tone and its words for a screen reader. An idle thread has none. */
export const threadStates = {
  busy: { tone: "accent", label: "June is replying" },
  live: { tone: "live", label: "June is working" },
  failed: { tone: "fail", label: "A job failed" },
} as const satisfies Record<string, { readonly tone: DotTone; readonly label: string }>;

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
