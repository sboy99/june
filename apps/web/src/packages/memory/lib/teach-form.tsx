import type { MemoryKind } from "@june/contracts/memory";
import { isPrivateText } from "@june/contracts/private-text";
import { type FormEvent, useState } from "react";
import { JuneError } from "../../api/errors.ts";
import { keyValue } from "../../api/key-value.ts";
import { Button } from "../../ui/index.ts";
import { field } from "./recipes.ts";
import { contentOf, type TeachInput, useTeach } from "./use-teach.ts";

const EMPTY: TeachInput = { key: "", value: "", kind: "semantic" };

/** A refusal says why in June's words; anything else is only worth another try. */
const reason = (error: Error) =>
  error instanceof JuneError && error.kind === "validation"
    ? error.message
    : "Couldn't save that. Try again.";

/** Keys read in lower case, and the colon that follows one is the form's to add. */
const asKey = (typed: string) => typed.trim().replace(/:+$/, "").trim().toLowerCase();

/** Whether `key: value` would be read back under a shorter key, and so never be found again. */
const isSplitKey = (key: string) => key !== "" && keyValue(`${key}: value`).key !== key;

type FieldsProps = {
  readonly input: TeachInput;
  readonly onChange: (change: Partial<TeachInput>) => void;
};

function Fields({ input, onChange }: FieldsProps) {
  return (
    <>
      <input
        aria-label="Key"
        placeholder="key"
        required
        value={input.key}
        onChange={(event) => onChange({ key: event.target.value })}
        className={`flex-1 font-mono text-mono max-phone:basis-full ${field}`}
      />
      <input
        aria-label="Value"
        placeholder="what to remember"
        required
        value={input.value}
        onChange={(event) => onChange({ value: event.target.value })}
        className={`flex-3 max-phone:basis-full ${field}`}
      />
      <select
        aria-label="Kind of memory"
        value={input.kind}
        onChange={(event) => onChange({ kind: event.target.value as MemoryKind })}
        className={field}
      >
        <option value="semantic">semantic</option>
        <option value="episodic">episodic</option>
      </select>
    </>
  );
}

type NotesProps = {
  readonly isSplit: boolean;
  readonly isPrivate: boolean;
  readonly error: Error | null;
  readonly done: string | undefined;
};

/** What the form has to say: the hint while typing, then how the write went. */
function Notes({ isSplit, isPrivate, error, done }: NotesProps) {
  return (
    <>
      {isSplit ? (
        <p className="text-small text-muted">A key can't hold a colon followed by a space.</p>
      ) : null}
      {isPrivate ? (
        <p className="text-small text-muted">
          This looks like a secret or personal detail. June doesn't keep those.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-error-text">
          {reason(error)}
        </p>
      ) : null}
      <p role="status" className="text-small text-muted">
        {done}
      </p>
    </>
  );
}

export function TeachForm() {
  const [input, setInput] = useState(EMPTY);
  const teach = useTeach();
  const change = (next: Partial<TeachInput>) => setInput((last) => ({ ...last, ...next }));
  const key = asKey(input.key);
  const value = input.value.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!key || !value || isSplitKey(key) || teach.isPending) return;
    teach.mutate(
      { key, value, kind: input.kind },
      { onSuccess: () => setInput((last) => ({ ...EMPTY, kind: last.kind })) },
    );
  };

  return (
    <div className="flex flex-col gap-1p5">
      <h2 className="text-label font-semibold text-muted uppercase">Teach June something</h2>
      <form
        onSubmit={submit}
        className="flex flex-wrap gap-2 rounded-lg border border-border bg-panel p-3"
      >
        <Fields input={input} onChange={change} />
        <Button type="submit" disabled={teach.isPending}>
          Remember
        </Button>
      </form>
      <Notes
        isSplit={isSplitKey(key)}
        isPrivate={isPrivateText(contentOf(key, value))}
        error={teach.error}
        done={teach.data}
      />
    </div>
  );
}
