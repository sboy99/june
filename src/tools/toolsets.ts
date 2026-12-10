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
  [TOOLSET.files]:
    "Workspace files: read, open, view the contents of a file; write, create, save, append to, edit text files, notes, markdown documents, logs, config files, summaries; list files and folders, see what is in a directory.",
  [TOOLSET.exec]:
    "Shell commands and terminal: run commands, scripts, programs, one-liners; execute python, node, bun; run tests, build, compile, install dependencies, npm, git status and log, grep and search code, count lines, check disk space, processes, ports, system information.",
  [TOOLSET.web]:
    "Internet and web: latest news, headlines, current events, election results, what happened, who won, weather today, forecast, temperature, rain, stock and crypto prices, live scores, search the internet, google it, look things up online, best restaurants, product reviews, open websites, URLs and links, read an article or news story, wikipedia, release notes, status pages, up-to-date information.",
  [TOOLSET.background]:
    "Scheduling and delegation: remind me, reminders, ping me later, recurring tasks, repeat every day, every hour, every morning at a set time, every Monday, cron schedule, daily or weekly reports, timers, list or cancel schedules; delegate a task to a sub-agent or helper agent.",
  [TOOLSET.skills]:
    "Learned skills management: list my skills, show skill versions, roll back a skill to a previous version, deactivate or stop using a skill, which skills are active.",
};
