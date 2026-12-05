# ADR 0021: Domain, application and adapters layout in every module

- Status: accepted

## Context
[ADR 0002](0002-ddd-lite.md) gave only `memory` the `domain`, `application` and `adapters` layers and left other modules flat "until rules spread". They spread. `tooling` mixed tools, vendor code and wiring in one flat package: `files.py` and `web_fetch.py` sat in `adapters/` yet were `Tool`s that also called the filesystem and httpx themselves, `delegate.py` and `remember.py` sat at the top level, and the registry was a concrete class with no port. `safety`, `runtime` and `scheduling` mix pure rules and orchestration at their top level the same way.

## Decision
Every bounded module (`tooling`, `safety`, `runtime`, `scheduling`, `conversation`, `llm`) is laid out like `memory`: `ports.py`, `domain/`, `application/`, `adapters/`. A folder with nothing to hold is not created.

- `ports.py` holds every protocol and interface of the module.
- `domain/` holds pure types and rules: no I/O, no logging, no vendor SDK.
- `application/` holds orchestration and business logic, including combining several ports. In `tooling` every `Tool` lives in `application/tools/`; its `run` validates arguments, calls ports and frames the result.
- `adapters/` holds implementers of ports and is the only place external calls happen (filesystem, network, subprocess, database, vendor SDK).

Import-linter enforces it: "adapters over application over domain" (one contract, `Inside every module`, with each module as a container and absent layers optional) and "pure domain" for each module with a `domain`, and only the composition root and tests import adapters.

The tool registry is a port (`ToolRegistry`), with `InMemoryToolRegistry` as its adapter. A `ToolExecutor` in `application/` runs a tool from any registry, so a file-based registry is a new adapter and no other change.

Each tool keeps its name, description and parameter schema as constants at the top of its file, and builds its `ToolDefinition` from them.

## Consequences
One structure to learn; a tool, adapter or rule has one obvious home. Tools become testable against fake ports, with no tmp dirs or httpx mocks. A module with a thin `domain/` still has the folder when it has a rule to put there. The move touches many import paths, so it ships one module per pull request with no behaviour change.

This supersedes ADR 0002. It also amends [ADR 0012](0012-tool-definition-and-registry-adapter.md): argument validation and error wrapping move from `ToolRegistry` to `ToolExecutor`; the rest of that ADR stands.

## Alternatives considered
Keeping modules flat until rules spread (what ADR 0002 chose; the mix in `tooling` shows its cost). A registry class with a subclass per storage type (the port keeps storage out of the validation logic). Keeping `Tool`s in `adapters/` (they hold logic and need ports, so they belong in `application/`).
