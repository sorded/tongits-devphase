import type { BotLevel } from '../bots.js';
import { rankOf } from '../cards.js';
import { cardValue, handValue } from './rules.js';
import { type BlackjackMove, type BlackjackMoveType, type BlackjackView, faceOf } from './types.js';

type Plan = 'H' | 'S' | 'D' | 'Ds' | 'P' | 'R';

/**
 * Basic strategy for six decks, dealer stands on soft 17, double after split
 * and late surrender. `up` is the dealer's up card value (2..11, ace = 11).
 */
function basicStrategy(cards: number[], up: number, canSplit: boolean, canSurrender: boolean): Plan {
  const { total, soft } = handValue(cards);

  if (canSurrender) {
    const hard = !soft;
    if (hard && total === 16 && up >= 9 && !(cards.length === 2 && cardValue(cards[0]!) === 8)) return 'R';
    if (hard && total === 15 && up === 10) return 'R';
  }

  if (canSplit) {
    const v = cardValue(cards[0]!);
    const pair = rankOf(faceOf(cards[0]!)) === 1 ? 11 : v;
    switch (pair) {
      case 11:
      case 8:
        return 'P';
      case 9:
        if (up !== 7 && up < 10) return 'P';
        break;
      case 7:
      case 3:
      case 2:
        if (up <= 7) return 'P';
        break;
      case 6:
        if (up <= 6) return 'P';
        break;
      case 4:
        if (up === 5 || up === 6) return 'P';
        break;
      // 5s play as a hard 10; tens are never split.
    }
  }

  if (soft) {
    if (total >= 20) return 'S';
    if (total === 19) return up === 6 ? 'Ds' : 'S';
    if (total === 18) return up <= 6 ? 'Ds' : up <= 8 ? 'S' : 'H';
    if (total === 17) return up >= 3 && up <= 6 ? 'D' : 'H';
    if (total >= 15) return up >= 4 && up <= 6 ? 'D' : 'H';
    return up === 5 || up === 6 ? 'D' : 'H';
  }

  if (total >= 17) return 'S';
  if (total >= 13) return up <= 6 ? 'S' : 'H';
  if (total === 12) return up >= 4 && up <= 6 ? 'S' : 'H';
  if (total === 11) return up === 11 ? 'H' : 'D';
  if (total === 10) return up <= 9 ? 'D' : 'H';
  if (total === 9) return up >= 3 && up <= 6 ? 'D' : 'H';
  return 'H';
}

/** Picks one move for `view.you`. Bots never take insurance (it's a losing bet without counting). */
export function chooseBlackjackMove(view: BlackjackView, level: BotLevel, rand: () => number): BlackjackMove {
  const moves = view.moves;
  if (moves.includes('insurance')) return { type: 'insurance', take: false };
  if (moves.length === 0) return { type: 'stand' };

  if (level === 'easy' && rand() < 0.25) {
    const pick = moves[Math.floor(rand() * moves.length)]!;
    return { type: pick } as BlackjackMove;
  }

  const seat = view.you!;
  const hand = view.players[seat]!.hands[view.turn!.hand]!;
  const up = cardValue(view.dealer[0]!);
  const can = (m: BlackjackMoveType) => moves.includes(m);
  const plan = basicStrategy(hand.cards, up, can('split'), can('surrender'));
  switch (plan) {
    case 'P':
      return { type: 'split' };
    case 'R':
      return { type: 'surrender' };
    case 'D':
      return can('double') ? { type: 'double' } : { type: 'hit' };
    case 'Ds':
      return can('double') ? { type: 'double' } : { type: 'stand' };
    case 'H':
      return can('hit') ? { type: 'hit' } : { type: 'stand' };
    default:
      return { type: 'stand' };
  }
}

/** When a player's clock runs out (or they've left): decline insurance, otherwise stand. */
export function blackjackTimeoutMove(view: BlackjackView): BlackjackMove {
  return view.moves.includes('insurance') ? { type: 'insurance', take: false } : { type: 'stand' };
}
