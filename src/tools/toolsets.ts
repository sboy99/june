/** The built-in toolsets. Each MCP server is a toolset of its own, named after the server. */
export const TOOLSET = {
  files: "files",
  exec: "exec",
  web: "web",
  background: "background",
  skills: "skills",
} as const;

/**
 * What each built-in toolset is for: the text a query is matched against (embedded once per
 * Embedding version). Keywords a user would use for the task, without filler words, so the match
 * rests on what the toolset does.
 */
export const TOOLSET_DESCRIPTIONS: Readonly<Record<string, string>> = {
  [TOOLSET.files]: "Files: read, write, list files, folders, notes, documents in workspace.",
  [TOOLSET.exec]:
    "Shell: run commands, scripts, programs; build, test, install packages, grep, git, terminal.",
  [TOOLSET.web]: "Web browser: browse websites, open URLs, fetch pages online, internet lookup.",
  [TOOLSET.background]:
    "Background work: schedule recurring jobs, reminders, cron; delegate tasks to sub-agents.",
  [TOOLSET.skills]: "Skills: list learned skills, versions, roll back, deactivate skill.",
};
