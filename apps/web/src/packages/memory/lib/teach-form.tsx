import type { MemoryKind } from "@june/contracts/memory";
import { type FormEvent, useState } from "react";
import { JuneError } from "../../api/errors.ts";
import { Button } from "../../ui/index.ts";
import { field } from "./recipes.ts";
import { looksSecret } from "./secret.ts";
import { type Lesson, useTeach } from "./use-teach.ts";

const EMPTY: Lesson = { key: "", value: "", kind: "semantic" };

/** A refusal says why in June's words; anything else is only worth another try. */
const reason = (error: Error) =>
  error instanceof JuneError && error.kind === "validation"
    ? error.message
    : "Couldn't save that. Try again.";

/** Keys read in lower case, and the colon that follows one is the form's to add. */
const asKey = (typed: string) => typed.trim().replace(/:+$/, "").trim().toLowerCase();

export function TeachForm() {
  const [lesson, setLesson] = useState(EMPTY);
  const teach = useTeach();
  const set = (change: Partial<Lesson>) => setLesson((last) => ({ ...last, ...change }));
  const key = asKey(lesson.key);
  const value = lesson.value.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!key || !value || teach.isPending) return;
    teach.mutate(
      { key, value, kind: lesson.kind },
      { onSuccess: () => setLesson((last) => ({ ...EMPTY, kind: last.kind })) },
    );
  };

  return (
    <div className="flex flex-col gap-1p5">
      <h2 className="text-label font-semibold text-muted uppercase">Teach June something</h2>
      <form
        onSubmit={submit}
        className="flex flex-wrap gap-2 rounded-lg border border-border bg-panel p-3"
      >
        <input
          aria-label="Key"
          placeholder="key"
          required
          value={lesson.key}
          onChange={(event) => set({ key: event.target.value })}
          className={`flex-1 font-mono text-mono max-phone:basis-full ${field}`}
        />
        <input
          aria-label="Value"
          placeholder="what to remember"
          required
          value={lesson.value}
          onChange={(event) => set({ value: event.target.value })}
          className={`flex-3 max-phone:basis-full ${field}`}
        />
        <select
          aria-label="Kind of memory"
          value={lesson.kind}
          onChange={(event) => set({ kind: event.target.value as MemoryKind })}
          className={field}
        >
          <option value="semantic">semantic</option>
          <option value="episodic">episodic</option>
        </select>
        <Button type="submit" disabled={teach.isPending}>
          Remember
        </Button>
      </form>
      {looksSecret(`${key} ${value}`) ? (
        <p className="text-small text-muted">This looks like a secret. June doesn't keep those.</p>
      ) : null}
      {teach.isError ? (
        <p role="alert" className="text-small text-error-text">
          {reason(teach.error)}
        </p>
      ) : null}
      <p role="status" className="text-small text-muted">
        {teach.data}
      </p>
    </div>
  );
}
