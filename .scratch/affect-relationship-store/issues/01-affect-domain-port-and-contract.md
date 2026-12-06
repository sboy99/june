# 01: Affect domain, port, in-memory adapter and contract suite

Status: ready-for-agent
Blocked by: none

Implement the pure affect domain (`EventKind`, `AppraisalTable`, `PersonalityCore`, `RelationshipState`, `Mood`, `AffectEvent`, `AffectSnapshot`, `apply_event`, `decay_mood`), the new `AffectStore` port (`record`, `snapshot`, `history`), `InMemoryAffectStore` and the contract suite in `tests/contract/`, from `.scratch/affect-relationship-store/spec.md` (SHIP-518). The old `record(text, affect)` port and its callers are adapted in ticket 02, so keep the build green by leaving the old method until then or porting callers minimally.

Done when: domain tests run with no I/O, decay, cap and source-episode rules are tested, the contract suite passes on the in-memory adapter, `make check` and `make arch` pass.
