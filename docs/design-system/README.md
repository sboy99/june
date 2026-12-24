# June — design system

June is a guide for the end of the world. She walks point, counts the noise, and tells you the truth in as few words as it takes. The interface is built the same way: Zed's quiet, dense editor chrome, with June's voice on top and nothing decorative except a guitar chord when the work is done.

This system is taken from the v2 Chat and Visualize screens. Every value here is the one those screens use.

## Voice

June talks like SOUL.md: blunt, dry, warm underneath. The UI copy follows her.

- **Short declaratives.** "Limping means slow and loud. We don't take Route 9."
- **Numbers over adjectives.** "2.4 km. About ninety minutes at her pace." Not "a fair distance".
- **Name things the way survivors do.** The Choir (rooted, swaying crowds), Weepers (they track by scent), the Crowned (don't). A job is a "calling" in her speech, but labels in the UI stay literal: `jobs`, `route.plan`.
- **Say what happens next.** Errors end with the plan: "Retrying in five minutes."
- **Ask before anything that cannot be undone**, and name the scope: "Delete depot-cache/* (3 routes)?"
- **Never:** exclamation marks, emoji, "Oops", "I'd be happy to", "Great question".
- **Quiet moments** may end with a chord line: `[ Em — C — G — D ] soft strum`. Once, after the work, never in the middle of it.

Buttons are verbs in sentence case, two words at most: "Send", "Leave it", "Delete". Section heads are uppercase labels: ROUTES, WHAT JUNE REMEMBERS, FIELD REPORT.

## Foundations

**Zed is the base.** Flat panels, 1px borders, no gradients, shadows only on things that float. Compact 13px text on a 20px line, a 4px grid, 4–6px corners.

**Colour.** Five themes, all built on the same 28 semantic tokens, switched by `data-theme` on the root:

| Theme | id | Kind | Accent |
| --- | --- | --- | --- |
| Modest Dark | `modest-dark` | dark | soft slate `#8fa6c4` (the default and the fallback): neutral greys, muted signals, lowest contrast of the set |
| One Dark | `one-dark` | dark | blue `#74ade8` |
| Gruvbox Dark | `gruvbox-dark` | dark | aqua `#83a598` |
| One Light | `one-light` | light | blue `#3e5fd6` |
| Gruvbox Light | `gruvbox-light` | light | teal `#076678` |

- Surfaces step up in this order: `bg` (the chat and the active tab), `panel` (sidebars, tab strip, your messages, the composer, menus), `chrome` (title bar and status bar).
- Lines: `border` for edges and controls, `border-variant` for quiet dividers inside a panel and the outline of June's rows.
- Text: `text`, `text-muted`, `text-subtle`, `text-disabled`, from must-read to decoration.
- `scrim` dims the app behind a dialog. It is the same in every theme.
- `accent` is June. Her label, the running step, the model dot, the Send fill. Use it sparingly so it still means her.
- Signals: `green` done or live, `yellow` warning, `red` error or destructive, `orange` cost. WARN and ERROR rows add their own fill and text pairs (`warn-bg`/`warn-text`, `error-bg`/`error-text`).
- Known weak pairs, kept from the screens and flagged in their notes: `text-subtle` on `panel` in One Dark and Gruvbox Dark (3.6:1), `red` on `panel` in One Dark, Gruvbox Dark and One Light (4.0–4.2:1), `yellow` on `panel` in the light themes (3.0–3.3:1). Each is only used at 11–12px semibold labels or with a stronger colour beside it.

**Type.** IBM Plex Sans for the interface and IBM Plex Mono for anything June computes (tools, memory keys, the field report, model names, code). Plex stands in for Zed's own faces and loads from Google Fonts. Six sans styles (`body`, `chat`, `strong`, `small`, `label`, `glyph`) and three mono (`mono`, `mono-strong`, `kbd`). Message text gets 22px leading; everything else stays at 20.

**Space.** A 4px grid with half steps (`space-0p5` 2px through `space-8` 32px). Chrome is tight (4–8px), chat rows breathe (12px by 16px, 16px apart), the chat column is 760px max with 32px sides.

**Shape.** `radius-md` 4px on controls, `radius-lg` 6px on rows, the composer and menus, `radius-full` only for 6px status dots. Status dots are always 6px.

**Depth.** `shadow-popover` on menus and popovers. `shadow-overlay` on the left sidebar only when it covers the chat (below 820px). The right sidebar never has a shadow.

**Layout.** Title bar 34px, tab strip 34px, status bar 26px, left sidebar 240px, right sidebar 260px. Breakpoints:

- below `bp-wide` (1100px) the right sidebar overlays and starts closed;
- below `bp-medium` (820px) the left sidebar overlays too;
- below `bp-phone` (600px) timestamps, the breadcrumb and window dots hide, and row labels sit above their text.

## The screens

- **Chat.** Title bar (june, breadcrumb, settings gear) → tab strip with the Chat and Visualize icon switch → the chat column of flat rows (YOU, JUNE, tool, WARN, ERROR, ASK) → composer with `⋯` inside → status bar with panel toggles at both ends and the active model on the right. Left: routes and memory. Right: field report.
- **Visualize.** The same shell. The middle shows one run as a diagram of trace cards (input, context, LLM call, tool, LLM call, state write, reply, jobs) above a waterfall. The right panel inspects the selected step: model, tokens, latency, the model's output, and what changed in state.

## Iconography

Small inline stroke SVGs drawn with `currentColor`, 14px in a 16 viewBox (stroke 1.3–1.4) for chrome, 16px in a 24 viewBox (stroke 1.8) for the settings gear. No icon fonts, no filled icons, no emoji.

| Icon | Where | Path |
| --- | --- | --- |
| Chat | view switch | `<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>` |
| Visualize | view switch | three `rx=1` boxes joined by `M6 3.75h4M12.25 5.5v2.5H8v2.5` |
| Left panel | status bar | `<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>` |
| Right panel | status bar | same rect, `<path d="M10 3v10"/>` |
| Settings | title bar | the Lucide-style cog (see the TitleBar card) |

Text glyphs do the rest: `×` closes a panel, `⋯` opens a menu, `›` opens a submenu, `✓`/`✕` mark tool results, `▸` marks the current leg, `▮` counts threat. There is no logo yet: the name is set in Plex Sans 600, lowercase "june" in the title bar.

## Using this system

- Tokens live in `tokens.json`. The page compiles them to CSS custom properties, one `[data-theme="<id>"]` block per theme, with `--font-sans` and `--font-mono`.
- `components/bundle.css` holds every component class (`j-btn`, `j-msg`, `j-composer`, `j-tab`, `j-statusbar`, `j-trace`…), written only against tokens. There is no JS bundle: the previews are plain HTML, and the web app builds its own React components on these classes or on the same tokens.
- In the web app, generate `theme.css` from `tokens.json` at build time and map it into Tailwind v4's `@theme`, so `bg-panel`, `text-muted`, `rounded-lg` and `p-3` resolve to these values. Never paste a hex value into a component.
- How the app gets built, stage by stage, is in **Implementation stages**.
