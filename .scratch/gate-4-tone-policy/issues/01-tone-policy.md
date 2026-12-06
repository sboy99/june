# 01: Gate 4 tone policy end to end

Status: closed
Blocked by: none

Implement the whole spec in `.scratch/gate-4-tone-policy/spec.md` (SHIP-521): `ToneClassifier`, `ModelToneJudge`, tone categories, the Gate 4 tone check, rewrite / regenerate / fallback flow in `ChatService`, `JUNE_TONE_MAX_INTENSITY` and `JUNE_EMOTIONS_ENABLED`, agent builder wiring, unit and chat-flow tests, the 20-conversation red-team test, live eval cases, glossary entries, ADR 0033, ARCHITECTURE touch-ups.

Done when: all spec tests pass, `make check` and `make arch` pass.
