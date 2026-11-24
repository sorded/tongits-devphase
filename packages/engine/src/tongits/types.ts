import type { Card } from '../cards.js';
import type { MeldKind } from '../melds.js';

export interface TongitsOptions {
  /** Points a loser pays the winner (just-for-fun score, never money). */
  basePoints: number;
  /** Extra points each loser pays when the winner goes out with Tongits. */
  tongitsBonus: number;
  /** Extra points paid by a burned player (no melds exposed at round end). */
  burnedPenalty: number;
  /** Extra points paid by each challenger (or caller) who loses a Draw fight. */
  fightLossPenalty: number;
}

export const DEFAULT_TONGITS_OPTIONS: TongitsOptions = {
  basePoints: 1,
  tongitsBonus: 2,
  burnedPenalty: 1,
  fightLossPenalty: 1,
};

export interface ExposedMeld {
  id: number;
  owner: number;
  kind: MeldKind;
  cards: Card[];
}

export interface TongitsPlayer {
  hand: Card[];
  /** True once the player has exposed at least one meld of their own. */
  exposed: boolean;
  /** Someone laid off onto this player's melds since their last turn → can't call Draw this turn. */
  fightBlocked: boolean;
}

export type TongitsPhase = 'draw' | 'play' | 'fight' | 'over';

export interface FightState {
  caller: number;
  /** Seats that still need to respond, in turn order. */
  pending: number[];
  challengers: number[];
  folded: number[];
}

export type RoundEndReason = 'tongits' | 'stock' | 'fight';

export interface RoundResult {
  reason: RoundEndReason;
  winner: number;
  /** Score of every seat's hand at round end: loose cards only, held melds count 0. */
  handPoints: number[];
  /** Seats with no exposed melds. */
  burned: boolean[];
  /** Score change per seat (sums to zero). */
  deltas: number[];
  /** All hands revealed at the end. */
  hands: Card[][];
  /** For fights: who challenged. */
  challengers: number[];
}

export interface TongitsState {
  game: 'tongits';
  options: TongitsOptions;
  numPlayers: number;
  dealer: number;
  turn: number;
  phase: TongitsPhase;
  stock: Card[];
  discard: Card[];
  players: TongitsPlayer[];
  melds: ExposedMeld[];
  nextMeldId: number;
  fight: FightState | null;
  result: RoundResult | null;
  /** Seat who most recently discarded (used for stock-out tie-breaks). */
  lastDiscarder: number | null;
  turnNumber: number;
  rng: number;
}

export type TongitsMove =
  | { type: 'drawStock' }
  /** Take the top discard; it must immediately form a meld with `with` (cards from hand). */
  | { type: 'pickDiscard'; with: Card[] }
  | { type: 'meld'; cards: Card[] }
  | { type: 'sapaw'; meldId: number; cards: Card[] }
  | { type: 'discard'; card: Card }
  | { type: 'callDraw' }
  /** Go out: lay down every meld in hand and get rid of the last loose card (if any). */
  | { type: 'tongits' }
  | { type: 'challenge' }
  | { type: 'fold' };

export type TongitsEvent =
  | { type: 'deal'; dealer: number; handSizes: number[] }
  /** `card` is only present for the drawing seat after redaction. */
  | { type: 'drawStock'; seat: number; card?: Card }
  | { type: 'pickDiscard'; seat: number; card: Card; meldId: number; cards: Card[] }
  | { type: 'meld'; seat: number; meldId: number; cards: Card[] }
  | { type: 'sapaw'; seat: number; meldId: number; owner: number; cards: Card[] }
  | { type: 'discard'; seat: number; card: Card }
  | { type: 'callDraw'; seat: number }
  | { type: 'challenge'; seat: number }
  | { type: 'fold'; seat: number; auto: boolean }
  | { type: 'turn'; seat: number }
  | { type: 'roundOver'; result: RoundResult };

export interface TongitsPlayerView {
  seat: number;
  handCount: number;
  exposed: boolean;
  fightBlocked: boolean;
}

export interface TongitsView {
  game: 'tongits';
  you: number | null;
  hand: Card[] | null;
  dealer: number;
  turn: number;
  phase: TongitsPhase;
  stockCount: number;
  discard: Card[];
  melds: ExposedMeld[];
  players: TongitsPlayerView[];
  fight: FightState | null;
  result: RoundResult | null;
  turnNumber: number;
  options: TongitsOptions;
}
