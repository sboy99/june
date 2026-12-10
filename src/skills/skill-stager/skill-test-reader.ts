import type { SkillFiles } from "@june/core";

import { MIN_SKILL_TESTS, skillTestSchema } from "../skill-draft.ts";
import type { SkillDraftTest } from "../skill-draft.ts";
import { workPath } from "./work-path.ts";

const TEST_FILE = /^tests\/(\d+)\.json$/;

/** Reads a Version's `tests/<n>.json` files into replayable tests. */
export class SkillTestReader {
  /** The Version's tests in order, or the reason they cannot be used. */
  public read(files: SkillFiles): readonly SkillDraftTest[] | string {
    if (files["SKILL.md"] === undefined) return "the Version has no SKILL.md";
    const entries = Object.keys(files)
      .map((file) => ({ file, n: Number(TEST_FILE.exec(file)?.[1]) }))
      .filter((e) => !Number.isNaN(e.n))
      .toSorted((a, b) => a.n - b.n);
    const tests: SkillDraftTest[] = [];
    for (const { file } of entries) {
      let parsed;
      try {
        parsed = skillTestSchema.safeParse(JSON.parse(files[file]!));
      } catch {
        return `${file} is not valid JSON`;
      }
      if (!parsed.success) return `${file} is not a valid test`;
      const escaping = [
        ...Object.keys(parsed.data.workspace),
        ...parsed.data.assertions.flatMap((a) => ("path" in a ? [a.path] : [])),
      ].filter((p) => workPath(p) === null);
      if (escaping.length > 0) return `${file} names a path outside the workspace`;
      tests.push(parsed.data);
    }
    return tests.length < MIN_SKILL_TESTS ? `fewer than ${MIN_SKILL_TESTS} tests` : tests;
  }
}
