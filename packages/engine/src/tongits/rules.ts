import type { Card } from '../cards.js';
import { fullDeck } from '../cards.js';
import { type GameModule, IllegalMoveError } from '../core.js';
import { bestPartition, canLayOff, classifyMeld, hasSpecialSet, orderMeld } from '../melds.js';
import { shuffle } from '../rng.js';
import {
  DEFAULT_TONGITS_OPTIONS,
  type ExposedMeld,
  type RoundEndReason,
  type RoundResult,
  type TongitsEvent,
  type TongitsMove,
  type TongitsOptions,
  type TongitsState,
  type TongitsView,
} from './types.js';

const NUM_PLAYERS = 3;

// ───────────────────────────────── setup ─────────────────────────────────

export function setupTongits(args: {
  seed: number;
  numPlayers?: number;
  options?: Partial<TongitsOptions>;
  dealer?: number;
}): TongitsState {
  const n = args.numPlayers ?? NUM_PLAYERS;
  if (n !== NUM_PLAYERS) throw new Error('Tongits is played with exactly 3 players');
  const dealer = args.dealer ?? 0;
  const { result: deck, state: rng } = shuffle(fullDeck(), args.seed);

  // Dealer gets 13, everyone else 12. Deal one at a time starting with the dealer.
  const hands: Card[][] = Array.from({ length: n }, () => []);
  let cursor = 0;
  for (let round = 0; round < 13; round++) {
    for (let k = 0; k < n; k++) {
      const seat = (dealer + k) % n;
      if (round === 12 && seat !== dealer) continue;
      hands[seat]!.push(deck[cursor++]!);
    }
  }

  return {
    game: 'tongits',
    options: { ...DEFAULT_TONGITS_OPTIONS, ...args.options },
    numPlayers: n,
    dealer,
    turn: dealer,
    // The dealer starts with 13 cards and skips the draw.
    phase: 'play',
    stock: deck.slice(cursor),
    discard: [],
    players: hands.map((hand) => ({ hand, exposed: false, fightBlocked: false })),
    melds: [],
    nextMeldId: 1,
    fight: null,
    result: null,
    lastDiscarder: null,
    turnNumber: 1,
    rng,
  };
}

// ─────────────────────────────── shared rules ───────────────────────────────

/**
 * What a hand is worth at round end: only loose cards count. Melds you are
 * still holding (not laid down) score zero.
 */
export const handScore = (hand: readonly Card[]): number => bestPartition(hand).deadwoodPoints;

/** Does this card fit any exposed meld on the table (anyone's)? Then it must be laid off, not discarded. */
export const fitsExposedMeld = (card: Card, melds: readonly ExposedMeld[]): boolean =>
  melds.some((m) => canLayOff(m.cards, [card]));

/**
 * Cards this hand may discard. If every card fits a meld (which in practice
 * means you could lay them all off and go out), all are allowed so a turn can
 * never get stuck.
 */
export function allowedDiscards(hand: readonly Card[], melds: readonly ExposedMeld[]): Card[] {
  const free = hand.filter((c) => !fitsExposedMeld(c, melds));
  return free.length > 0 ? free : [...hand];
}

/**
 * Not burned: you laid a meld down, or you're quietly holding a special set
 * (four of a kind, or a same-suit run of 5+). Nobody else is told about the
 * special set; it only shows when you get to answer a Draw call.
 */
export const safeFromBurn = (p: { exposed: boolean; hand: readonly Card[] }): boolean =>
  p.exposed || hasSpecialSet(p.hand);

/** You can go out (Tongits) when everything in hand is melds, plus at most one loose card. */
export const canGoOut = (hand: readonly Card[]): boolean =>
  hand.length > 0 && bestPartition(hand).deadwood.length <= 1;

// ─────────────────────────────── validation ───────────────────────────────

function allFromHand(hand: readonly Card[], cards: readonly Card[]): boolean {
  return new Set(cards).size === cards.length && cards.every((c) => hand.includes(c));
}

