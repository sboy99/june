import { expect, test } from "bun:test";

import { askWords } from "../ask-words.ts";

test.each([
  [
    "shell",
    { command: "rm -r cache" },
    { verb: "Run", target: "rm -r cache", scope: "(in the sandbox)" },
  ],
  [
    "files.write",
    { path: "notes.md", content: "x" },
    { verb: "Write", target: "notes.md", scope: "(replaces any file there)" },
  ],
  ["browser", { url: "https://a.test" }, { verb: "Open", target: "https://a.test" }],
  [
    "browser",
    { url: "https://a.test", click: "#buy" },
    { verb: "Open", target: "https://a.test", scope: "(and click #buy)" },
  ],
  [
    "cronjob",
    { action: "create", cron: "0 9 * * *", prompt: "report" },
    { verb: "Schedule", target: "report", scope: "(0 9 * * *, UTC)" },
  ],
  ["cronjob", { action: "delete", id: "s1" }, { verb: "Delete", target: "Schedule s1" }],
  ["cronjob", { action: "list" }, { verb: "List", target: "your Schedules" }],
  [
    "skill_manage",
    { action: "rollback", name: "tea", version: 2 },
    { verb: "Roll back", target: "Skill tea", scope: "(to version 2)" },
  ],
  [
    "skill_manage",
    { action: "deactivate", name: "tea" },
    { verb: "Deactivate", target: "Skill tea" },
  ],
  ["skill_manage", { action: "show", name: "tea" }, { verb: "Show", target: "Skill tea" }],
  ["skill_manage", { action: "list" }, { verb: "List", target: "your Skills" }],
])("says what a %s call would do: %o", (tool, args, words) => {
  expect(askWords(tool, args)).toEqual(words);
});

test.each([
  ["mcp.mail.send", { verb: "Read", target: "the weather" }],
  ["shell", {}],
  ["files.write", { path: 3 }],
  ["cronjob", { action: "create" }],
  ["cronjob", { action: "purge" }],
  ["skill_manage", { action: "rollback" }],
])("says nothing of a %s call it cannot put honestly: %o", (tool, args) => {
  expect(askWords(tool, args)).toEqual({});
});
