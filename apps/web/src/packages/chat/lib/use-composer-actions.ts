import type { SessionId } from "@june/contracts/ids";
import { type RefObject, useRef, useState } from "react";
import type { ComposerAction } from "./composer-menu.tsx";
import { useDraftStore } from "./drafts.ts";
import { useAttachMemory } from "./use-attach-memory.ts";

const ROUTE = "Route to ";
const NOISE = "Count the noise";

export type ComposerActionOptions = {
  readonly threadId: SessionId | undefined;
  readonly busy: boolean;
  readonly draft: string;
  readonly input: RefObject<HTMLTextAreaElement | null>;
  readonly onSend: (text: string) => void;
  /** Absent until there is a view to schedule in. */
  readonly onSchedule?: ((prompt: string) => void) | undefined;
  /** Absent until there is a view to visualize in. */
  readonly canVisualize: boolean;
};

/** Opens and closes the menu, and says where focus goes when it does. */
function useMenuFocus(input: RefObject<HTMLTextAreaElement | null>) {
  const [open, setOpen] = useState(false);
  /** Set when the menu is to hand focus to the input rather than back to `⋯`. */
  const toInput = useRef(false);

  const focusInput = () => {
    if (!open) return input.current?.focus();
    toInput.current = true;
    setOpen(false);
  };

  const onCloseAutoFocus = (event: Event) => {
    if (!toInput.current) return;
    toInput.current = false;
    event.preventDefault();
    input.current?.focus();
  };

  return { focusInput, menu: { open, onOpenChange: setOpen, onCloseAutoFocus } };
}

type ActionDeps = ComposerActionOptions & {
  readonly attach: (threadId: SessionId) => void;
  readonly write: (threadId: SessionId, text: string) => void;
  readonly visualizeNext: boolean;
  readonly setVisualizeNext: (on: boolean) => void;
  readonly focusInput: () => void;
  readonly closeMenu: () => void;
};

/** The menu's items, in its order. */
function composerActions(deps: ActionDeps): readonly ComposerAction[] {
  const { threadId, busy, draft, onSend, onSchedule, canVisualize } = deps;
  const { attach, write, visualizeNext, setVisualizeNext, focusInput, closeMenu } = deps;
  /** For an item that needs a thread to act on. */
  const inThread = (act: (id: SessionId) => void) =>
    threadId === undefined
      ? undefined
      : () => {
          act(threadId);
          focusInput();
        };
  return [
    { label: "@ Attach memory", combo: "mod+shift+e", run: inThread(attach) },
    {
      label: "route.plan",
      combo: "mod+shift+l",
      run: inThread((id) => {
        if (!draft.startsWith(ROUTE)) write(id, ROUTE + draft);
      }),
    },
    { label: NOISE, combo: "mod+shift+x", run: busy ? undefined : inThread(() => onSend(NOISE)) },
    {
      label: "Schedule this…",
      combo: "mod+shift+k",
      run:
        onSchedule &&
        (() => {
          closeMenu();
          onSchedule(draft.trim());
        }),
    },
    {
      label: visualizeNext ? "Visualize next send ✓" : "Visualize next send",
      combo: "mod+shift+y",
      separated: true,
      run: canVisualize
        ? () => {
            setVisualizeNext(!visualizeNext);
            focusInput();
          }
        : undefined,
    },
  ];
}

/** What the `⋯` menu does, and how the menu opens and gives focus back. */
export function useComposerActions(options: ComposerActionOptions) {
  const { attach, problem } = useAttachMemory(options.threadId);
  const write = useDraftStore((state) => state.write);
  const visualizeNext = useDraftStore((state) => state.visualizeNext);
  const setVisualizeNext = useDraftStore((state) => state.setVisualizeNext);
  const { focusInput, menu } = useMenuFocus(options.input);
  const actions = composerActions({
    ...options,
    attach,
    write,
    visualizeNext,
    setVisualizeNext,
    focusInput,
    closeMenu: () => menu.onOpenChange(false),
  });

  return {
    menu: { ...menu, actions },
    note: problem ?? (visualizeNext ? "Next send opens in Visualize." : undefined),
  };
}
