# Sidebar

The left panel: routes (chats) and what June remembers. 240px on `panel`, closed with × or ⌘B.

- Section heads (`j-shead`) use the `label` style. The shortcut hint (`j-kbd`) appears only on hover; the × is always there.
- Route rows: the current one uses `selection` and `text`; others `text-muted`, with age on the right. "live" is `green`.
- Memory is a mono key-value list: key in `accent`, value in `text-muted`.
- The foot line states a rule, not a feature: "Secrets are never stored."
- Below 820px it overlays the chat with `shadow-overlay` and starts closed.
