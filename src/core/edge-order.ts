/**
 * Arranges ranked items for a long context: the best first, the second-best last, the weakest in
 * the centre, where a model attends least (Liu et al. 2023, "lost in the middle"). Items sorted by
 * score take turns: even ranks fill the front in order, odd ranks the back, reversed. Two or fewer
 * items come back best first. Equal scores keep their input order. Pure: the input is not changed.
 */
export function edgeOrder<T>(items: readonly T[], score: (item: T) => number): readonly T[] {
  const ranked = [...items].sort((a, b) => score(b) - score(a));
  const front = ranked.filter((_, rank) => rank % 2 === 0);
  const back = ranked.filter((_, rank) => rank % 2 === 1).reverse();
  return [...front, ...back];
}
