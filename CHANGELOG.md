# Changelog

All notable changes to june are recorded here. Generated from commit messages by
[git-cliff](https://git-cliff.org); the format follows
[Keep a Changelog](https://keepachangelog.com) and the project uses
[Semantic Versioning](https://semver.org).

## [Unreleased]

### Added

- Throttle provider requests with `JUNE_LLM_RATE_LIMIT_PER_MIN`.
- Offer each Loop only the toolsets its query needs, and let the model load a held-back toolset with `tools.load`.
- Budget each Tier against its model window, reserve room for the reply, and report a context budget on every Turn.
- Summarize Turns that leave the history window; apply a relevance floor and de-duplicate Memories in the context.
- Docker Compose stack and Dockerfiles for the api, worker and cli.
- `JUNE_EMBED_TYPE` for asymmetric embedding models.
- User data export and delete (API routes and CLI commands), with audit-log tombstoning.
- Memory, Reflection, Affect and Skills: recall, extraction, nightly lifecycle sweep, Skills stored in git with Versions.
- Tools in a Docker Sandbox, approvals, and a headless-browser Sandbox.

_Run `bun run changelog` to regenerate this file from the commit history once git-cliff is available._
