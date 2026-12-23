import { type Theme, useTheme } from "../../theme/index.ts";
import { MenuRadioGroup, MenuRadioItem, Submenu } from "../../ui/index.ts";

/** Painted from the theme's own colours, which are not the active ones: hence inline styles. */
function Swatch({ swatches }: { readonly swatches: Theme["swatches"] }) {
  return (
    <span
      data-swatch=""
      aria-hidden="true"
      className="flex shrink-0 overflow-hidden rounded-sm border border-border"
    >
      <span className="h-3 w-2p5" style={{ backgroundColor: swatches.bg }} />
      <span className="h-3 w-2p5" style={{ backgroundColor: swatches.chrome }} />
      <span className="h-3 w-2p5" style={{ backgroundColor: swatches.accent }} />
    </span>
  );
}

export function ThemeSubmenu() {
  const { theme, setTheme, themes } = useTheme();

  function choose(value: string) {
    const chosen = themes.find(({ id }) => id === value);
    if (chosen) setTheme(chosen.id);
  }

  return (
    <Submenu label="Themes" value={themes.find(({ id }) => id === theme)?.name}>
      <MenuRadioGroup value={theme} onValueChange={choose}>
        {themes.map(({ id, name, kind, swatches }) => (
          <MenuRadioItem key={id} value={id}>
            <Swatch swatches={swatches} />
            <span className="flex-1">{name}</span>
            <span className="text-muted group-data-highlighted/row:text-text">{kind}</span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Submenu>
  );
}
