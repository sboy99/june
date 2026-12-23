# AlertRow

WARN and ERROR rows sit in the chat flow with a tinted fill and a full coloured border, so they are found at a glance.

| Kind | Border / label | Fill | Text | Time | Role |
| --- | --- | --- | --- | --- | --- |
| WARN | `yellow` | `warn-bg` | `warn-text` | `warn-subtle` | `status` |
| ERROR | `red` | `error-bg` | `error-text` | `error-subtle` | `alert` |

- Padding is `space-2p5` by `space-4`, slightly tighter than a message.
- WARN is for danger in the world (the Choir, Weepers, weather) or a soft limit. ERROR is for June's own failures: a tool that broke, a job that failed.
- Say what happened and what happens next, in one or two sentences. "Retrying in five minutes." Never "Oops".
- Each one also bumps the count in the status bar.
