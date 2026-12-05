# 02 Review round 1 fixes

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md

1. Build Settings once up front (or via `june.config.load_settings`), mapping `ConfigError`/pydantic validation errors to `EvalSetupError` so `python -m evals` prints `evals: invalid configuration ...` and exits 2, no traceback.
2. Per-case `except Exception` must not swallow `ConfigError`/`SettingsError`; those abort the run with exit 2.
Add tests for both. `make check` must pass.
