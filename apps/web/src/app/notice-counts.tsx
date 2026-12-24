import { type StatusKind, useChatStatus } from "../packages/chat/status.ts";

const counts = [
  {
    kind: "warn",
    word: "warning",
    key: "warnings",
    colour: "border-yellow bg-warn-bg text-warn-text",
  },
  { kind: "err", word: "error", key: "errors", colour: "border-red bg-error-bg text-error-text" },
] as const;

type NoticeCountsProps = {
  /** Called once a count has taken the chat to its row, to show it. */
  readonly onJump: () => void;
};

/** How many warnings and errors there are. Each takes the user to the latest one. */
export function NoticeCounts({ onJump }: NoticeCountsProps) {
  const status = useChatStatus();
  const jump = (kind: StatusKind) => {
    status.jumpTo(kind);
    onJump();
  };
  return counts.map(({ kind, word, key, colour }) => {
    const count = status[key];
    return (
      <button
        key={kind}
        type="button"
        disabled={count === 0}
        onClick={() => jump(kind)}
        className={`cursor-pointer whitespace-nowrap rounded-sm border px-1p5 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default ${colour}`}
      >
        {count} {word}
        {count === 1 ? "" : "s"}
      </button>
    );
  });
}
