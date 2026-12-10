# Ranked blocks use edge order

[ADR-0012](0012-query-specific-context-goes-last.md) orders the blocks of the context. This orders the items inside a block that is ranked: today only `<memories>`. Models attend least to the middle of a context (Liu et al. 2023, "Lost in the Middle"), and that holds inside one block as well as across blocks. The block used to list Memories best first, so the weakest sat at the end, next to the question, and the second-best in the middle. We decided on edge order: the best Memory first, the second-best last, the weakest in the centre. With scores A .95, B .60, C .20, D .80, E .50 the block reads A, B, C, E, D ([improvement spec](../specs/improvement-matchers-and-edge-order.md), decisions 8 to 11).

`edgeOrder(items, score)` in `@june/core` is pure and generic: sort by score, even ranks fill the front in order, odd ranks the back reversed; two or fewer items stay best first. Selection is unchanged. The relevance floor, the history-window dedupe and the greedy token fit still take Memories best first, so the same Memories and the same tokens are sent; only the final list is arranged before it is wrapped. Recall keeps each hit's fused relevance through to `memoryBlock` for this.

Exempt: tool specs (a stable order keeps the provider prompt cache valid), history (chronological, and cannot be reordered without changing its meaning) and the Skill (one item). The Session summary is not repeated at the end of the context: it is one block placed by ADR-0012, and a copy would cost tokens every Turn and could drift from the original.

Alternative to compare live: ascending order, best Memory last, right next to the question. The block already sits in the high-attention tail, so it may do as well as edge order or better. The live golden set is to be run with each and the scores written to `last-context-score.json`.

Consequences: `edge-order.test.ts` and `context-builder-memory.test.ts` pin the arrangement and that selection and tokens do not change; `evals/plumbing/context-order.test.ts` pins that the best Memory opens the sent block.
