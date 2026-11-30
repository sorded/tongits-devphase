import { type Card, bestPartition, classifyMeld, orderMeld, sortCards } from '@cardhub/engine';
import { looseSlotAt } from './layout';

/**
 * Your hand's groups: client-only arrangement of the cards you hold. A group
 * can be any 2+ cards; groups that are real melds (sets/runs) are the ones
 * that keep their points safe.
 */

export type SortMode = 'rank' | 'suit';

/** Any 2+ cards can be grouped; a group that drops below this breaks up into loose cards. */
export const MIN_GROUP = 2;
export const isMeld = (cards: readonly Card[]) => classifyMeld(cards) !== null;

/** Groups keep only cards you still hold, and dissolve once they get too small. */
export function liveOnly(groups: Card[][], hand: readonly Card[]): Card[][] {
  const held = new Set(hand);
  return groups.map((g) => g.filter((c) => held.has(c))).filter((g) => g.length >= MIN_GROUP);
}

/** Loose points left once meld groups are set aside and everything else is melded as well as it can be. */
export function leftoverPoints(groups: Card[][], hand: readonly Card[]): number {
  const safe = new Set(groups.filter(isMeld).flat());
  return bestPartition(hand.filter((c) => !safe.has(c))).deadwoodPoints;
}

/**
 * Put loose cards into groups they complete or extend into a meld: a 4th queen
 * onto Q-Q-Q, 8♥ onto 5-6-7♥, a third 7 onto a pair of 7s. When a card fits
 * more than one group, or would do better in a new meld of its own, the choice
 * that leaves the fewest loose points wins.
 */
export function absorbIntoGroups(groups: Card[][], hand: readonly Card[]): Card[][] {
  let gs = groups.map((g) => [...g]);
  for (;;) {
    const inGroup = new Set(gs.flat());
    const loose = hand.filter((c) => !inGroup.has(c));
    const baseline = leftoverPoints(gs, hand);
    let best: { gs: Card[][]; score: number } | null = null;
    for (const c of loose) {
      for (let gi = 0; gi < gs.length; gi++) {
        const merged = [...gs[gi]!, c];
        if (!isMeld(merged)) continue;
        const next = gs.map((g, i) => (i === gi ? orderMeld(merged) : g));
        const score = leftoverPoints(next, hand);
        if (score <= baseline && (best === null || score < best.score)) best = { gs: next, score };
      }
    }
    if (best === null) return gs;
    gs = best.gs;
  }
}

/**
 * Extend your groups with any card that fits them, keep your meld groups,
 * then group new melds found among the rest. Those may take cards out of
 * groups you made yourself that aren't melds.
 */
export function regroup(base: Card[][], hand: readonly Card[]): Card[][] {
  const groups = absorbIntoGroups(liveOnly(base, hand), hand);
  const melds = groups.filter(isMeld);
  const safe = new Set(melds.flat());
  const fresh = bestPartition(hand.filter((c) => !safe.has(c))).melds.map((m) => orderMeld(m));
  const used = new Set(fresh.flat());
  const mine = groups
    .filter((g) => !isMeld(g))
    .map((g) => g.filter((c) => !used.has(c)))
    .filter((g) => g.length >= MIN_GROUP);
  return [...melds, ...fresh, ...mine];
}

/** Sorting: pull fitting cards into groups, then order every group and the loose cards. */
export function sortedGroups(groups: Card[][], hand: readonly Card[], mode: SortMode): Card[][] {
  return absorbIntoGroups(liveOnly(groups, hand), hand).map((g) => (isMeld(g) ? orderMeld(g) : sortCards(g, mode)));
}

/** Take some cards out of the groups; groups left too small break up into loose cards. */
export function without(cards: readonly Card[], groupsIn: Card[][], looseIn: Card[]) {
  const moving = new Set(cards);
  const trimmed = groupsIn.map((g) => g.filter((c) => !moving.has(c)));
  return {
    groups: trimmed.filter((g) => g.length >= MIN_GROUP),
    rest: [...trimmed.filter((g) => g.length < MIN_GROUP).flat(), ...looseIn.filter((c) => !moving.has(c))],
  };
}

/**
 * Where dragged cards end up in the hand: they leave any group they were in
 * and land together in the loose slot nearest to `x`.
 */
export function dropPlan(cards: Card[], x: number, groupsIn: Card[][], looseIn: Card[]) {
  const { groups, rest } = without(cards, groupsIn, looseIn);
  const slot = Math.min(looseSlotAt(x, groups, [...rest, cards[0]!]), rest.length);
  return { groups, loose: [...rest.slice(0, slot), ...cards, ...rest.slice(slot)] };
}

/** Dragged cards dropped onto one of your groups join it. */
export function joinPlan(cards: Card[], target: Card[], groupsIn: Card[][], looseIn: Card[]) {
  const moving = new Set(cards);
  const trimmed = groupsIn.map((g) =>
    g === target ? [...g.filter((c) => !moving.has(c)), ...cards] : g.filter((c) => !moving.has(c)),
  );
  return {
    groups: trimmed.filter((g) => g.length >= MIN_GROUP).map((g) => (isMeld(g) ? orderMeld(g) : g)),
    loose: [...trimmed.filter((g) => g.length < MIN_GROUP).flat(), ...looseIn.filter((c) => !moving.has(c))],
  };
}
