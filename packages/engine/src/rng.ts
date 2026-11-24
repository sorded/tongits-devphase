/**
 * Mulberry32: a tiny, fast, seedable PRNG. The RNG state is a plain number
 * stored inside game state, so a game is fully reproducible from its seed.
 */
export function nextRandom(state: number): [value: number, nextState: number] {
  const t = (state + 0x6d2b79f5) | 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return [((r ^ (r >>> 14)) >>> 0) / 4294967296, t];
}

/** Fisher–Yates shuffle driven by the seeded RNG. Returns a new array. */
export function shuffle<T>(items: readonly T[], state: number): { result: T[]; state: number } {
  const result = [...items];
  let s = state;
  for (let i = result.length - 1; i > 0; i--) {
    const [v, next] = nextRandom(s);
    s = next;
    const j = Math.floor(v * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return { result, state: s };
}

/** Convenience stateful wrapper for code that doesn't need to persist RNG state (e.g. bots). */
export function createRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    const [v, next] = nextRandom(s);
    s = next;
    return v;
  };
}

export const randomSeed = (): number => (Math.random() * 2 ** 32) | 0;
