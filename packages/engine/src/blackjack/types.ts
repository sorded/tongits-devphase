import type { Card } from '../cards.js';

/**
 * A physical card in the shoe. Six decks hold six of every card, so each one
 * gets its own id (0 .. 52*decks-1); `faceOf(id)` is the ordinary 0..51 card.
 * Unique ids keep the client's sprites apart.
 */
export type ShoeCard = number;
export const faceOf = (id: ShoeCard): Card => id % 52;

export interface BlackjackOptions {
  decks: number;
  /** Reshuffle before a hand once this share of the shoe has been dealt (the cut card). */
  penetration: number;
}

export const DEFAULT_BLACKJACK_OPTIONS: BlackjackOptions = { decks: 6, penetration: 0.75 };

/** Spots at the table. */
export const BLACKJACK_SEATS = 5;
/** Splitting can make at most this many hands for one player. */
export const MAX_HANDS = 4;

export interface BjHand {
  cards: ShoeCard[];
  /** Points riding on the hand: 1, or 2 once doubled. */
  stake: 1 | 2;
  done: boolean;
  /** Came from a split: 21 here isn't a blackjack, and there's no surrender. */
  fromSplit: boolean;
  /** Split aces take one card each and stand. */
  splitAces: boolean;
  surrendered: boolean;
}

export interface BjPlayer {
  hands: BjHand[];
  /** Insurance: null = not offered (yet), true = taken, false = declined. */
  insurance: boolean | null;
}

/** insurance → (peek) → play → (dealer draws) → over */
export type BlackjackPhase = 'insurance' | 'play' | 'over';

export type HandOutcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust' | 'surrender';

export interface SeatResult {
  hands: { outcome: HandOutcome; delta: number }[];
  insuranceDelta: number;
  /** Total for the seat this hand, insurance included. */
  delta: number;
}

export interface BlackjackResult {
  /** One entry per seat; null for seats that weren't dealt in. */
  seats: (SeatResult | null)[];
  /** Points won or lost per seat (0 for seats that sat out). */
  deltas: number[];
  dealerTotal: number;
  dealerBust: boolean;
  dealerBlackjack: boolean;
}

export interface BlackjackState {
  game: 'blackjack';
  options: BlackjackOptions;
  /** Undealt cards; the next card is the last element. */
  shoe: ShoeCard[];
  /** Cards in a full shoe. */
  shoeSize: number;
  /** One entry per seat; null for seats not in this hand. */
  players: (BjPlayer | null)[];
  dealer: ShoeCard[];
  holeRevealed: boolean;
  phase: BlackjackPhase;
  turn: { seat: number; hand: number } | null;
  /** Seats still to answer the insurance offer, in order. */
  insurancePending: number[];
  result: BlackjackResult | null;
  handNumber: number;
  rng: number;
}

export type BlackjackMove =
  | { type: 'hit' }
  | { type: 'stand' }
  | { type: 'double' }
  | { type: 'split' }
  | { type: 'surrender' }
  | { type: 'insurance'; take: boolean };

export type BlackjackMoveType = BlackjackMove['type'];

export type BlackjackEvent =
  | { type: 'shuffle' }
  /** A new hand was dealt to these seats (cards are in the view). */
  | { type: 'deal'; seats: number[] }
  /** One more card, to a player's hand or to the dealer (`seat: null`). */
  | { type: 'card'; seat: number | null; hand: number; card: ShoeCard }
  | { type: 'action'; seat: number; move: BlackjackMoveType; take?: boolean }
  | { type: 'reveal'; card: ShoeCard }
  | { type: 'turn'; seat: number; hand: number }
  | { type: 'roundOver'; result: BlackjackResult };

export interface BjHandView {
  cards: ShoeCard[];
  stake: 1 | 2;
  done: boolean;
  fromSplit: boolean;
  splitAces: boolean;
  surrendered: boolean;
  total: number;
  soft: boolean;
  blackjack: boolean;
  bust: boolean;
}

export interface BlackjackView {
  game: 'blackjack';
  you: number | null;
  phase: BlackjackPhase;
  players: ({ hands: BjHandView[]; insurance: boolean | null } | null)[];
  /** The dealer's cards; the hole card is null until it's turned over. */
  dealer: (ShoeCard | null)[];
  /** Total of the dealer's visible cards. */
  dealerTotal: number;
  dealerSoft: boolean;
  turn: { seat: number; hand: number } | null;
  insurancePending: number[];
  shoeCount: number;
  shoeSize: number;
  /** What you may do right now (empty when it isn't your move). */
  moves: BlackjackMoveType[];
  result: BlackjackResult | null;
  handNumber: number;
  options: BlackjackOptions;
}
