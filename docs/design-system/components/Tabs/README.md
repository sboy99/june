# Tabs

Chat contexts as tabs, capped at 168px and truncated, with the Chat and Visualize switch at the right end.

- `j-tabbar` is `size-titlebar` tall on `panel`. The active tab takes `bg` so it joins the chat below it.
- Each tab: `max-width: size-tab-max`, ellipsis, full title in `title`. A 6px `j-dot` shows state: `live` green (June is walking point), `fail` red (a job failed). No dot when idle.
- The strip scrolls sideways with its scrollbar hidden. `+` opens a new chat.
- The view switch (`j-seg`) is two icon links with `aria-label`; the current one has `aria-current="page"` and `selection`.
