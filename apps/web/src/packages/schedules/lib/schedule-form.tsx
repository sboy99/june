import type { SessionId } from "@june/contracts/ids";
import type { Schedule } from "@june/contracts/schedules";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { cronProblem } from "../../api/cron.ts";
import { JuneError } from "../../api/errors.ts";
import { looksSecret } from "../../api/secrets.ts";
import { Button } from "../../ui/index.ts";
import { CronField } from "./cron-field.tsx";
import { type Draft, draftOf, type FormSource, zoneOf } from "./draft.ts";
import { FormFields } from "./form-fields.tsx";
import { note } from "./recipes.ts";
import { useSecond } from "./tick.ts";
import { useSaveSchedule } from "./use-save-schedule.ts";

const MINUTE_MS = 60_000;

/** A refusal says why in June's words; anything else is only worth another try. */
const reason = (error: Error) =>
  error instanceof JuneError && (error.kind === "validation" || error.kind === "not_found")
    ? error.message
    : "Couldn't save that. Try again.";

function missingFrom({ name, prompt }: Draft): string | null {
  if (!name.trim()) return "Give it a name.";
  return prompt.trim() ? null : "Say what June should do.";
}

type ScheduleFormProps = FormSource & {
  /** Where a new Schedule delivers unless another thread is picked. */
  readonly threadId: SessionId | undefined;
  readonly onSaved: (saved: Schedule) => void;
  readonly onClose: () => void;
};

/** What has been written, what is wrong with it, and saving it once nothing is. */
function useScheduleDraft({ threadId, onSaved, ...source }: Omit<ScheduleFormProps, "onClose">) {
  const { schedule } = source;
  const [draft, setDraft] = useState(() => draftOf(source));
  const [tried, setTried] = useState(false);
  const save = useSaveSchedule(schedule);

  const now = Math.floor(useSecond() / MINUTE_MS) * MINUTE_MS;
  const zone = zoneOf(draft.cron, schedule);
  const problem = cronProblem(draft.cron, zone, now);
  const sessionId = draft.sessionId ?? (schedule ? schedule.sessionId : threadId) ?? "";
  const secret = looksSecret(draft.name) || looksSecret(draft.prompt);
  const refusal =
    (secret ? "Schedules can't carry secrets." : null) ??
    (tried ? missingFrom(draft) : null) ??
    (save.error ? reason(save.error) : null);

  return {
    draft,
    sessionId,
    cron: { cron: draft.cron, zone, now, problem },
    refusal,
    saving: save.isPending,
    change: (next: Partial<Draft>) => {
      save.reset();
      setDraft((last) => ({ ...last, ...next }));
    },
    submit: (event: FormEvent) => {
      event.preventDefault();
      setTried(true);
      if (missingFrom(draft) || secret || problem || save.isPending) return;
      save.mutate({ ...draft, sessionId }, { onSuccess: onSaved });
    },
  };
}

/** Writes a new Schedule, or changes one. */
export function ScheduleForm({ onClose, ...props }: ScheduleFormProps) {
  const { draft, sessionId, cron, refusal, saving, change, submit } = useScheduleDraft(props);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => nameInput.current?.focus(), []);
  const { schedule } = props;
  const title = schedule ? "Edit schedule" : "New schedule";

  return (
    <form
      aria-label={title}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border border-border bg-panel p-3"
    >
      <h2 className="text-strong">{title}</h2>
      <FormFields
        draft={draft}
        thread={{ value: sessionId, none: schedule ? "no thread" : "a new thread" }}
        nameInput={nameInput}
        onChange={change}
      />
      <CronField {...cron} onChange={(next) => change({ cron: next })} />
      <p className={note}>
        Unattended policy: nobody is watching, so any ask becomes a denial and risky tools stay off.
      </p>
      {refusal ? (
        <p role="alert" className="text-small text-error-text">
          {refusal}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {schedule ? "Save" : "Create schedule"}
        </Button>
      </div>
    </form>
  );
}
