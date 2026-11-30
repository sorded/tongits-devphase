import { rankOf } from '../cards.js';
import { type GameModule, IllegalMoveError } from '../core.js';
import { shuffle } from '../rng.js';
import {
  BLACKJACK_SEATS,
  type BjHand,
  type BjHandView,
  type BlackjackEvent,
  type BlackjackMove,
  type BlackjackMoveType,
  type BlackjackOptions,
  type BlackjackResult,
  type BlackjackState,
  type BlackjackView,
  DEFAULT_BLACKJACK_OPTIONS,
  type HandOutcome,
  MAX_HANDS,
  type SeatResult,
  type ShoeCard,
  faceOf,
} from './types.js';

// ─────────────────────────────── card values ───────────────────────────────

/** Ace counts 11 here (handValue drops it to 1 when needed); face cards are 10. */
export const cardValue = (id: ShoeCard): number => {
  const r = rankOf(faceOf(id));
  return r === 1 ? 11 : Math.min(r, 10);
};

/** Best total for a hand, and whether an ace is still counting as 11 (a soft hand). */
export function handValue(cards: readonly ShoeCard[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    const v = cardValue(c);
    if (v === 11) aces++;
    total += v;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}

/** A two-card 21 that didn't come from a split. */
export const isBlackjack = (cards: readonly ShoeCard[], fromSplit = false): boolean =>
  !fromSplit && cards.length === 2 && handValue(cards).total === 21;

const isAce = (id: ShoeCard) => rankOf(faceOf(id)) === 1;
const tenValue = (id: ShoeCard) => cardValue(id) === 10;

const newHand = (cards: ShoeCard[] = []): BjHand => ({
  cards,
  stake: 1,
  done: false,
  fromSplit: false,
  splitAces: false,
  surrendered: false,
});

// ─────────────────────────────── the shoe ───────────────────────────────

function freshShoe(options: BlackjackOptions, rng: number) {
  const ids = Array.from({ length: options.decks * 52 }, (_, i) => i);
  return shuffle(ids, rng);
}

/** Every card currently on the table this hand. */
function cardsInPlay(s: BlackjackState): Set<ShoeCard> {
  const out = new Set<ShoeCard>(s.dealer);
  for (const p of s.players) for (const h of p?.hands ?? []) h.cards.forEach((c) => out.add(c));
  return out;
}

/** Take the next card. If the shoe ever runs dry, rebuild it from everything not on the table. */
function draw(s: BlackjackState, events: BlackjackEvent[]): ShoeCard {
  if (s.shoe.length === 0) {
    const onTable = cardsInPlay(s);
    const rest = Array.from({ length: s.shoeSize }, (_, i) => i).filter((c) => !onTable.has(c));
    const r = shuffle(rest, s.rng);
    s.shoe = r.result;
    s.rng = r.state;
    events.push({ type: 'shuffle' });
  }
  return s.shoe.pop()!;
}

// ─────────────────────────────── dealing ───────────────────────────────

/**
 * Deal a new hand to `active` seats. The shoe carries over from `prev` until
 * the cut card is reached, then all decks are reshuffled.
 */
export function dealBlackjack(args: {
  seed: number;
  active: readonly number[];
  prev?: BlackjackState | null;
  options?: Partial<BlackjackOptions>;
}): { state: BlackjackState; events: BlackjackEvent[] } {
  const prev = args.prev ?? null;
  const options = { ...DEFAULT_BLACKJACK_OPTIONS, ...prev?.options, ...args.options };
  const shoeSize = options.decks * 52;
  const events: BlackjackEvent[] = [];

  let shoe: ShoeCard[];
  let rng: number;
  const spent = prev ? (prev.shoeSize - prev.shoe.length) / prev.shoeSize : 1;
  if (!prev || prev.shoeSize !== shoeSize || spent >= options.penetration) {
    const r = freshShoe(options, args.seed);
    shoe = r.result;
    rng = r.state;
    events.push({ type: 'shuffle' });
  } else {
    shoe = [...prev.shoe];
    rng = prev.rng;
  }

  const seats = [...new Set(args.active)].filter((x) => x >= 0 && x < BLACKJACK_SEATS).sort((a, b) => a - b);
  const s: BlackjackState = {
    game: 'blackjack',
    options,
    shoe,
    shoeSize,
    players: Array.from({ length: BLACKJACK_SEATS }, (_, seat) =>
      seats.includes(seat) ? { hands: [newHand()], insurance: null } : null,
    ),
    dealer: [],
    holeRevealed: false,
    phase: 'play',
    turn: null,
    insurancePending: [],
    result: null,
    handNumber: (prev?.handNumber ?? 0) + 1,
    rng,
  };

  // Two rounds: one card to each player, then one to the dealer.
  for (let round = 0; round < 2; round++) {
    for (const seat of seats) s.players[seat]!.hands[0]!.cards.push(draw(s, events));
    s.dealer.push(draw(s, events));
  }
  events.push({ type: 'deal', seats });
  if (seats.length === 0) {
    settle(s, events);
    return { state: s, events };
  }

  for (const seat of seats) {
    const h = s.players[seat]!.hands[0]!;
    if (isBlackjack(h.cards)) h.done = true;
  }

  if (isAce(s.dealer[0]!)) {
    // Offer insurance to everyone before the dealer peeks.
    s.phase = 'insurance';
    s.insurancePending = [...seats];
    events.push({ type: 'turn', seat: seats[0]!, hand: 0 });
  } else {
    peek(s, events);
  }
  return { state: s, events };
}

/** The dealer checks for blackjack under an ace or a ten. With one, the hand ends at once. */
function peek(s: BlackjackState, events: BlackjackEvent[]) {
  const up = s.dealer[0]!;
  if ((isAce(up) || tenValue(up)) && isBlackjack(s.dealer)) {
    s.holeRevealed = true;
    events.push({ type: 'reveal', card: s.dealer[1]! });
    settle(s, events);
    return;
  }
  s.phase = 'play';
  s.turn = { seat: -1, hand: 0 };
  advance(s, events);
}

/** Order hands are played in: seat by seat, then hand by hand within a seat. */
function handOrder(s: BlackjackState): { seat: number; hand: number }[] {
  const out: { seat: number; hand: number }[] = [];
  s.players.forEach((p, seat) => p?.hands.forEach((_, hand) => out.push({ seat, hand })));
  return out;
}

/**
 * Move on to the next hand still to play. A hand left with one card by a
 * split gets its second card as it comes up. When nobody has anything left
 * to play, the dealer plays and the hand is settled.
 */
function advance(s: BlackjackState, events: BlackjackEvent[]) {
  for (;;) {
    const next = handOrder(s).find(({ seat, hand }) => !s.players[seat]!.hands[hand]!.done);
    if (!next) break;
    const h = s.players[next.seat]!.hands[next.hand]!;
    if (h.cards.length === 1) {
      const card = draw(s, events);
      h.cards.push(card);
      events.push({ type: 'card', seat: next.seat, hand: next.hand, card });
      if (handValue(h.cards).total === 21) {
        h.done = true;
        continue;
      }
    }
    if (s.turn?.seat !== next.seat || s.turn.hand !== next.hand) {
      s.turn = next;
      events.push({ type: 'turn', seat: next.seat, hand: next.hand });
    }
    return;
  }
  s.turn = null;
  dealerPlays(s, events);
  settle(s, events);
}

/** Turn the hole card over and draw to 17 (standing on soft 17), unless no hand is left to beat. */
function dealerPlays(s: BlackjackState, events: BlackjackEvent[]) {
  s.holeRevealed = true;
  events.push({ type: 'reveal', card: s.dealer[1]! });
  const live = s.players.some((p) =>
    p?.hands.some((h) => !h.surrendered && handValue(h.cards).total <= 21 && !isBlackjack(h.cards, h.fromSplit)),
  );
  if (!live) return;
  while (handValue(s.dealer).total < 17) {
    const card = draw(s, events);
    s.dealer.push(card);
    events.push({ type: 'card', seat: null, hand: 0, card });
  }
}

function settle(s: BlackjackState, events: BlackjackEvent[]) {
  s.holeRevealed = true;
  s.turn = null;
  s.insurancePending = [];
  const dealer = handValue(s.dealer);
  const dealerBlackjack = isBlackjack(s.dealer);
  const dealerBust = dealer.total > 21;

  const seats = s.players.map((p): SeatResult | null => {
    if (!p) return null;
    const hands = p.hands.map((h): { outcome: HandOutcome; delta: number } => {
      const v = handValue(h.cards).total;
      if (h.surrendered) return { outcome: 'surrender', delta: -0.5 };
      if (isBlackjack(h.cards, h.fromSplit)) {
        return dealerBlackjack ? { outcome: 'push', delta: 0 } : { outcome: 'blackjack', delta: 1.5 };
      }
      if (dealerBlackjack) return { outcome: 'lose', delta: -h.stake };
      if (v > 21) return { outcome: 'bust', delta: -h.stake };
      if (dealerBust || v > dealer.total) return { outcome: 'win', delta: h.stake };
      if (v === dealer.total) return { outcome: 'push', delta: 0 };
      return { outcome: 'lose', delta: -h.stake };
    });
    const insuranceDelta = p.insurance ? (dealerBlackjack ? 1 : -0.5) : 0;
    return { hands, insuranceDelta, delta: hands.reduce((sum, h) => sum + h.delta, 0) + insuranceDelta };
  });

  const result: BlackjackResult = {
    seats,
    deltas: seats.map((r) => r?.delta ?? 0),
    dealerTotal: dealer.total,
    dealerBust,
    dealerBlackjack,
  };
  s.phase = 'over';
  s.result = result;
  events.push({ type: 'roundOver', result });
}

// ─────────────────────────────── moves ───────────────────────────────

/** Moves open to `seat` right now (empty when it isn't their move). */
export function legalMoves(s: BlackjackState, seat: number): BlackjackMoveType[] {
  if (s.phase === 'insurance') return s.insurancePending[0] === seat ? ['insurance'] : [];
  if (s.phase !== 'play' || s.turn?.seat !== seat) return [];
  const p = s.players[seat]!;
  const h = p.hands[s.turn.hand]!;
  const out: BlackjackMoveType[] = ['stand'];
  if (handValue(h.cards).total < 21 && !h.splitAces) out.unshift('hit');
  if (h.cards.length === 2 && h.stake === 1 && !h.splitAces) out.push('double');
  if (
    h.cards.length === 2 &&
    p.hands.length < MAX_HANDS &&
    cardValue(h.cards[0]!) === cardValue(h.cards[1]!) &&
    !h.splitAces
  ) {
    out.push('split');
  }
  if (h.cards.length === 2 && !h.fromSplit && p.hands.length === 1) out.push('surrender');
  return out;
}

export function validateBlackjack(s: BlackjackState, seat: number, m: BlackjackMove): string | null {
  if (s.phase === 'over') return 'The hand is over.';
  if (!Number.isInteger(seat) || seat < 0 || seat >= BLACKJACK_SEATS || !s.players[seat]) {
    return 'You are not in this hand.';
  }
  const known: BlackjackMoveType[] = ['hit', 'stand', 'double', 'split', 'surrender', 'insurance'];
  if (!m || !known.includes(m.type)) return 'Unknown move.';
  if (s.phase === 'insurance') {
    if (m.type !== 'insurance') return 'Answer the insurance offer first.';
    if (s.insurancePending[0] !== seat) return 'It is not your turn.';
    return null;
  }
  if (s.turn?.seat !== seat) return 'It is not your turn.';
  if (!legalMoves(s, seat).includes(m.type)) {
    switch (m.type) {
      case 'hit':
        return 'You cannot take another card on this hand.';
      case 'double':
        return 'You can only double on your first two cards.';
      case 'split':
        return 'You can only split two cards of the same value (up to 4 hands).';
      case 'surrender':
        return 'You can only surrender your first two cards, before splitting.';
      default:
        return 'You cannot do that now.';
    }
  }
  return null;
}

export function applyBlackjack(
  prev: BlackjackState,
  seat: number,
  m: BlackjackMove,
): { state: BlackjackState; events: BlackjackEvent[] } {
  const err = validateBlackjack(prev, seat, m);
  if (err) throw new IllegalMoveError(err);
  const s = structuredClone(prev);
  const events: BlackjackEvent[] = [];

  if (m.type === 'insurance') {
    s.players[seat]!.insurance = m.take;
    s.insurancePending.shift();
    events.push({ type: 'action', seat, move: 'insurance', take: m.take });
    if (s.insurancePending.length > 0) events.push({ type: 'turn', seat: s.insurancePending[0]!, hand: 0 });
    else peek(s, events);
    return { state: s, events };
  }

  const p = s.players[seat]!;
  const hi = s.turn!.hand;
  const h = p.hands[hi]!;
  events.push({ type: 'action', seat, move: m.type });
  const take = (hand: BjHand, index: number) => {
    const card = draw(s, events);
    hand.cards.push(card);
    events.push({ type: 'card', seat, hand: index, card });
  };

  switch (m.type) {
    case 'hit':
      take(h, hi);
      if (handValue(h.cards).total >= 21) h.done = true;
      break;
    case 'stand':
      h.done = true;
      break;
    case 'double':
      h.stake = 2;
      take(h, hi);
      h.done = true;
      break;
    case 'surrender':
      h.surrendered = true;
      h.done = true;
      break;
    case 'split': {
      const aces = isAce(h.cards[0]!) && isAce(h.cards[1]!);
      const second: BjHand = { ...newHand([h.cards[1]!]), fromSplit: true, splitAces: aces };
      h.cards = [h.cards[0]!];
      h.fromSplit = true;
      h.splitAces = aces;
      p.hands.splice(hi + 1, 0, second);
      take(h, hi);
      if (aces) {
        // Split aces: one card each, then stand.
        take(second, hi + 1);
        h.done = true;
        second.done = true;
      } else if (handValue(h.cards).total === 21) {
        h.done = true;
      }
      break;
    }
  }

  if (h.done) advance(s, events);
  return { state: s, events };
}

// ─────────────────────────────── views ───────────────────────────────

const handView = (h: BjHand): BjHandView => {
  const v = handValue(h.cards);
  return {
    cards: [...h.cards],
    stake: h.stake,
    done: h.done,
    fromSplit: h.fromSplit,
    splitAces: h.splitAces,
    surrendered: h.surrendered,
    total: v.total,
    soft: v.soft,
    blackjack: isBlackjack(h.cards, h.fromSplit),
    bust: v.total > 21,
  };
};

/** Everything at a blackjack table is face up except the dealer's hole card. */
export function blackjackViewFor(s: BlackjackState, seat: number | null): BlackjackView {
  const visible = s.holeRevealed ? s.dealer : s.dealer.slice(0, 1);
  const dv = handValue(visible);
  return {
    game: 'blackjack',
    you: seat,
    phase: s.phase,
    players: s.players.map((p) => (p ? { hands: p.hands.map(handView), insurance: p.insurance } : null)),
    dealer: s.dealer.map((c, i) => (i === 1 && !s.holeRevealed ? null : c)),
    dealerTotal: dv.total,
    dealerSoft: dv.soft,
    turn: s.turn ? { ...s.turn } : null,
    insurancePending: [...s.insurancePending],
    shoeCount: s.shoe.length,
    shoeSize: s.shoeSize,
    moves: seat === null ? [] : legalMoves(s, seat),
    result: s.result ? structuredClone(s.result) : null,
    handNumber: s.handNumber,
    options: { ...s.options },
  };
}

export function blackjackActors(s: BlackjackState): number[] {
  if (s.phase === 'insurance') return s.insurancePending.slice(0, 1);
  if (s.phase === 'play' && s.turn) return [s.turn.seat];
  return [];
}

export const Blackjack: GameModule<BlackjackState, BlackjackMove, BlackjackView, BlackjackEvent, BlackjackOptions> = {
  id: 'blackjack',
  displayName: 'Blackjack',
  minPlayers: 1,
  maxPlayers: BLACKJACK_SEATS,
  setup: ({ seed, numPlayers, options }) =>
    dealBlackjack({ seed, active: Array.from({ length: numPlayers }, (_, i) => i), options }).state,
  validate: validateBlackjack,
  apply: applyBlackjack,
  actors: blackjackActors,
  isOver: (s) => s.phase === 'over',
  viewFor: blackjackViewFor,
  // Nothing at a blackjack table is private except the hole card, which events never carry until it's revealed.
  redactEvent: (e) => e,
};
