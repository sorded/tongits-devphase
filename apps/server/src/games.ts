import {
  Blackjack,
  type BlackjackEvent,
  type BlackjackMove,
  type BlackjackState,
  type BlackjackView,
  type BotLevel,
  type GameModule,
  Tongits,
  type TongitsEvent,
  type TongitsMove,
  type TongitsState,
  type TongitsView,
  blackjackTimeoutMove,
  chooseBlackjackMove,
  chooseTongitsMove,
  dealBlackjack,
  timeoutMove,
} from '@cardhub/engine';
import type { GameId } from '@cardhub/protocol';
import type { RoundRecord } from './accounts.js';

/** A Tongits turn (draw + melds + discard) in multiplayer. */
export const TURN_MS = 30_000;
/** Answering someone's Draw call in Tongits. */
export const FIGHT_MS = 20_000;
/** Playing one Blackjack hand (every hit on it shares the clock). */
export const BJ_HAND_MS = 30_000;
/** Answering the insurance offer. */
export const BJ_INSURANCE_MS = 15_000;

export interface RoundOutcome {
  /** Points per seat this round. */
  deltas: number[];
  /** Who deals next. */
  nextDealer: number;
  /** Stats to record per seat (null = nothing to record). */
  records: (Omit<RoundRecord, 'userId' | 'game' | 'delta'> | null)[];
}

/**
 * How the room drives one game: dealing rounds, bots, the clock, and reading
 * the result. The rules themselves live in the engine's GameModule.
 */
export interface GameDef<S = unknown, M = unknown, V = unknown, E = unknown> {
  id: GameId;
  module: GameModule<S, M, V, E, unknown>;
  /** Only seats that are here get dealt in (otherwise every seat plays every round). */
  dealOnlyPresent: boolean;
  newRound(args: { seed: number; active: number[]; dealer: number; prev: S | null }): { state: S; events: E[] };
  botMove(view: V, level: BotLevel, rand: () => number): M;
  timeoutMove(view: V): M;
  /** The round's result once it's over, otherwise null. */
  outcome(state: S): RoundOutcome | null;
  /** The running clock: a key that changes when a new clock should start, its length, and the bot pace. */
  clock(state: S, seat: number): { key: string; ms: number; pace: 'move' | 'fight' };
}

const tongits: GameDef<TongitsState, TongitsMove, TongitsView, TongitsEvent> = {
  id: 'tongits',
  module: Tongits as GameModule<TongitsState, TongitsMove, TongitsView, TongitsEvent, unknown>,
  dealOnlyPresent: false,
  newRound({ seed, dealer }) {
    const state = Tongits.setup({ seed, numPlayers: 3, dealer });
    return { state, events: [{ type: 'deal', dealer, handSizes: state.players.map((p) => p.hand.length) }] };
  },
  botMove: chooseTongitsMove,
  timeoutMove,
  outcome(state) {
    const r = state.result;
    if (state.phase !== 'over' || !r) return null;
    return {
      deltas: r.deltas,
      // The winner deals the next round.
      nextDealer: r.winner,
      records: r.deltas.map((_, seat) => {
        const won = r.winner === seat;
        return { won, tongits: won && r.reason === 'tongits', fightWon: won && r.reason === 'fight', burned: r.burned[seat]! };
      }),
    };
  },
  clock(state, seat) {
    const fighting = state.phase === 'fight';
    return fighting
      ? { key: `fight:${seat}`, ms: FIGHT_MS, pace: 'fight' }
      : { key: `turn:${state.turnNumber}`, ms: TURN_MS, pace: 'move' };
  },
};

const blackjack: GameDef<BlackjackState, BlackjackMove, BlackjackView, BlackjackEvent> = {
  id: 'blackjack',
  module: Blackjack as GameModule<BlackjackState, BlackjackMove, BlackjackView, BlackjackEvent, unknown>,
  dealOnlyPresent: true,
  newRound: ({ seed, active, prev }) => dealBlackjack({ seed, active, prev }),
  botMove: chooseBlackjackMove,
  timeoutMove: blackjackTimeoutMove,
  outcome(state) {
    const r = state.result;
    if (state.phase !== 'over' || !r) return null;
    // The house always deals; no stats are kept for Blackjack yet.
    return { deltas: r.deltas, nextDealer: 0, records: r.deltas.map(() => null) };
  },
  clock(state, seat) {
    return state.phase === 'insurance'
      ? { key: `bj:${state.handNumber}:ins:${seat}`, ms: BJ_INSURANCE_MS, pace: 'move' }
      : { key: `bj:${state.handNumber}:${seat}:${state.turn?.hand ?? 0}`, ms: BJ_HAND_MS, pace: 'move' };
  },
};

export const GAME_DEFS: Record<GameId, GameDef> = {
  tongits: tongits as unknown as GameDef,
  blackjack: blackjack as unknown as GameDef,
};
