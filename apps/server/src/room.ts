import { type BotLevel, createRng, randomSeed } from '@cardhub/engine';
import {
  type Emote,
  GAMES,
  type GameId,
  type GameInfo,
  type GameMove,
  type RoomInfo,
  type SeatInfo,
  type ServerMsg,
} from '@cardhub/protocol';
import type { RoundRecord } from './accounts.js';
import { GAME_DEFS, type GameDef } from './games.js';

export { FIGHT_MS, TURN_MS } from './games.js';
/** Tongits' table size, kept for older callers. */
export const SEATS = GAMES.tongits.seats;

const BOT_NAMES = [
  'The Baron', 'Duchess', 'Old Vic', 'Lady Luck', 'Mister Spade', 'Countess', 'Big Tito', 'Aling Nena',
  'The Professor', 'Madame Rouge', 'Kuya Ben', 'Captain Club',
];

type Slot =
  | { kind: 'empty' }
  | { kind: 'human'; userId: number; name: string; away: boolean }
  | { kind: 'bot'; name: string; level: BotLevel };

export interface RoomDeps {
  send(userId: number, msg: ServerMsg): void;
  isConnected(userId: number): boolean;
  recordRound(r: RoundRecord): void;
  now(): number;
  /** Bot "thinking" time; tests pass 0. */
  botDelay(kind: 'move' | 'fight'): number;
}

export class RoomError extends Error {}

export class Room {
  readonly rules: GameInfo;
  private readonly def: GameDef;
  hostId: number;
  slots: Slot[];
  spectators = new Set<number>();
  status: RoomInfo['status'] = 'lobby';
  state: unknown = null;
  scores: number[];
  round = 0;
  dealer = 0;
  ready: boolean[];
  deadline: number | null = null;
  clockMs: number | null = null;
  /** Identifies whose clock is running so several steps inside one turn keep the same deadline. */
  private clockKey: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private rand = createRng(randomSeed());
  /** Epoch ms when the last human left; used by the hub to garbage-collect rooms. */
  emptySince: number | null = null;

  constructor(
    readonly code: string,
    host: { id: number; name: string },
    private readonly deps: RoomDeps,
    readonly game: GameId = 'tongits',
  ) {
    this.rules = GAMES[game];
    this.def = GAME_DEFS[game];
    const n = this.rules.seats;
    this.slots = Array.from({ length: n }, () => ({ kind: 'empty' }));
    this.scores = new Array(n).fill(0);
    this.ready = new Array(n).fill(false);
    this.hostId = host.id;
    this.slots[0] = { kind: 'human', userId: host.id, name: host.name, away: false };
  }

  // ───────────────────────────── membership ─────────────────────────────

  seatOf(userId: number): number | null {
    const i = this.slots.findIndex((s) => s.kind === 'human' && s.userId === userId);
    return i < 0 ? null : i;
  }

  humans(): number[] {
    return this.slots.flatMap((s) => (s.kind === 'human' ? [s.userId] : []));
  }

  /**
   * Sit down if there's an empty seat (in the lobby, or any time at games that
   * deal newcomers in from the next round), otherwise watch. Rejoining reclaims your seat.
   */
  join(user: { id: number; name: string }) {
    const seat = this.seatOf(user.id);
    if (seat !== null) {
      const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
      slot.name = user.name;
      slot.away = false;
    } else {
      const empty = this.slots.findIndex((s) => s.kind === 'empty');
      if (empty >= 0 && (this.status === 'lobby' || this.rules.joinBetweenRounds)) {
        this.spectators.delete(user.id);
        this.slots[empty] = { kind: 'human', userId: user.id, name: user.name, away: false };
        // A fresh player starts from zero, not from whoever sat there before.
        this.scores[empty] = 0;
        this.ready[empty] = false;
      } else {
        this.spectators.add(user.id);
      }
    }
    this.emptySince = null;
    this.update([]);
  }

  /** Leaving mid-game hands your seat to a bot (or just empties it, where the game allows). */
  leave(userId: number) {
    this.spectators.delete(userId);
    const seat = this.seatOf(userId);
    if (seat !== null) {
      const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
      this.slots[seat] =
        this.status === 'lobby' || !this.rules.leaverBecomesBot
          ? { kind: 'empty' }
          : { kind: 'bot', name: `${slot.name} (bot)`, level: 'normal' };
      this.ready[seat] = true;
    }
    if (this.hostId === userId) {
      const next = this.humans()[0];
      if (next !== undefined) this.hostId = next;
    }
    this.deps.send(userId, { t: 'leftRoom' });
    if (this.humans().length === 0) this.emptySince = this.deps.now();
    this.update([]);
    this.maybeAdvanceRound();
  }

  /** A connection dropped. In multiplayer, a disconnected player is auto-played until they're back. */
  onDisconnect(userId: number) {
    const seat = this.seatOf(userId);
    if (seat === null) return;
    const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
    if (this.status !== 'lobby' && this.humans().length > 1) slot.away = true;
    if (!this.humans().some((id) => this.deps.isConnected(id))) this.emptySince = this.deps.now();
    this.update([]);
    this.maybeAdvanceRound();
  }

