import type { Schedule } from "@june/contracts/schedules";
import { useEffect, useRef, useState } from "react";
import type { FormSource } from "./draft.ts";
import { dayAndTimeOf } from "./when.ts";

type Open = FormSource & {
  /** Each opening is a form of its own. */
  readonly key: number;
};

/** Which form is open, what the last save said, and where the focus goes back to. */
export function useForm(prefill: string | undefined, onPrefillTaken: (() => void) | undefined) {
  const [open, setOpen] = useState<Open | null>(() =>
    prefill === undefined ? null : { prompt: prefill, key: 0 },
  );
  const [said, setSaid] = useState("");
  const opener = useRef<HTMLElement>(null);
  useEffect(() => {
    if (prefill !== undefined) onPrefillTaken?.();
  }, [prefill, onPrefillTaken]);

  const close = () => {
    opener.current?.focus();
    setOpen(null);
  };

  return {
    open,
    said,
    close,
    show: (from: HTMLElement, source: FormSource = {}) => {
      opener.current = from;
      setSaid("");
      setOpen((last) => ({ ...source, key: (last?.key ?? 0) + 1 }));
    },
    saved: ({ name, status, nextRunAt }: Schedule) => {
      const next = status === "active" ? ` Next at ${dayAndTimeOf(nextRunAt)}.` : "";
      setSaid(`${name} saved.${next}`);
      close();
    },
  };
}
