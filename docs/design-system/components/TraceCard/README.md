# TraceCard

One step of a run on the Visualize diagram: input, context, LLM call, tool, state write, reply or job.

- `j-trace`, 168px, `panel` fill, `radius-lg`. Kind line in mono uppercase, title in `strong`, meta in mono `text-muted`.
- Colour by kind on the kind line only: LLM calls `accent` (and an accent border), tools `green`, state writes `orange`. Everything else stays neutral.
- Selected step: a 2px `accent` ring. The inspector on the right shows its data.
- Cards sit on `j-canvas` (`diagram-bg`) and are joined by 1px `border` arrows.
