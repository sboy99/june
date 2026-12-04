# Model summarizer for Consolidation

Status: ready-for-human
Linear: none linked yet; create or link an issue, then set it to In Review after the commit or PR.

## Problem Statement
Episodes are consolidated but no Facts are produced: the wired `ExtractiveSummarizer.distill` returns nothing. The trigger also counted Sessions in memory.

## Solution
See ADR 0020. A model-backed Summarizer, known Facts passed to `distill`, a pending-Episode trigger, and read-only SQL views.

## User Stories
1. As a user, I want Facts to appear after N Episodes so recall carries durable knowledge.
2. As an operator, I want a cheap model for summaries and a stronger one for Facts, set in `.env`.
3. As a user, I want rephrased known Facts not stored twice and Profile-key updates to supersede.
4. As an operator, I want consolidation to retry after a model failure and survive restarts.
5. As a maintainer, I want to inspect Facts and Episodes with plain SQL.

## Out of scope
Migrating `entries` to two tables; consolidating Scheduled-run output.
