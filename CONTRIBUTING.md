# Contributing to june

Thanks for helping. This guide covers how to set up, what a good change looks like, and how releases and the changelog work. Agents follow the same rules; see [AGENTS.md](AGENTS.md).

## Ground rules

- Be kind and assume good faith. Harassment of any kind is not tolerated.
- Open an issue before a large change so we can agree on the approach.
- Report security problems privately through GitHub's "Report a vulnerability" on the Security tab, not in a public issue.

## Setup

june uses [Bun](https://bun.sh) for everything. Do not use `npm`, `yarn`, `pnpm`, `node`, `jest` or `vitest`.

The exception is `apps/web`: it uses Vitest, Biome and Vite, which run on Node, so install Node too (versions in `engines` in [apps/web/package.json](apps/web/package.json)). Its scripts still run through `bun run`.

```bash
bun install            # also points git at .githooks (the pre-commit formatter)
cp .env.example .env   # only needed to run the apps; tests use fakes
```

Docker is needed only for the tools Sandbox and the live evals.

To run the `apps/web` browser tests, install the Playwright browser once:

```bash
cd apps/web
bunx playwright install chromium
```

## Before you open a PR

CI runs these checks. Run them locally first:

```bash
bun check              # type check
bun test               # unit and integration tests in src/
bun test ./packages    # workspace package tests
bun test ./apps/api    # API app tests
bun evals/run.ts       # hard evals (fake model, no network)
bun run depcruise      # module boundary rules
```

For changes in `apps/web`, CI also runs `bun run check` and `bun run test:e2e` there.

`bun run format:check` verifies formatting; the pre-commit hook formats staged files for you.

A change is ready when:

- It has tests. Write the test first, watch it fail, then make it pass. Aim for at least 80% coverage of the code you touch.
- Behaviour that an Eval measures still passes, and a new guardrail or agent behaviour comes with an Eval.
- `docs/architecture.md` is updated if you changed the folder structure or architecture, and `README.md` if you added or changed an environment variable.
- A decision that is hard to reverse gets an ADR in `docs/adr/`.

## Code standards

Architecture rules (checked in review, and by dependency-cruiser where possible):

- **Construct collaborators only in `apps/*/main.ts` and factories.** A store, tracer, queue, bus or client is passed in as a constructor or factory parameter, never created with `new` inside a module.
- **Respect module boundaries.** A module in `src/*` imports only `@june/core`, `@june/errors` and itself. Only `src/store` touches SQLite or Drizzle. See [docs/architecture.md](docs/architecture.md#module-boundaries).
- **Use the Bun APIs:** `bun:sqlite`, `Bun.file`, `Bun.$`. Do not add `better-sqlite3`, `dotenv` or `execa`.
- **Time and ids come from `IClock` and `IIdGenerator`,** so tests stay deterministic.

Style:

- Every class member has an explicit access modifier. Interface members are `public`; everything else is `private` or `protected`. Constructors take none.
- Prefer immutable updates: return a new object instead of mutating an argument.
- Keep functions small (under about 50 lines) and files focused (under about 800 lines). Return early instead of nesting.
- Validate input at system boundaries with Zod. Handle errors explicitly and never swallow them.
- Use the words in [GLOSSARY.md](GLOSSARY.md) (Turn, Session, Gate, Skill, Memory). If a word is missing, add it.
- Never commit secrets. Configuration comes from the environment.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org). The changelog is built from them.

```
<type>: <description>

<optional body explaining why>
```

| Type | Use for | Changelog section |
| ---- | ------- | ----------------- |
| `feat` | a user-visible capability | Added |
| `fix` | a bug fix | Fixed |
| `perf` | a speed or cost improvement | Performance |
| `refactor` | behaviour-preserving change | Changed |
| `docs` | documentation only | Documentation |
| `test`, `ci`, `style`, `chore` | everything else | not listed |

Use an imperative, lowercase description with no trailing period: `feat: throttle provider requests`. Add a scope when it helps: `fix(store): ...`. Mark a breaking change with `!` (`feat!: ...`) and explain it in the body with a `BREAKING CHANGE:` footer.

## Issues and pull requests

Issues live in [GitHub Issues](https://github.com/sboy99/june/issues). Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` (see [docs/agents/triage-labels.md](docs/agents/triage-labels.md)).

**One PR per issue.** Never bundle a whole stage or milestone into one PR.

- Closely related issues may share a PR, but no more than 2 or 3. A PR that closes more must be split.
- If issues depend on each other, open one PR per issue and stack them: each PR's base is the previous PR's branch, not `main`. Retarget to `main` when the parent merges.
- A PR body closes only its own issues (`Closes #n`). Do not list issues it merely builds on.
- Describe what changed and why, and how you tested it. Keep the PR small enough to review in one sitting.

Branch names follow the commit type: `feat/llm-rate-limit`, `fix/toolset-web-matching`.

## Changelog and releases

`CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com) and is generated from commit messages by [git-cliff](https://git-cliff.org) (config in `cliff.toml`). Do not edit released sections by hand. Merge commits, dependency bumps and `test`/`ci`/`style`/`chore` commits are left out, so write `feat`, `fix`, `perf` and `refactor` subjects that read well to a user.

Versions follow [Semantic Versioning](https://semver.org). To cut a release (maintainers):

1. Make sure `main` is green.
2. Bump `version` in `package.json`.
3. Regenerate the changelog for the new tag: `bunx git-cliff --tag vX.Y.Z --output CHANGELOG.md`.
4. Commit as `chore: release vX.Y.Z` and open a PR.
5. After it merges, tag `main` and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.

The tag triggers `release.yml` (GitHub release) and `docker.yml` (multi-arch images on GHCR). Tags with a hyphen, such as `v0.2.0-rc.1`, are published as pre-releases.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
