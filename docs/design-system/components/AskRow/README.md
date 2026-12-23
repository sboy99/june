# AskRow

The tool-approval row: June stops and asks before a step that cannot be undone.

- `j-msg j-msg-ask`: `panel` fill, `border` outline, `red` ASK label, right padding `space-2p5` so the buttons sit close to the edge.
- The target of the action is mono in `red`, with its scope in plain words: "(3 routes)".
- Two buttons: the safe default (`j-btn`) first, then the destructive verb (`j-btn-danger`). The verb repeats the question's verb.
- When answered, the row collapses to a tool row showing the result. The answer is never undone silently.
- Wraps below 600px: the buttons move under the question.
