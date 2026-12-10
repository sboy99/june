# Query-specific context goes last

The Context Builder used to send `Soul → tone → <skill> → <memories> → history → user message`. We decided on `Soul → tone → <session_summary> → history → <skill> → <memories> → user message` ([context engineering spec](../specs/improvement-context-engineering.md), decision 2). The Skill and Memories blocks are chosen for this message: Recall and the Skill match both run on the new user message. They now sit right before it, and everything that changes slowly sits at the front.

Two reasons. First, models attend least to the middle of a long context ("lost in the middle"). With the blocks after the Soul, a long history pushed the Memories and the Skill into that middle, exactly the content picked to answer this question. Next to the question they get the most attention. Second, provider prompt caches match on a prefix. The Skill and Memories change every Turn, so placed second they broke the cache right after the Soul and every Turn paid full price for the history. Now the prefix `Soul → tone → history` only grows from Turn to Turn, so it stays cacheable. The session summary goes between tone and history: it changes only when it is refreshed, and it reads in order before the Turns it precedes.

We considered folding the Skill and Memories into the user message. That would blur the trust boundary: the blocks are untrusted data or guidance, not something the user said, and Gate 1 and the stored message would no longer match what the user typed. So they stay separate system messages, each left out when empty.

Consequences: `context-builder-order.test.ts` and the hard eval `evals/plumbing/context-order.test.ts` pin the order with and without each optional block; tests that read a block by position (`messages[1]`) now find it at the end; the token budget is unchanged (blocks still come out of the history budget before the window is cut); and the live golden set and task suite are to be compared before and after this change, with scores in `last-context-score.json`.

The order of items inside the ranked `<memories>` block is [ADR-0013](0013-ranked-blocks-use-edge-order.md).
