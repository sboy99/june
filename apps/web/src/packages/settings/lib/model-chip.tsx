import { useState } from "react";
import { Dot, Menu, MenuRadioGroup, MenuRadioItem, Toast } from "../../ui/index.ts";
import { readStoredModel, storeModel } from "./model-storage.ts";
import { MODELS } from "./models.ts";

// `ui` has no chip-shaped button, and its focus recipe is private: the inset ring is restated.
const chip =
  "flex h-full cursor-pointer items-center gap-1p5 px-1p5 font-mono whitespace-nowrap hover:bg-selection hover:text-text aria-expanded:bg-selection aria-expanded:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** The status bar's model: which one answers, and a menu to change it. */
export function ModelChip() {
  const [model, setModel] = useState(readStoredModel);
  const [notice, setNotice] = useState({ isOpen: false, id: 0 });

  function choose(chosen: string) {
    setModel(chosen);
    storeModel(chosen);
    setNotice(({ id }) => ({ isOpen: true, id: id + 1 }));
  }

  return (
    // One element, so the toast's region is not a second item of the status bar. Phones drop it.
    <div className="flex h-full max-phone:hidden">
      <Menu
        side="top"
        align="end"
        trigger={
          <button type="button" aria-label={`Model: ${model}`} title="Model" className={chip}>
            <Dot tone="accent" />
            {model}
          </button>
        }
      >
        <MenuRadioGroup value={model} onValueChange={choose}>
          {MODELS.map((name) => (
            <MenuRadioItem key={name} value={name}>
              <span className="font-mono">{name}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </Menu>
      <Toast
        open={notice.isOpen}
        onOpenChange={(isOpen) => setNotice((current) => ({ ...current, isOpen }))}
        toastId={notice.id}
        message={`Model: ${model}`}
      />
    </div>
  );
}
