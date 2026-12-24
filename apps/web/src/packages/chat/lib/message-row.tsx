import type { Message } from "@june/contracts/threads";
import { Diff } from "./diff.tsx";
import { rowClass, Stamp, Who } from "./row.tsx";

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

type RowProps = { readonly message: Message };

function Paragraphs({ text }: { readonly text: string }) {
  // A stored reply does not change, so a paragraph's place names it.
  // biome-ignore lint/suspicious/noArrayIndexKey: two paragraphs may read the same.
  return text.split(PARAGRAPH_BREAK).map((paragraph, index) => <p key={index}>{paragraph}</p>);
}

/** A warning or an error: June speaking up, in its own colour. */
function NoticeRow({ message, kind }: RowProps & { readonly kind: keyof typeof notices }) {
  const { role, label, row, who, stamp } = notices[kind];
  return (
    <div role={role} className={`${rowClass} ${row} px-4 py-2p5`}>
      <Who className={who}>{label}</Who>
      <div className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{message.content}</div>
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
        {june ? <Paragraphs text={message.content} /> : message.content}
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

export function MessageRow({ message }: RowProps) {
  const { kind, chord } = message;
  return (
    <>
      {kind === "warn" || kind === "error" ? (
        <NoticeRow message={message} kind={kind} />
      ) : (
        <SpokenRow message={message} />
      )}
      {chord ? <Chord chord={chord} /> : null}
    </>
  );
}
