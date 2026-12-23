# ToolRow

A compact mono row for each tool call June makes, grouped together above the reply they fed.

- `j-msg j-msg-tool`: padding `space-1p5` by `space-4`, `mono` style, `text-muted`. The gap inside a group is `space-1p5`.
- The label is `✓ tool` in `green`, or `✕ tool` with class `fail` in `red`.
- Body: the tool name, then its arguments in `text-subtle`. Right column: duration.
- Clicking a tool row opens that step in Visualize.
