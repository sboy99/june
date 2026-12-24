import type { Schedule } from "@june/contracts/schedules";
import type { RefObject } from "react";
import type { Draft } from "./draft.ts";
import { field, note } from "./recipes.ts";
import { useThreadList, useThreadTitle } from "./use-schedules.ts";

const label = `flex min-w-0 flex-1 flex-col gap-1 ${note}`;
const box = `h-control text-body ${field}`;

type ThreadFieldProps = {
  /** Empty for none. */
  readonly value: string;
  /** What having none means here. */
  readonly none: string;
  readonly onChange: (sessionId: string) => void;
};

function ThreadField({ value, none, onChange }: ThreadFieldProps) {
  const threads = useThreadList();
  const titleOf = useThreadTitle();
  const listed = threads.some((thread) => thread.id === value);
  return (
    <label className={label}>
      Deliver to route
      <select value={value} onChange={(event) => onChange(event.target.value)} className={box}>
        {value === "" ? <option value="">{none}</option> : null}
        {value !== "" && !listed ? (
          <option value={value}>{titleOf(value as Schedule["sessionId"])}</option>
        ) : null}
        {threads.map((thread) => (
          <option key={thread.id} value={thread.id}>
            {thread.title}
          </option>
        ))}
      </select>
    </label>
  );
}

type FormFieldsProps = {
  readonly draft: Draft;
  readonly thread: Omit<ThreadFieldProps, "onChange">;
  readonly nameInput: RefObject<HTMLInputElement | null>;
  readonly onChange: (change: Partial<Draft>) => void;
};

/** A Schedule's name, where its results go, and what June does. */
export function FormFields({ draft, thread, nameInput, onChange }: FormFieldsProps) {
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          Name
          <input
            ref={nameInput}
            required
            value={draft.name}
            placeholder="Wind watch"
            autoComplete="off"
            onChange={(event) => onChange({ name: event.target.value })}
            className={box}
          />
        </label>
        <ThreadField {...thread} onChange={(sessionId) => onChange({ sessionId })} />
      </div>
      <label className={label}>
        What June does
        <textarea
          required
          rows={3}
          value={draft.prompt}
          placeholder="Check the wind and say where our scent carries."
          onChange={(event) => onChange({ prompt: event.target.value })}
          className={`py-1 text-body ${field}`}
        />
      </label>
    </>
  );
}
