# 01: CLI lives in `interfaces/cli/` and everything still works

**What to build:** Move the seven flat CLI files into the package `src/june/interfaces/cli/` with `git mv`, dropping the `cli_` prefix (`cli.py` becomes `main.py`). `cli/__init__.py` re-exports `main`, so the `june` console script and `python -m june` work unchanged. Update every importer in the same change: inside the package, `__main__.py`, the six CLI test files plus `test_scheduler_wiring.py`, and the `.importlinter` ignore line (`june.interfaces.cli.jobs -> june.scheduling`). No shims at the old paths. Behavior does not change. Test patches that used `cli.<name>` must now target `june.interfaces.cli.main`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Branch `contactsagarbera/ship-514-group-cli-code-in-interfacescli-so` created off `main`; the 8 uncommitted files on `main` are not touched or committed
- [ ] Files moved with `git mv` so `git log --follow` works; old flat modules no longer exist
- [ ] `rg "interfaces\.cli_|interfaces import cli_"` finds nothing in `src`, `tests`, `docs`, `pyproject.toml`
- [ ] Existing CLI tests pass with only import and patch-target changes; each `cli.<name>` monkeypatch was checked to hit `june.interfaces.cli.main`
- [ ] `from june.interfaces.cli import main` works and `june.interfaces.cli:main` in `pyproject.toml` is unchanged
- [ ] `make check` and `make arch` pass
- [ ] `python -m june --help`, `python -m june ask --help` and `python -m june chat --help` work