export function validateTongits(s: TongitsState, seat: number, m: TongitsMove): string | null {
  if (s.phase === 'over') return 'The round is over.';
  if (seat < 0 || seat >= s.numPlayers) return 'Invalid seat.';

  if (s.phase === 'fight') {
    if (m.type !== 'challenge' && m.type !== 'fold') return 'Respond to the Draw call: challenge or fold.';
    if (s.fight?.pending[0] !== seat) return 'It is not your turn to respond.';
    if (m.type === 'challenge' && !safeFromBurn(s.players[seat]!)) {
      return 'You need an exposed meld or a special set to challenge.';
    }
    return null;
  }

  if (seat !== s.turn) return 'It is not your turn.';
  const me = s.players[seat]!;

  if (s.phase === 'draw') {
    switch (m.type) {
      case 'drawStock':
        return s.stock.length > 0 ? null : 'The stock is empty.';
      case 'pickDiscard': {
        const top = s.discard.at(-1);
        if (top === undefined) return 'The discard pile is empty.';
        if (!allFromHand(me.hand, m.with)) return 'Those cards are not all in your hand.';
        if (!classifyMeld([top, ...m.with])) return 'The discard must form a meld with the cards you choose.';
        return null;
      }
      case 'callDraw':
        if (!me.exposed) return 'You need at least one exposed meld to call Draw.';
        if (me.fightBlocked) return 'Someone laid off on your meld. You cannot call Draw this turn.';
        return null;
      default:
        return 'Draw a card first (or call Draw).';
    }
  }

  // phase === 'play'
  switch (m.type) {
    case 'meld':
      if (!allFromHand(me.hand, m.cards)) return 'Those cards are not all in your hand.';
      return classifyMeld(m.cards) ? null : 'That is not a valid meld.';
    case 'sapaw': {
      const meld = s.melds.find((x) => x.id === m.meldId);
      if (!meld) return 'That meld does not exist.';
      if (!allFromHand(me.hand, m.cards)) return 'Those cards are not all in your hand.';
      return canLayOff(meld.cards, m.cards) ? null : 'Those cards do not fit that meld.';
    }
    case 'discard':
      if (!me.hand.includes(m.card)) return 'That card is not in your hand.';
      if (!allowedDiscards(me.hand, s.melds).includes(m.card)) {
        return 'That card fits a meld on the table. Lay it off (sapaw) instead.';
      }
      return null;
    case 'tongits':
      return canGoOut(me.hand) ? null : 'You can call Tongits once everything but one card is in melds.';
    default:
      return 'You already drew this turn. Meld, sapaw or discard.';
  }
}

// ──────────────────────────────── apply ────────────────────────────────

