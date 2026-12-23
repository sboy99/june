import { Switch as SwitchPrimitive } from "radix-ui";
import { focusRing } from "./recipes.ts";

export type SwitchProps = Omit<
  SwitchPrimitive.SwitchProps,
  "className" | "style" | "asChild" | "aria-label" | "children"
> & {
  readonly label: string;
};

// The prototype's 30×18 track and 12px thumb, as sums of spacing tokens.
const track = `relative inline-flex h-[calc(var(--space-4)+var(--space-0p5))] w-[calc(var(--space-8)-var(--space-0p5))] shrink-0 cursor-pointer items-center rounded-full border border-border bg-bg data-[state=checked]:border-accent data-[state=checked]:bg-toggle disabled:cursor-default ${focusRing}`;

const thumb =
  "block size-3 translate-x-0p5 rounded-full bg-text-disabled transition-transform data-[state=checked]:translate-x-[calc(var(--space-3)+var(--space-0p5))] data-[state=checked]:bg-accent motion-reduce:transition-none";

export function Switch({ label, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root {...props} aria-label={label} className={track}>
      <SwitchPrimitive.Thumb className={thumb} />
    </SwitchPrimitive.Root>
  );
}
