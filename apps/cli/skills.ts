import type { SkillDetailItem, SkillItem } from "./client.ts";

/** Numbered list: `1. name status active vN latest vM score S`. */
export function formatSkills(skills: readonly SkillItem[]): string {
  if (skills.length === 0) return "No skills.\n";
  return (
    skills
      .map((s, i) => {
        const active = s.activeVersion === null ? "none active" : `active v${s.activeVersion}`;
        const score = s.evalScore === null ? "no score" : `score ${s.evalScore}`;
        return `${i + 1}. ${s.name} ${s.status} ${active}, latest v${s.latestVersion}, ${score}`;
      })
      .join("\n") + "\n"
  );
}

/** The shown Version's replay results, then its diff against the base Version. */
export function formatSkillDetail(detail: SkillDetailItem): string {
  const { shown, diff } = detail;
  const lines = [
    `${detail.name} ${detail.status} (showing v${shown.version}, tools: ${shown.toolCeiling.join(", ") || "none"})`,
  ];
  const replay = shown.replay;
  if (!replay) lines.push("No replay results yet.");
  else {
    lines.push(
      `Replay: baseline passed ${replay.baselinePassed}, with the skill ${replay.withSkillPassed}, regressions ${replay.regressions}`,
    );
    for (const r of replay.results)
      lines.push(
        `  ${r.test}: baseline ${r.baselinePassed ? "pass" : "fail"}, with skill ${r.withSkillPassed ? "pass" : "fail"}`,
      );
    if (replay.judge)
      lines.push(`Judge: ${replay.judge.passed ? "passed" : "rejected"} (${replay.judge.reason})`);
  }
  lines.push(diff.base === null ? "Diff against nothing:" : `Diff against v${diff.base}:`);
  if (diff.files.length === 0) lines.push("  no changes");
  for (const file of diff.files) lines.push(`--- ${file.path} (${file.change})`, file.patch);
  return `${lines.join("\n")}\n`;
}

/** Maps what the person typed (a name or any unique prefix) to a full Skill name. */
export function resolveSkillName(
  skills: readonly SkillItem[],
  typed: string,
): string | { readonly error: string } {
  const exact = skills.find((s) => s.name === typed);
  if (exact) return exact.name;
  const matches = skills.filter((s) => s.name.startsWith(typed));
  const [only] = matches;
  if (only && matches.length === 1) return only.name;
  if (matches.length > 1)
    return { error: `More than one skill starts with ${typed}. Use more characters.` };
  return { error: `No skill named ${typed}.` };
}