export function applyTongits(
  prev: TongitsState,
  seat: number,
  m: TongitsMove,
): { state: TongitsState; events: TongitsEvent[] } {
  const err = validateTongits(prev, seat, m);
  if (err) throw new IllegalMoveError(err);

  const s = structuredClone(prev);
  const events: TongitsEvent[] = [];
  const me = s.players[seat]!;
  const removeFromHand = (cards: readonly Card[]) => {
    me.hand = me.hand.filter((c) => !cards.includes(c));
  };
  /** Put every meld still in hand on the table. */
  const layAllMelds = () => {
    for (const group of bestPartition(me.hand).melds) {
      removeFromHand(group);
      const cards = orderMeld(group);
      const meldId = s.nextMeldId++;
      s.melds.push({ id: meldId, owner: seat, kind: classifyMeld(cards)!, cards });
      me.exposed = true;
      events.push({ type: 'meld', seat, meldId, cards });
    }
  };
  /**
   * Tongits: no unmatched cards left in hand. An empty hand, or a hand that is
   * nothing but melds, ends the round (the melds are laid down for you).
   */
  const wentOut = (): boolean => {
    if (me.hand.length > 0 && bestPartition(me.hand).deadwood.length > 0) return false;
    layAllMelds();
    endRound(s, 'tongits', seat, events);
    return true;
  };

  switch (m.type) {
    case 'drawStock': {
      const card = s.stock.pop()!;
      me.hand.push(card);
      s.phase = 'play';
      events.push({ type: 'drawStock', seat, card });
      break;
    }
    case 'pickDiscard': {
      const card = s.discard.pop()!;
      removeFromHand(m.with);
      const cards = orderMeld([card, ...m.with]);
      const meldId = s.nextMeldId++;
      s.melds.push({ id: meldId, owner: seat, kind: classifyMeld(cards)!, cards });
      me.exposed = true;
      s.phase = 'play';
      events.push({ type: 'pickDiscard', seat, card, meldId, cards });
      wentOut();
      break;
    }
    case 'meld': {
      removeFromHand(m.cards);
      const cards = orderMeld(m.cards);
      const meldId = s.nextMeldId++;
      s.melds.push({ id: meldId, owner: seat, kind: classifyMeld(cards)!, cards });
      me.exposed = true;
      events.push({ type: 'meld', seat, meldId, cards });
      wentOut();
      break;
    }
    case 'sapaw': {
      const meld = s.melds.find((x) => x.id === m.meldId)!;
      removeFromHand(m.cards);
      meld.cards = orderMeld([...meld.cards, ...m.cards]);
      if (meld.owner !== seat) s.players[meld.owner]!.fightBlocked = true;
      events.push({ type: 'sapaw', seat, meldId: meld.id, owner: meld.owner, cards: [...m.cards] });
      wentOut();
      break;
    }
    case 'discard': {
      removeFromHand([m.card]);
      s.discard.push(m.card);
      s.lastDiscarder = seat;
      me.fightBlocked = false;
      events.push({ type: 'discard', seat, card: m.card });
      if (wentOut()) break;
      if (s.stock.length === 0) endRound(s, 'stock', seat, events);
      else {
        s.turn = (seat + 1) % s.numPlayers;
        s.phase = 'draw';
        s.turnNumber++;
        events.push({ type: 'turn', seat: s.turn });
      }
      break;
    }
    case 'tongits': {
      const last = bestPartition(me.hand).deadwood[0];
      layAllMelds();
      if (last !== undefined) {
        removeFromHand([last]);
        // A last card that fits a meld on the table goes there; otherwise it's thrown.
        const target = s.melds.find((x) => canLayOff(x.cards, [last]));
        if (target) {
          target.cards = orderMeld([...target.cards, last]);
          if (target.owner !== seat) s.players[target.owner]!.fightBlocked = true;
          events.push({ type: 'sapaw', seat, meldId: target.id, owner: target.owner, cards: [last] });
        } else {
          s.discard.push(last);
          s.lastDiscarder = seat;
          events.push({ type: 'discard', seat, card: last });
        }
      }
      endRound(s, 'tongits', seat, events);
      break;
    }
    case 'callDraw': {
      s.phase = 'fight';
      s.fight = { caller: seat, pending: [], challengers: [], folded: [] };
      events.push({ type: 'callDraw', seat });
      for (let k = 1; k < s.numPlayers; k++) {
        const other = (seat + k) % s.numPlayers;
        if (safeFromBurn(s.players[other]!)) s.fight.pending.push(other);
        else {
          s.fight.folded.push(other);
          events.push({ type: 'fold', seat: other, auto: true });
        }
      }
      if (s.fight.pending.length === 0) endRound(s, 'fight', seat, events);
      break;
    }
    case 'challenge':
    case 'fold': {
      const f = s.fight!;
      f.pending.shift();
      if (m.type === 'challenge') {
        f.challengers.push(seat);
        events.push({ type: 'challenge', seat });
      } else {
        f.folded.push(seat);
        events.push({ type: 'fold', seat, auto: false });
      }
      if (f.pending.length === 0) endRound(s, 'fight', f.caller, events);
      break;
    }
  }

  return { state: s, events };
}

// ──────────────────────────────── scoring ────────────────────────────────

