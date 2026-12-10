import { expect, test } from "bun:test";

import { cosineSimilarity } from "./cosine.ts";

test("parallel vectors have similarity 1 and orthogonal ones 0", () => {
  expect(cosineSimilarity(new Float32Array([1, 2]), new Float32Array([2, 4]))).toBeCloseTo(1);
  expect(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1]))).toBe(0);
});

test("a zero vector has similarity 0 instead of NaN", () => {
  expect(cosineSimilarity(new Float32Array([0, 0]), new Float32Array([1, 1]))).toBe(0);
});