  /** Any sign of life from an away player brings them back. */
  touch(userId: number) {
    const seat = this.seatOf(userId);
    if (seat === null) return;
    const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
    if (slot.away) {
      slot.away = false;
      this.update([]);
    }
  }

  // ───────────────────────────── lobby ─────────────────────────────

  private assertHost(userId: number) {
    if (userId !== this.hostId) throw new RoomError('Only the host can do that.');
  }

  /** Seats can be changed in the lobby, or between rounds at games that deal newcomers in. */
  private assertSeatsOpen() {
    if (this.status !== 'lobby' && !this.rules.joinBetweenRounds) throw new RoomError('The game has already started.');
  }

  addBot(userId: number, seat: number, level: BotLevel) {
    this.assertHost(userId);
    this.assertSeatsOpen();
    if (this.slots[seat]?.kind !== 'empty') throw new RoomError('That seat is taken.');
    const used = new Set(this.slots.map((s) => (s.kind === 'bot' ? s.name : '')));
    const free = BOT_NAMES.filter((n) => !used.has(n));
    const name = free[Math.floor(this.rand() * free.length)] ?? 'Bot';
    this.slots[seat] = { kind: 'bot', name, level };
    this.scores[seat] = 0;
    this.ready[seat] = true;
    this.update([]);
  }

  clearSeat(userId: number, seat: number) {
    this.assertHost(userId);
    this.assertSeatsOpen();
    const slot = this.slots[seat];
    if (!slot || slot.kind === 'empty') return;
    if (slot.kind === 'human') {
      if (slot.userId === userId) throw new RoomError('You cannot remove yourself. Leave the room instead.');
      this.spectators.add(slot.userId);
    }
    this.slots[seat] = { kind: 'empty' };
    this.ready[seat] = true;
    this.update([]);
    this.maybeAdvanceRound();
  }

  start(userId: number) {
    this.assertHost(userId);
    if (this.status !== 'lobby') throw new RoomError('The game has already started.');
    const filled = this.slots.filter((s) => s.kind !== 'empty').length;
    if (filled < this.rules.minToStart) {
      throw new RoomError(
        this.rules.minToStart >= this.rules.seats
          ? 'Fill every seat first (invite a friend or add a bot).'
          : `You need at least ${this.rules.minToStart} players to start.`,
      );
    }
    this.dealer = Math.floor(this.rand() * this.rules.seats);
    this.startRound();
  }

  /** Seats dealt into the next round. */
  private activeSeats(): number[] {
    return this.slots.flatMap((s, seat) => {
      if (s.kind === 'empty') return [];
      if (!this.def.dealOnlyPresent || s.kind === 'bot') return [seat];
      return !s.away && this.deps.isConnected(s.userId) ? [seat] : [];
    });
  }

  private startRound() {
    const active = this.activeSeats();
    if (this.def.dealOnlyPresent && active.length === 0) return;
    this.round++;
    const { state, events } = this.def.newRound({ seed: randomSeed(), active, dealer: this.dealer, prev: this.state });
    this.state = state;
    this.status = 'playing';
    this.ready = new Array(this.rules.seats).fill(false);
    // Some deals settle at once (a dealer blackjack, say).
    if (this.def.module.isOver(state)) this.finishRound();
    this.update(events);
  }

  // ───────────────────────────── play ─────────────────────────────

  move(userId: number, move: GameMove) {
    const seat = this.seatOf(userId);
    if (seat === null) throw new RoomError('You are not seated in this game.');
    if (this.status !== 'playing' || !this.state) throw new RoomError('No round is in progress.');
    const err = this.def.module.validate(this.state, seat, move);
    if (err) throw new RoomError(err);
    this.touch(userId);
    this.applyMove(seat, move);
  }

  setReady(userId: number) {
    const seat = this.seatOf(userId);
    if (seat === null || this.status !== 'roundOver') return;
    this.ready[seat] = true;
    this.update([]);
    this.maybeAdvanceRound();
  }

  emote(userId: number, emote: Emote) {
    const seat = this.seatOf(userId);
    if (seat === null) return;
    this.broadcast({ t: 'emote', seat, emote });
  }

  private applyMove(seat: number, move: unknown) {
    const { state, events } = this.def.module.apply(this.state, seat, move);
    this.state = state;
    if (this.def.module.isOver(state)) this.finishRound();
    this.update(events);
    this.maybeAdvanceRound();
  }

  private finishRound() {
    const out = this.def.outcome(this.state);
    if (!out) return;
    this.status = 'roundOver';
    out.deltas.forEach((d, seat) => (this.scores[seat]! += d));
    this.dealer = out.nextDealer;
    this.ready = this.slots.map((s) => this.autoReady(s));
    this.slots.forEach((slot, seat) => {
      const record = out.records[seat];
      if (slot.kind !== 'human' || !record) return;
      this.deps.recordRound({ userId: slot.userId, game: this.game, ...record, delta: out.deltas[seat]! });
    });
  }

