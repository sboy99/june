"""Tables of the feedback signals and Skill stats, shared by the migration and the adapters."""

FEEDBACK_SCHEMA = """
CREATE TABLE IF NOT EXISTS feedback_signals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    episode_id TEXT,
    kind TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_signals_turn
    ON feedback_signals (user_id, session_id, turn_id, created_at, id);
CREATE TABLE IF NOT EXISTS skill_stats (
    skill_name TEXT PRIMARY KEY,
    uses INTEGER NOT NULL,
    successes INTEGER NOT NULL
);
"""
