import {
  type BotLevel,
  type TongitsEvent,
  type TongitsMove,
  type TongitsState,
  Tongits,
  chooseTongitsMove,
  createRng,
  timeoutMove,
  randomSeed,
} from '@cardhub/engine';
import type { Emote, RoomInfo, SeatInfo, ServerMsg } from '@cardhub/protocol';
import type { RoundRecord } from './accounts.js';

export const SEATS = 3;
/** A human's whole turn (draw + melds + discard) in multiplayer. */
export const TURN_MS = 30_000;
/** Answering someone's Draw call. */
export const FIGHT_MS = 20_000;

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
  readonly game = 'tongits' as const;
  hostId: number;
  slots: Slot[] = Array.from({ length: SEATS }, () => ({ kind: 'empty' }));
  spectators = new Set<number>();
  status: RoomInfo['status'] = 'lobby';
  state: TongitsState | null = null;
  scores: number[] = new Array(SEATS).fill(0);
  round = 0;
  dealer = 0;
  ready: boolean[] = new Array(SEATS).fill(false);
  deadline: number | null = null;
  clockMs: number | null = null;
  /** Identifies whose clock is running so a draw→play step inside one turn keeps the same deadline. */
  private clockKey: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private rand = createRng(randomSeed());
  /** Epoch ms when the last human left; used by the hub to garbage-collect rooms. */
  emptySince: number | null = null;

  constructor(
    readonly code: string,
    host: { id: number; name: string },
    private readonly deps: RoomDeps,
  ) {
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

  /** Sit down if there's room in the lobby, otherwise watch. Rejoining reclaims your seat. */
  join(user: { id: number; name: string }) {
    const seat = this.seatOf(user.id);
    if (seat !== null) {
      const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
      slot.name = user.name;
      slot.away = false;
    } else {
      const empty = this.slots.findIndex((s) => s.kind === 'empty');
      if (this.status === 'lobby' && empty >= 0) {
        this.slots[empty] = { kind: 'human', userId: user.id, name: user.name, away: false };
      } else {
        this.spectators.add(user.id);
      }
    }
    this.emptySince = null;
    this.update([]);
  }

  /** Leaving mid-game hands your seat to a bot so the others can finish. */
  leave(userId: number) {
    this.spectators.delete(userId);
    const seat = this.seatOf(userId);
    if (seat !== null) {
      const slot = this.slots[seat] as Extract<Slot, { kind: 'human' }>;
      this.slots[seat] =
        this.status === 'lobby' ? { kind: 'empty' } : { kind: 'bot', name: `${slot.name} (bot)`, level: 'normal' };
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

  addBot(userId: number, seat: number, level: BotLevel) {
    this.assertHost(userId);
    if (this.status !== 'lobby') throw new RoomError('The game has already started.');
    if (this.slots[seat]?.kind !== 'empty') throw new RoomError('That seat is taken.');
    const used = new Set(this.slots.map((s) => (s.kind === 'bot' ? s.name : '')));
    const free = BOT_NAMES.filter((n) => !used.has(n));
    const name = free[Math.floor(this.rand() * free.length)] ?? 'Bot';
    this.slots[seat] = { kind: 'bot', name, level };
    this.update([]);
  }

  clearSeat(userId: number, seat: number) {
    this.assertHost(userId);
    if (this.status !== 'lobby') throw new RoomError('The game has already started.');
    const slot = this.slots[seat];
    if (!slot || slot.kind === 'empty') return;
    if (slot.kind === 'human') {
      if (slot.userId === userId) throw new RoomError('You cannot remove yourself. Leave the room instead.');
      this.spectators.add(slot.userId);
    }
    this.slots[seat] = { kind: 'empty' };
    this.update([]);
  }

  start(userId: number) {
    this.assertHost(userId);
    if (this.status !== 'lobby') throw new RoomError('The game has already started.');
    if (this.slots.some((s) => s.kind === 'empty')) throw new RoomError('Fill every seat first (invite a friend or add a bot).');
    this.dealer = Math.floor(this.rand() * SEATS);
    this.startRound();
  }

  private startRound() {
    this.round++;
    this.state = Tongits.setup({ seed: randomSeed(), numPlayers: SEATS, dealer: this.dealer });
    this.status = 'playing';
    this.ready = new Array(SEATS).fill(false);
    const deal: TongitsEvent = {
      type: 'deal',
      dealer: this.dealer,
      handSizes: this.state.players.map((p) => p.hand.length),
    };
    this.update([deal]);
  }

  // ───────────────────────────── play ─────────────────────────────

  move(userId: number, move: TongitsMove) {
    const seat = this.seatOf(userId);
    if (seat === null) throw new RoomError('You are not seated in this game.');
    if (this.status !== 'playing' || !this.state) throw new RoomError('No round is in progress.');
    const err = Tongits.validate(this.state, seat, move);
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

  private applyMove(seat: number, move: TongitsMove) {
    const { state, events } = Tongits.apply(this.state!, seat, move);
    this.state = state;
    if (state.phase === 'over' && state.result) this.finishRound();
    this.update(events);
    this.maybeAdvanceRound();
  }

  private finishRound() {
    const result = this.state!.result!;
    this.status = 'roundOver';
    result.deltas.forEach((d, seat) => (this.scores[seat]! += d));
    // The winner deals the next round.
    this.dealer = result.winner;
    this.ready = this.slots.map((s) => this.autoReady(s));
    this.slots.forEach((slot, seat) => {
      if (slot.kind !== 'human') return;
      const won = result.winner === seat;
      this.deps.recordRound({
        userId: slot.userId,
        game: this.game,
        won,
        tongits: won && result.reason === 'tongits',
        fightWon: won && result.reason === 'fight',
        burned: result.burned[seat]!,
        delta: result.deltas[seat]!,
      });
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
    const seat = Tongits.actors(this.state)[0];
    if (seat === undefined) return;
    const slot = this.slots[seat]!;
    const fighting = this.state.phase === 'fight';

    if (slot.kind !== 'human' || slot.away) {
      this.deadline = null;
      this.clockKey = null;
      const level: BotLevel = slot.kind === 'bot' ? slot.level : 'normal';
      this.timer = setTimeout(() => this.autoPlay(seat, level), this.deps.botDelay(fighting ? 'fight' : 'move'));
      return;
    }

    // Solo games against bots have no clock: take as long as you like.
    if (this.humans().length < 2) {
      this.deadline = null;
      return;
    }
    const key = fighting ? `fight:${seat}` : `turn:${this.state.turnNumber}`;
    if (key !== this.clockKey || this.deadline === null) {
      this.clockKey = key;
      this.clockMs = fighting ? FIGHT_MS : TURN_MS;
      this.deadline = this.deps.now() + this.clockMs;
    }
    this.timer = setTimeout(() => this.timeOut(seat), Math.max(0, this.deadline - this.deps.now()));
  }

  /**
   * The clock ran out: finish the turn for them (draw if needed, then discard
   * the most expensive loose card), or fold if they were answering a Draw call.
   * They stay in control of their next turn.
   */
  private timeOut(seat: number) {
    this.timer = null;
    if (this.status !== 'playing' || !this.state) return;
    const events: TongitsEvent[] = [];
    for (let step = 0; step < 3; step++) {
      if (this.state.phase === 'over' || Tongits.actors(this.state)[0] !== seat) break;
      let move = timeoutMove(Tongits.viewFor(this.state, seat));
      if (Tongits.validate(this.state, seat, move)) move = this.fallbackMove(seat);
      const r = Tongits.apply(this.state, seat, move);
      this.state = r.state;
      events.push(...r.events);
    }
    if (this.state.phase === 'over' && this.state.result) this.finishRound();
    this.update(events);
    this.maybeAdvanceRound();
  }

  private autoPlay(seat: number, level: BotLevel) {
    this.timer = null;
    if (this.status !== 'playing' || !this.state) return;
    if (Tongits.actors(this.state)[0] !== seat) return;
    const view = Tongits.viewFor(this.state, seat);
    let move = chooseTongitsMove(view, level, this.rand);
    if (Tongits.validate(this.state, seat, move)) move = this.fallbackMove(seat);
    this.applyMove(seat, move);
  }

  /** Bots should never pick an illegal move, but never let one stall a table. */
  private fallbackMove(seat: number): TongitsMove {
    return timeoutMove(Tongits.viewFor(this.state!, seat));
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
  update(events: TongitsEvent[]) {
    this.schedule();
    for (const id of this.audience()) this.sendTo(id, events);
  }

  /** Full refresh for one user (e.g. a reconnecting tab). */
  sendTo(userId: number, events: TongitsEvent[] = []) {
    this.deps.send(userId, { t: 'room', room: this.info(userId) });
    if (!this.state) return;
    const seat = this.seatOf(userId);
    this.deps.send(userId, {
      t: 'game',
      view: Tongits.viewFor(this.state, seat),
      events: events.map((e) => Tongits.redactEvent(e, seat)),
    });
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