  private autoReady(s: Slot): boolean {
    return s.kind !== 'human' || s.away || !this.deps.isConnected(s.userId);
  }

  private maybeAdvanceRound() {
    if (this.status !== 'roundOver') return;
    const allReady = this.slots.every((s, i) => this.ready[i] || this.autoReady(s));
    // Don't deal a fresh round to a table with nobody watching.
    const anyoneHere = this.humans().some((id) => this.deps.isConnected(id));
    if (allReady && anyoneHere) this.startRound();
  }

  // ───────────────────────────── clock & bots ─────────────────────────────

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.status !== 'playing' || !this.state) {
      this.deadline = null;
      this.clockKey = null;
      return;
    }
    const seat = this.def.module.actors(this.state)[0];
    if (seat === undefined) return;
    const slot = this.slots[seat]!;
    const clock = this.def.clock(this.state, seat);

    if (slot.kind === 'empty') {
      // They left mid-hand: finish their hand the quiet way.
      this.deadline = null;
      this.clockKey = null;
      this.timer = setTimeout(() => this.timeOut(seat), this.deps.botDelay('move'));
      return;
    }
    if (slot.kind !== 'human' || slot.away) {
      this.deadline = null;
      this.clockKey = null;
      const level: BotLevel = slot.kind === 'bot' ? slot.level : 'normal';
      this.timer = setTimeout(() => this.autoPlay(seat, level), this.deps.botDelay(clock.pace));
      return;
    }

    // Solo games against bots have no clock: take as long as you like.
    if (this.humans().length < 2) {
      this.deadline = null;
      return;
    }
    if (clock.key !== this.clockKey || this.deadline === null) {
      this.clockKey = clock.key;
      this.clockMs = clock.ms;
      this.deadline = this.deps.now() + this.clockMs;
    }
    this.timer = setTimeout(() => this.timeOut(seat), Math.max(0, this.deadline - this.deps.now()));
  }

  /**
   * The clock ran out: the house finishes the turn for them (Tongits: draw if
   * needed, then discard the most expensive loose card, or fold a Draw call;
   * Blackjack: stand). They stay in control of their next turn.
   */
  private timeOut(seat: number) {
    this.timer = null;
    if (this.status !== 'playing' || !this.state) return;
    const m = this.def.module;
    const events: unknown[] = [];
    for (let step = 0; step < 3; step++) {
      if (m.isOver(this.state) || m.actors(this.state)[0] !== seat) break;
      let move = this.def.timeoutMove(m.viewFor(this.state, seat));
      if (m.validate(this.state, seat, move)) move = this.fallbackMove(seat);
      const r = m.apply(this.state, seat, move);
      this.state = r.state;
      events.push(...r.events);
    }
    if (m.isOver(this.state)) this.finishRound();
    this.update(events);
    this.maybeAdvanceRound();
  }

  private autoPlay(seat: number, level: BotLevel) {
    this.timer = null;
    if (this.status !== 'playing' || !this.state) return;
    const m = this.def.module;
    if (m.actors(this.state)[0] !== seat) return;
    let move = this.def.botMove(m.viewFor(this.state, seat), level, this.rand);
    if (m.validate(this.state, seat, move)) move = this.fallbackMove(seat);
    this.applyMove(seat, move);
  }

  /** Bots should never pick an illegal move, but never let one stall a table. */
  private fallbackMove(seat: number): unknown {
    return this.def.timeoutMove(this.def.module.viewFor(this.state, seat));
  }

  // ───────────────────────────── broadcasting ─────────────────────────────

  info(forUser: number): RoomInfo {
    return {
      code: this.code,
      game: this.game,
      hostId: this.hostId,
      seats: this.slots.map((s): SeatInfo => {
        if (s.kind !== 'human') return { ...s };
        return { kind: 'human', userId: s.userId, name: s.name, away: s.away, connected: this.deps.isConnected(s.userId) };
      }),
      status: this.status,
      scores: [...this.scores],
      round: this.round,
      ready: [...this.ready],
      deadline: this.deadline,
      clockMs: this.deadline === null ? null : this.clockMs,
      spectators: this.spectators.size,
      you: this.seatOf(forUser),
    };
  }

  private audience(): number[] {
    return [...this.humans(), ...this.spectators];
  }

  private broadcast(msg: ServerMsg) {
    for (const id of this.audience()) this.deps.send(id, msg);
  }

  /** Re-run the clock, then push room info and each player's private view. */
  update(events: unknown[]) {
    this.schedule();
    for (const id of this.audience()) this.sendTo(id, events);
  }

  /** Full refresh for one user (e.g. a reconnecting tab). */
  sendTo(userId: number, events: unknown[] = []) {
    this.deps.send(userId, { t: 'room', room: this.info(userId) });
    if (!this.state) return;
    const seat = this.seatOf(userId);
    const m = this.def.module;
    this.deps.send(userId, {
      t: 'game',
      view: m.viewFor(this.state, seat),
      events: events.map((e) => m.redactEvent(e, seat)),
    } as ServerMsg);
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
