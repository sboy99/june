import type { TraceStep } from "@june/contracts/traces";
import { kindNames } from "./looks.ts";

/** The selected step's rows and code, as text: nothing a step holds is read as markup. */
export function Inspector({ step }: { readonly step: TraceStep }) {
  return (
    <section
      aria-label="Step inspector"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-panel p-3"
    >
      <div>
        <p className="font-mono text-label uppercase text-muted">Step · {kindNames[step.kind]}</p>
        <h2 className="break-words text-strong">{step.name}</h2>
      </div>
      {step.rows.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-mono text-mono">
          {step.rows.map(({ key, value }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: keys may repeat, and rows never move
            <div key={index} className="contents">
              <dt className="text-muted">{key}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {step.code ? (
        <pre className="whitespace-pre-wrap break-words rounded-md border border-border-variant bg-bg p-2 font-mono text-mono">
          {step.code}
        </pre>
      ) : null}
    </section>
  );
}
