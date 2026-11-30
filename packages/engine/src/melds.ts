import { type Card, cardPoints, rankOf, suitOf } from './cards.js';

export type MeldKind = 'set' | 'run';

/**
 * A valid meld is either
 *  - a set: 3–4 cards of the same rank, or
 *  - a run: 3+ consecutive cards of the same suit (ace is low only: A-2-3 ok, Q-K-A not).
 */
export function classifyMeld(cards: readonly Card[]): MeldKind | null {
  if (cards.length < 3) return null;
  if (new Set(cards).size !== cards.length) return null;

  const r0 = rankOf(cards[0]!);
  if (cards.every((c) => rankOf(c) === r0)) return cards.length <= 4 ? 'set' : null;

  const s0 = suitOf(cards[0]!);
  if (!cards.every((c) => suitOf(c) === s0)) return null;
  const ranks = cards.map(rankOf).sort((a, b) => a - b);
  for (let i = 1; i < ranks.length; i++) if (ranks[i] !== ranks[i - 1]! + 1) return null;
  return 'run';
}

/** Order a meld's cards for display: runs by rank, sets by suit. */
export function orderMeld(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
}

/** Can these cards be laid off (sapaw) onto an existing meld, keeping its kind? */
export function canLayOff(meld: readonly Card[], cards: readonly Card[]): boolean {
  if (cards.length === 0) return false;
  const kind = classifyMeld(meld);
  return kind !== null && classifyMeld([...meld, ...cards]) === kind;
}

/** Every valid meld that can be formed from a hand (overlapping candidates included). */
export function findAllMelds(hand: readonly Card[]): Card[][] {
  const out: Card[][] = [];

  // Sets: every 3- and 4-card combination within a rank group.
  const byRank = new Map<number, Card[]>();
  for (const c of hand) byRank.set(rankOf(c), [...(byRank.get(rankOf(c)) ?? []), c]);
  for (const group of byRank.values()) {
    if (group.length < 3) continue;
    if (group.length === 4) out.push([...group]);
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++)
        for (let k = j + 1; k < group.length; k++) out.push([group[i]!, group[j]!, group[k]!]);
  }

  // Runs: every window of length ≥ 3 inside each consecutive same-suit stretch.
  const bySuit = new Map<number, Card[]>();
  for (const c of hand) bySuit.set(suitOf(c), [...(bySuit.get(suitOf(c)) ?? []), c]);
  for (const group of bySuit.values()) {
    const sorted = [...group].sort((a, b) => rankOf(a) - rankOf(b));
    let start = 0;
    for (let i = 1; i <= sorted.length; i++) {
      const broke = i === sorted.length || rankOf(sorted[i]!) !== rankOf(sorted[i - 1]!) + 1;
      if (!broke) continue;
      const stretch = sorted.slice(start, i);
      for (let a = 0; a < stretch.length; a++)
        for (let b = a + 3; b <= stretch.length; b++) out.push(stretch.slice(a, b));
      start = i;
    }
  }
  return out;
}

/**
 * A special set: four of a kind, or a same-suit run of 5+ cards (ace low, so
 * 10-J-Q-K-A doesn't count). Held in hand, it keeps you from being burned.
 */
export function hasSpecialSet(hand: readonly Card[]): boolean {
  return findAllMelds(hand).some((m) => {
    const kind = classifyMeld(m);
    return (kind === 'set' && m.length === 4) || (kind === 'run' && m.length >= 5);
  });
}

export interface MeldPartition {
  melds: Card[][];
  deadwood: Card[];
  deadwoodPoints: number;
}

/**
 * Pick a set of non-overlapping melds that minimises leftover (deadwood) points.
 * Exhaustive backtracking: hands are ≤ 14 cards, so this is fast.
 */
export function bestPartition(hand: readonly Card[]): MeldPartition {
  const candidates = findAllMelds(hand);
  const total = hand.reduce((s, c) => s + cardPoints(c), 0);
  let best: { melds: Card[][]; saved: number } = { melds: [], saved: 0 };

  const used = new Set<Card>();
  const chosen: Card[][] = [];
  const search = (from: number, saved: number) => {
    if (saved > best.saved || (saved === best.saved && chosen.length < best.melds.length)) {
      best = { melds: chosen.map((m) => [...m]), saved };
    }
    for (let i = from; i < candidates.length; i++) {
      const m = candidates[i]!;
      if (m.some((c) => used.has(c))) continue;
      m.forEach((c) => used.add(c));
      chosen.push(m);
      search(i + 1, saved + m.reduce((s, c) => s + cardPoints(c), 0));
      chosen.pop();
      m.forEach((c) => used.delete(c));
    }
  };
  search(0, 0);

  const inMeld = new Set(best.melds.flat());
  const deadwood = hand.filter((c) => !inMeld.has(c));
  return { melds: best.melds, deadwood, deadwoodPoints: total - best.saved };
}
