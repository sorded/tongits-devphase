import { type Card, cardPoints, rankOf, suitOf } from '../cards.js';
import { bestPartition, canLayOff, findAllMelds } from '../melds.js';
import { allowedDiscards, handScore, safeFromBurn } from './rules.js';
import type { ExposedMeld, TongitsMove, TongitsView } from './types.js';

export type BotLevel = 'easy' | 'normal' | 'sharp';

/**
 * Picks ONE move for the seat in `view.you`. Call repeatedly until it's no
 * longer the bot's turn. Uses only the player's own view, never the full
 * state, so bots play by the same information rules as humans.
 */
export function chooseTongitsMove(view: TongitsView, level: BotLevel, rand: () => number): TongitsMove {
  const seat = view.you;
  const hand = view.hand;
  if (seat === null || hand === null) throw new Error('Bot needs a seated view');
  const me = view.players[seat]!;

  // ── Responding to someone's Draw call ──
  if (view.phase === 'fight') {
    if (!safeFromBurn({ exposed: me.exposed, hand })) return { type: 'fold' };
    const pts = handScore(hand);
    const caller = view.players[view.fight!.caller]!;
    const challenge =
      level === 'easy'
        ? rand() < 0.5
        : level === 'normal'
          ? pts <= 12
          : // Few cards in the caller's hand → probably low points. Be careful.
            pts <= Math.max(5, caller.handCount * 2.2);
    return challenge ? { type: 'challenge' } : { type: 'fold' };
  }

  // ── Start of turn ──
  if (view.phase === 'draw') {
    const pts = handScore(hand);
    if (me.exposed && !me.fightBlocked) {
      const oppMin = Math.min(...view.players.filter((p) => p.seat !== seat).map((p) => p.handCount));
      const callIt =
        level === 'easy' ? pts <= 4 : level === 'normal' ? pts <= 8 : pts <= 10 && pts < oppMin * 3;
      if (callIt) return { type: 'callDraw' };
    }

    const top = view.discard.at(-1);
    if (top !== undefined && !(level === 'easy' && rand() < 0.4)) {
      const pick = bestDiscardPickup(hand, top);
      if (pick) return { type: 'pickDiscard', with: pick };
    }
    return { type: 'drawStock' };
  }

  // ── Play phase: expose melds, then sapaw, then discard ──
  const partition = bestPartition(hand);
  const willExpose = !(level === 'easy' && rand() < 0.25);
  if (partition.melds.length > 0 && willExpose) {
    return { type: 'meld', cards: partition.melds[0]! };
  }

  // Lay off loose cards, preferring opponents' melds (blocks their Draw call).
  const loose = partition.melds.length > 0 ? partition.deadwood : hand;
  const targets = [...view.melds].sort((a, b) => Number(a.owner === seat) - Number(b.owner === seat));
  for (const card of [...loose].sort((a, b) => cardPoints(b) - cardPoints(a))) {
    for (const meld of targets) {
      if (canLayOff(meld.cards, [card])) return { type: 'sapaw', meldId: meld.id, cards: [card] };
    }
  }

  return { type: 'discard', card: pickDiscard(hand, loose, view.melds, level, rand) };
}

/** If taking `top` improves our hand, return the hand cards to meld it with. */
function bestDiscardPickup(hand: Card[], top: Card): Card[] | null {
  const before = bestPartition(hand).deadwoodPoints;
  let best: { with: Card[]; after: number } | null = null;
  for (const meld of findAllMelds([...hand, top])) {
    if (!meld.includes(top)) continue;
    const used = meld.filter((c) => c !== top);
    const rest = hand.filter((c) => !used.includes(c));
    const after = bestPartition(rest).deadwoodPoints;
    if (!best || after < best.after) best = { with: used, after };
  }
  // Must still have a card to discard afterwards, or it must be a clean Tongits.
  return best && best.after < before ? best.with : null;
}

/** Discard the card least likely to become part of a meld, weighted by its points. */
function pickDiscard(hand: Card[], loose: Card[], melds: ExposedMeld[], level: BotLevel, rand: () => number): Card {
  const allowed = allowedDiscards(hand, melds);
  const looseOk = loose.filter((c) => allowed.includes(c));
  const pool = looseOk.length > 0 ? looseOk : allowed;
  if (level === 'easy') return pool[Math.floor(rand() * pool.length)]!;

  const score = (c: Card) => {
    let keep = 0;
    for (const o of hand) {
      if (o === c) continue;
      if (rankOf(o) === rankOf(c)) keep += 6; // pair → possible set
      if (suitOf(o) === suitOf(c)) {
        const gap = Math.abs(rankOf(o) - rankOf(c));
        if (gap === 1) keep += 5;
        else if (gap === 2) keep += 2;
      }
    }
    return cardPoints(c) * (level === 'sharp' ? 1.3 : 1) - keep;
  };
  return [...pool].sort((a, b) => score(b) - score(a))[0]!;
}

/** Highest points first; ties broken by rank (K > Q > J > 10), then suit, so the choice is predictable. */
const byValueDesc = (a: Card, b: Card) =>
  cardPoints(b) - cardPoints(a) || rankOf(b) - rankOf(a) || suitOf(b) - suitOf(a);

/**
 * What the house does when a player's turn clock runs out: draw from the
 * stock, then throw the most expensive loose card. Cards that are part of a
 * meld in hand are protected, and so are cards that must be laid off.
 */
export function timeoutMove(view: TongitsView): TongitsMove {
  if (view.phase === 'fight') return { type: 'fold' };
  if (view.phase === 'draw') return { type: 'drawStock' };
  const hand = view.hand ?? [];
  const allowed = allowedDiscards(hand, view.melds);
  const loose = bestPartition(hand).deadwood.filter((c) => allowed.includes(c));
  const pool = loose.length > 0 ? loose : allowed;
  return { type: 'discard', card: [...pool].sort(byValueDesc)[0]! };
}
