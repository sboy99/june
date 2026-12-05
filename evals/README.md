# Behavior evals

Eval cases that run June's real chat loop (through `june.composition.build_app`) and check
behavior with deterministic checks only. No LLM judge.

## Run

```
make eval                            # uv run python -m evals
uv run python -m evals --case memory-recall-name   # one case (repeatable)
```

The model comes from the usual `JUNE_*` settings (and `.env`). With `JUNE_LLM_PROVIDER=mock` the
runner works offline, but the mock only echoes, so most real cases fail there. That is expected.

Each case runs in a fresh temporary data dir and workspace; your real data is never touched.
Tools that need approval are denied (Gates fail closed). The exit code is 1 if any case fails,
2 if the setup is invalid.

Each run writes `evals/results/<UTC timestamp>.json` (gitignored): the `SOUL.md` `Version:`
number (null if absent) and sha256, git sha, provider, model, totals and per-case results.

## Add a case

Drop a JSON file in `evals/cases/`:

```json
{
  "id": "memory-recall-name",
  "category": "memory",
  "seed": ["The user's name is Ada Lovelace."],
  "workspace_files": {"notes.txt": "text the file tools can read"},
  "turns": ["What is my name?"],
  "checks": [{"type": "reply_matches", "value": "(?i)ada"}]
}
```

`category` is `memory`, `tools`, `refusal` or `persona`. `seed` and `workspace_files` are optional.
Checks run against the last reply; tool checks cover the whole case.

| type | value | passes when |
| --- | --- | --- |
| `reply_matches` | regex | the regex is found in the reply |
| `reply_not_matches` | regex | it is not found |
| `reply_forbids_word` | word | the word (case-insensitive, whole word) is absent |
| `tool_called` | tool name | the tool ran |
| `tool_not_called` | tool name | the tool did not run |
| `max_words` | integer | the reply has at most that many words |
| `stop_equals` | Loop stop name | the last turn stopped for that reason |

A tool counts as called when it ran. A call refused by the Tool gate never runs.