/** Lowest hand score wins; ties go to whoever comes first in `order`. */
function lowestIn(scores: number[], order: number[]): number {
  let best = order[0]!;
  for (const seat of order) {
    if (scores[seat]! < scores[best]!) best = seat;
  }
  return best;
}

function turnOrderFrom(start: number, n: number): number[] {
  return Array.from({ length: n }, (_, k) => (start + k) % n);
}

/** `pivot` = who went out (tongits), who discarded last (stock), or who called (fight). */
function endRound(s: TongitsState, reason: RoundEndReason, pivot: number, events: TongitsEvent[]) {
  const n = s.numPlayers;
  const burned = s.players.map((p) => !safeFromBurn(p));
  const scores = s.players.map((p) => handScore(p.hand));
  let winner: number;
  let challengers: number[] = [];

  if (reason === 'tongits') {
    winner = pivot;
  } else if (reason === 'stock') {
    const order = turnOrderFrom(pivot, n);
    const eligible = order.filter((seat) => !burned[seat]);
    winner = lowestIn(scores, eligible.length > 0 ? eligible : order);
  } else {
    challengers = [...s.fight!.challengers];
    // Ties go against the caller: fighters come first (in turn order after the
    // caller, so with a three-way tie the next player wins), the caller last.
    const fighters = turnOrderFrom(pivot, n).filter((seat) => seat !== pivot && challengers.includes(seat));
    winner = lowestIn(scores, [...fighters, pivot]);
  }

  const o = s.options;
  const deltas = new Array<number>(n).fill(0);
  for (let seat = 0; seat < n; seat++) {
    if (seat === winner) continue;
    let pay = o.basePoints;
    if (reason === 'tongits') pay += o.tongitsBonus;
    if (burned[seat]) pay += o.burnedPenalty;
    if (reason === 'fight' && (seat === pivot || challengers.includes(seat))) pay += o.fightLossPenalty;
    deltas[seat]! -= pay;
    deltas[winner]! += pay;
  }

  const result: RoundResult = {
    reason,
    winner,
    handPoints: scores,
    burned,
    deltas,
    hands: s.players.map((p) => [...p.hand]),
    challengers,
  };
  s.phase = 'over';
  s.result = result;
  events.push({ type: 'roundOver', result });
}

// ──────────────────────────────── views ────────────────────────────────

export function tongitsViewFor(s: TongitsState, seat: number | null): TongitsView {
  return {
    game: 'tongits',
    you: seat,
    hand: seat === null ? null : [...s.players[seat]!.hand],
    dealer: s.dealer,
    turn: s.turn,
    phase: s.phase,
    stockCount: s.stock.length,
    discard: [...s.discard],
    melds: structuredClone(s.melds),
    players: s.players.map((p, i) => ({
      seat: i,
      handCount: p.hand.length,
      exposed: p.exposed,
      fightBlocked: p.fightBlocked,
    })),
    fight: s.fight ? structuredClone(s.fight) : null,
    result: s.result ? structuredClone(s.result) : null,
    turnNumber: s.turnNumber,
    options: { ...s.options },
  };
}

export function redactTongitsEvent(e: TongitsEvent, seat: number | null): TongitsEvent {
  if (e.type === 'drawStock' && e.seat !== seat) return { type: 'drawStock', seat: e.seat };
  return e;
}

export function tongitsActors(s: TongitsState): number[] {
  if (s.phase === 'over') return [];
  if (s.phase === 'fight') return s.fight!.pending.slice(0, 1);
  return [s.turn];
}

export const Tongits: GameModule<TongitsState, TongitsMove, TongitsView, TongitsEvent, TongitsOptions> = {
  id: 'tongits',
  displayName: 'Tongits',
  minPlayers: 3,
  maxPlayers: 3,
  setup: setupTongits,
  validate: validateTongits,
  apply: applyTongits,
  actors: tongitsActors,
  isOver: (s) => s.phase === 'over',
  viewFor: tongitsViewFor,
  redactEvent: redactTongitsEvent,
};
