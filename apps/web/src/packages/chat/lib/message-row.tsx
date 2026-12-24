import { Button } from "../../ui/index.ts";
import { Diff } from "./diff.tsx";
import { rowClass, Stamp, Who } from "./row.tsx";
import type { ShownMessage } from "./rows.ts";

const PARAGRAPH_BREAK = /\n{2,}/;

const speakers = {
  you: { label: "YOU", row: "border-border-variant bg-panel", who: "text-muted" },
  june: { label: "JUNE", row: "border-border-variant", who: "text-accent" },
} as const;

const notices = {
  warn: {
    role: "status",
    label: "WARN",
    row: "border-yellow bg-warn-bg text-warn-text",
    who: "text-warn-subtle",
    stamp: "text-warn-subtle",
  },
  error: {
    role: "alert",
    label: "ERROR",
    row: "border-red bg-error-bg text-error-text",
    who: "text-error-subtle",
    stamp: "text-error-subtle",
  },
} as const;

type RowProps = { readonly message: ShownMessage };
type OnRetry = ((turnId: string) => void) | undefined;

const caret = (
  <span aria-hidden="true" data-caret className="text-accent motion-safe:animate-pulse">
    ▍
  </span>
);

const thinking = <p className="text-muted motion-safe:animate-pulse">Thinking…</p>;

type ParagraphsProps = { readonly text: string; readonly streaming: boolean };

function Paragraphs({ text, streaming }: ParagraphsProps) {
  const paragraphs = text.split(PARAGRAPH_BREAK);
  // A reply only grows at its end, so a paragraph's place names it.
  return paragraphs.map((paragraph, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: two paragraphs may read the same.
    <p key={index}>
      {paragraph}
      {streaming && index === paragraphs.length - 1 ? caret : null}
    </p>
  ));
}

/** A warning or an error: June speaking up, in its own colour. */
type NoticeRowProps = RowProps & {
  readonly kind: keyof typeof notices;
  readonly onRetry: OnRetry;
  readonly flashed: boolean;
};

function NoticeRow({ message, kind, onRetry, flashed }: NoticeRowProps) {
  const { role, label, row, who, stamp } = notices[kind];
  const { retryTurn } = message;
  return (
    <div
      role={role}
      data-flash={flashed || undefined}
      className={`${rowClass} ${row} px-4 py-2p5 motion-safe:data-flash:animate-jump-flash`}
    >
      <Who className={who}>{label}</Who>
      <div className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{message.content}</div>
      {retryTurn ? (
        <Button disabled={!onRetry} onClick={() => onRetry?.(retryTurn)}>
          Retry
        </Button>
      ) : null}
      <Stamp at={message.createdAt} className={stamp} />
    </div>
  );
}

function SpokenRow({ message }: RowProps) {
  const june = message.role === "assistant";
  const { label, row, who } = june ? speakers.june : speakers.you;
  return (
    <article className={`${rowClass} ${row} px-4 py-3`}>
      <Who className={who}>{label}</Who>
      <div className="flex min-w-0 flex-1 flex-col gap-2p5 whitespace-pre-wrap wrap-anywhere">
        {message.thinking ? (
          thinking
        ) : june ? (
          <Paragraphs text={message.content} streaming={message.streaming ?? false} />
        ) : (
          message.content
        )}
        {message.diff?.length ? <Diff lines={message.diff} /> : null}
      </div>
      <Stamp at={message.createdAt} className="text-muted" />
    </article>
  );
}

/** The guitar line June ends quiet work on. It sits under the text, past the label column. */
function Chord({ chord }: { readonly chord: string }) {
  return (
    <div className="flex gap-4 font-mono text-mono text-muted max-phone:gap-0">
      <span aria-hidden="true" className="w-label-col shrink-0 max-phone:hidden" />
      <p>
        {chord} <em>soft strum</em>
      </p>
    </div>
  );
}

export function MessageRow({
  message,
  onRetry,
  flashed,
}: RowProps & Pick<NoticeRowProps, "onRetry" | "flashed">) {
  const { kind, chord } = message;
  return (
    <>
      {kind === "warn" || kind === "error" ? (
        <NoticeRow message={message} kind={kind} onRetry={onRetry} flashed={flashed} />
      ) : (
        <SpokenRow message={message} />
      )}
      {chord ? <Chord chord={chord} /> : null}
    </>
  );
}
