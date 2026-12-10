import type { SkillFiles } from "@june/core";

export interface FileDiff {
  readonly path: string;
  readonly change: "added" | "removed" | "modified";
  /** Lines prefixed `+`, `-` or a space; unchanged files are left out of the diff altogether. */
  readonly patch: string;
}

/** Lines of `after` that follow `before` in a longest common subsequence are kept; the rest are `-` and `+`. */
function lineDiff(before: string, after: string): string {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(` ${a[i]}`);
      i += 1;
      j += 1;
    } else if (i < a.length && (j === b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      out.push(`-${a[i]}`);
      i += 1;
    } else {
      out.push(`+${b[j]}`);
      j += 1;
    }
  }
  return out.join("\n");
}

/** What changed from `before` (null: nothing yet) to `after`, file by file, sorted by path. */
export function diffFiles(before: SkillFiles | null, after: SkillFiles): readonly FileDiff[] {
  const old = before ?? {};
  const paths = [...new Set([...Object.keys(old), ...Object.keys(after)])].toSorted();
  return paths.flatMap((path): FileDiff[] => {
    const was = old[path];
    const now = after[path];
    if (was === now) return [];
    if (was === undefined) return [{ path, change: "added", patch: lineDiff("", now!) }];
    if (now === undefined) return [{ path, change: "removed", patch: lineDiff(was, "") }];
    return [{ path, change: "modified", patch: lineDiff(was, now) }];
  });
}
