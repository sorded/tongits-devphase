import {
  type BlackjackView,
  type BotLevel,
  type TongitsState,
  type TongitsView,
  chooseTongitsMove,
  createRng,
  timeoutMove,
} from '@cardhub/engine';
import type { ClientMsg, RoomInfo, ServerMsg } from '@cardhub/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Accounts } from '../src/accounts.js';
import { Db } from '../src/db.js';
import { type Conn, Hub } from '../src/hub.js';
import { FIGHT_MS, TURN_MS } from '../src/room.js';

class FakeClient {
  inbox: ServerMsg[] = [];
  conn: Conn;
  constructor(
    private hub: Hub,
    id: number,
    name: string,
  ) {
    this.conn = { user: { id, name, guest: true }, send: (m) => this.inbox.push(m) };
    hub.connect(this.conn);
  }
  say(msg: ClientMsg) {
    this.hub.handle(this.conn, JSON.stringify(msg));
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    return this.inbox.filter((m) => m.t === t).at(-1) as Extract<ServerMsg, { t: T }> | undefined;
  }
  room(): RoomInfo {
    return this.last('room')!.room;
  }
  view(): TongitsView {
    return this.last('game')!.view as TongitsView;
  }
  bjView(): BlackjackView {
    return this.last('game')!.view as BlackjackView;
  }
  errors() {
    return this.inbox.filter((m) => m.t === 'error').map((m) => (m as { message: string }).message);
  }
}

const rounds: unknown[] = [];
function makeHub() {
  rounds.length = 0;
  return new Hub({ recordRound: (r) => rounds.push(r), botDelay: () => 1 });
}

/** Let the human play a sensible move whenever it's their turn. */
function playIfMyTurn(c: FakeClient, level: BotLevel = 'normal', rand = createRng(7)) {
  const v = c.view();
  if (v.phase === 'over' || v.you === null) return false;
  const actor = v.phase === 'fight' ? v.fight!.pending[0] : v.turn;
  if (actor !== v.you) return false;
  c.say({ t: 'move', move: chooseTongitsMove(v, level, rand) });
  return true;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('quick play against bots', () => {
  it('starts immediately and plays a full round to the end', () => {
    const hub = makeHub();
    const me = new FakeClient(hub, 1, 'Ana');
    me.say({ t: 'createRoom', game: 'tongits', bots: ['normal', 'sharp'] });
    expect(me.room().status).toBe('playing');
    expect(me.room().you).toBe(0);
    expect(me.room().deadline).toBeNull(); // solo: no clock

    for (let i = 0; i < 2000 && me.room().status === 'playing'; i++) {
      if (!playIfMyTurn(me)) vi.advanceTimersByTime(5);
    }
    expect(me.errors()).toEqual([]);
    const room = me.room();
    expect(room.status).toBe('roundOver');
    expect(room.scores.reduce((a, b) => a + b, 0)).toBe(0);
    expect(rounds).toHaveLength(1);

    // Bots are ready; clicking ready deals the next round with the winner dealing.
    const winner = me.view().result!.winner;
    me.say({ t: 'ready' });
    expect(me.room().status).toBe('playing');
    expect(me.room().round).toBe(2);
    expect(me.view().dealer).toBe(winner);
  });
});

describe('multiplayer room', () => {
  function table() {
    const hub = makeHub();
    const a = new FakeClient(hub, 1, 'Ana');
    const b = new FakeClient(hub, 2, 'Ben');
    a.say({ t: 'createRoom', game: 'tongits' });
    const code = a.room().code;
    b.say({ t: 'joinRoom', code: code.toLowerCase() });
    return { hub, a, b, code };
  }

  it('seats joiners, lets the host add a bot and start', () => {
    const { a, b } = table();
    expect(b.room().you).toBe(1);
    b.say({ t: 'start' });
    expect(b.errors()).toContain('Only the host can do that.');
    a.say({ t: 'start' });
    expect(a.errors().at(-1)).toMatch(/Fill every seat/);
    a.say({ t: 'addBot', seat: 2, level: 'easy' });
    a.say({ t: 'start' });
    expect(a.room().status).toBe('playing');
    expect(b.room().status).toBe('playing');
  });

  it('never sends a player anyone else’s cards before the round ends', () => {
    const { a, b } = table();
    a.say({ t: 'addBot', seat: 2, level: 'normal' });
    a.say({ t: 'start' });
    const ra = createRng(1);
    const rb = createRng(2);
    for (let i = 0; i < 3000 && a.room().status === 'playing'; i++) {
      if (!playIfMyTurn(a, 'normal', ra) && !playIfMyTurn(b, 'normal', rb)) vi.advanceTimersByTime(5);
    }
    expect(a.room().status).toBe('roundOver');

    for (const [client, seat] of [[a, 0], [b, 1]] as const) {
      for (const m of client.inbox) {
        if (m.t !== 'game') continue;
        if (m.view.phase === 'over') continue;
        expect(m.view.you).toBe(seat);
        for (const e of m.events) {
          if (e.type === 'drawStock' && e.seat !== seat) expect(e.card).toBeUndefined();
        }
      }
    }
    // Opponents' hands only ever appear as counts.
    const views = a.inbox.filter((m) => m.t === 'game').map((m) => (m as { view: TongitsView }).view);
    expect(views.every((v) => v.players.every((p) => !('hand' in p)))).toBe(true);
  });

  /** Start a 2-human + bot game and advance until it's a human's turn. */
  function humansTurn() {
    const t = table();
    t.a.say({ t: 'addBot', seat: 2, level: 'normal' });
    t.a.say({ t: 'start' });
    for (let i = 0; i < 100; i++) {
      const v = t.a.view();
      if (v.phase !== 'fight' && v.turn !== 2) break;
      vi.advanceTimersByTime(5);
    }
    const v = t.a.view();
    return { ...t, idle: v.turn === 0 ? t.a : t.b, seat: v.turn };
  }

  it('on a turn timeout, draws and throws the most expensive loose card, without taking the seat away', () => {
    const { a, idle, seat } = humansTurn();
    // The clock may have started a few (fake) ms ago if a bot moved first.
    const deadline = a.room().deadline!;
    expect(a.room().clockMs).toBe(TURN_MS);
    expect(deadline).toBeGreaterThan(Date.now() + TURN_MS - 1000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + TURN_MS);

    const before = idle.view();
    const mark = idle.inbox.length;
    vi.advanceTimersByTime(deadline - Date.now() + 1);

    expect(a.room().seats[seat]).toMatchObject({ kind: 'human', away: false });
    const msg = idle.inbox
      .slice(mark)
      .find((m) => m.t === 'game' && m.events.some((e) => e.type === 'discard' && e.seat === seat));
    expect(msg).toBeDefined();
    const events = (msg as Extract<ServerMsg, { t: 'game' }>).events;
    const drawn = events.find((e) => e.type === 'drawStock' && e.seat === seat);
    const hand =
      before.phase === 'draw' && drawn?.type === 'drawStock' ? [...before.hand!, drawn.card!] : before.hand!;
    const expected = timeoutMove({ ...before, phase: 'play', hand });
    const thrown = events.find((e) => e.type === 'discard' && e.seat === seat);
    expect(thrown).toMatchObject({ card: (expected as { card: number }).card });
    // The turn moved on to the next player.
    expect(idle.view().turnNumber).toBeGreaterThan(before.turnNumber);
  });

  it('folds for a player who doesn’t answer a Draw call in time', () => {
    const { hub, a, code, seat } = humansTurn();
    const room = hub.rooms.get(code)!;
    // Stage a showdown: the bot calls Draw and this human must answer.
    const s = structuredClone(room.state as TongitsState);
    s.players.forEach((p) => (p.exposed = true));
    s.phase = 'fight';
    s.fight = { caller: 2, pending: [seat], challengers: [], folded: [] };
    room.state = s;
    room.update([]);
    expect(a.room().clockMs).toBe(FIGHT_MS);

    vi.advanceTimersByTime(FIGHT_MS + 1);
    const result = a.view().result!;
    expect(a.view().phase).toBe('over');
    expect(result.reason).toBe('fight');
    expect(result.challengers).not.toContain(seat);
  });

  it('hands a leaver’s seat to a bot mid-game and reconnects a dropped tab', () => {
    const { hub, a, b, code } = table();
    a.say({ t: 'addBot', seat: 2, level: 'normal' });
    a.say({ t: 'start' });
    b.say({ t: 'leaveRoom' });
    expect(b.last('leftRoom')).toBeDefined();
    expect(a.room().seats[1]).toMatchObject({ kind: 'bot', name: 'Ben (bot)' });

    hub.disconnect(a.conn);
    const again = new FakeClient(hub, 1, 'Ana');
    expect(again.room().code).toBe(code);
    expect(again.room().you).toBe(0);
    expect(again.view().hand).toHaveLength(again.view().players[0]!.handCount);
  });

  it('puts latecomers on the rail as spectators with no hand', () => {
    const { hub, a, code } = table();
    a.say({ t: 'addBot', seat: 2, level: 'normal' });
    a.say({ t: 'start' });
    const c = new FakeClient(hub, 3, 'Cy');
    c.say({ t: 'joinRoom', code });
    expect(c.room().you).toBeNull();
    expect(c.room().spectators).toBe(1);
    expect(c.view().hand).toBeNull();
  });

  it('rejects junk', () => {
    const { a } = table();
    a.conn.send = (m) => a.inbox.push(m);
    (a as unknown as { hub: Hub }).hub.handle(a.conn, '{nope');
    a.say({ t: 'joinRoom', code: 'ZZZZZ' });
    a.say({ t: 'move', move: { type: 'drawStock' } });
    expect(a.errors()).toEqual(['Malformed message.', 'No table with code ZZZZZ.', 'No round is in progress.']);
  });
});

describe('blackjack tables', () => {
  /** Stand (and decline insurance) whenever it's this player's move. Returns true if they moved. */
  function standIfMyMove(c: FakeClient) {
    const v = c.bjView();
    if (v.moves.includes('insurance')) c.say({ t: 'move', move: { type: 'insurance', take: false } });
    else if (v.moves.includes('stand')) c.say({ t: 'move', move: { type: 'stand' } });
    else return false;
    return true;
  }
  function playOut(...clients: FakeClient[]) {
    for (let i = 0; i < 500 && clients[0]!.room().status === 'playing'; i++) {
      if (!clients.some(standIfMyMove)) vi.advanceTimersByTime(5);
    }
  }

  it('quick game deals you in alone, with no clock and no stats', () => {
    const hub = makeHub();
    const me = new FakeClient(hub, 1, 'Ana');
    me.say({ t: 'createRoom', game: 'blackjack', bots: [] });
    const room = me.room();
    expect(room.game).toBe('blackjack');
    expect(room.seats).toHaveLength(5);
    expect(room.you).toBe(0);
    expect(room.status).not.toBe('lobby');
    expect(room.deadline).toBeNull();
    const v = me.bjView();
    expect(v.players[0]!.hands[0]!.cards).toHaveLength(2);
    expect(v.players.slice(1)).toEqual([null, null, null, null]);

    playOut(me);
    expect(me.errors()).toEqual([]);
    expect(me.room().status).toBe('roundOver');
    expect(me.room().scores[0]).toBe(me.bjView().result!.deltas[0]);
    expect(rounds).toHaveLength(0);

    me.say({ t: 'ready' });
    expect(me.room().round).toBe(2);
    expect(me.bjView().handNumber).toBe(2);
  });

  it('starts with one player, and seats people who arrive mid-hand from the next hand', () => {
    const hub = makeHub();
    const a = new FakeClient(hub, 1, 'Ana');
    const b = new FakeClient(hub, 2, 'Ben');
    a.say({ t: 'createRoom', game: 'blackjack' });
    expect(a.room().status).toBe('lobby');
    a.say({ t: 'start' });
    expect(a.errors()).toEqual([]);

    b.say({ t: 'joinRoom', code: a.room().code });
    expect(b.room().you).toBe(1);
    expect(b.bjView().players[1]).toBeNull(); // watching this hand from their seat
    expect(b.errors()).toEqual([]);

    playOut(a);
    a.say({ t: 'ready' });
    expect(a.room().status).toBe('roundOver'); // waiting on Ben
    b.say({ t: 'ready' });
    expect(a.room().round).toBe(2);
    expect(b.bjView().players[1]).not.toBeNull();
    // Two people at the table: the clock runs.
    if (a.room().status === 'playing') expect(a.room().deadline).not.toBeNull();
  });

  it('lets the host add a bot mid-session, and a leaver just frees the seat', () => {
    const hub = makeHub();
    const a = new FakeClient(hub, 1, 'Ana');
    const b = new FakeClient(hub, 2, 'Ben');
    a.say({ t: 'createRoom', game: 'blackjack' });
    b.say({ t: 'joinRoom', code: a.room().code });
    a.say({ t: 'start' });
    a.say({ t: 'addBot', seat: 3, level: 'sharp' });
    expect(a.errors()).toEqual([]);
    expect(a.room().seats[3]).toMatchObject({ kind: 'bot' });

    b.say({ t: 'leaveRoom' });
    expect(a.room().seats[1]).toEqual({ kind: 'empty' });
    playOut(a);
    expect(a.room().status).toBe('roundOver');
    expect(a.errors()).toEqual([]);

    a.say({ t: 'ready' });
    const v = a.bjView();
    expect(v.players[1]).toBeNull();
    expect(v.players[3]).not.toBeNull(); // the bot is dealt in now
  });
});

describe('accounts', () => {
  it('upgrades a guest to an account, keeps stats, and ranks only real accounts', async () => {
    const accounts = new Accounts(await Db.open(null));
    const guest = accounts.createGuest();
    expect(guest.guest).toBe(true);
    accounts.recordRound({ userId: guest.id, game: 'tongits', won: true, tongits: true, fightWon: false, burned: false, delta: 6 });
    expect(accounts.leaderboard('tongits')).toEqual([]);

    const user = accounts.register(guest.id, 'ana_23', 'hunter22');
    expect(user).toEqual({ id: guest.id, name: 'ana_23', guest: false });
    expect(accounts.leaderboard('tongits')).toEqual([{ name: 'ana_23', rounds: 1, wins: 1, tongits: 1, points: 6 }]);

    expect(() => accounts.register(null, 'ANA_23', 'whatever')).toThrow(/taken/);
    expect(() => accounts.login('ana_23', 'wrong')).toThrow(/Wrong/);
    expect(accounts.login('Ana_23', 'hunter22').id).toBe(guest.id);

    const token = accounts.createSession(guest.id);
    expect(accounts.userForToken(token)?.id).toBe(guest.id);
    accounts.endSession(token);
    expect(accounts.userForToken(token)).toBeNull();

    expect(accounts.profile('ana_23')?.stats[0]).toMatchObject({ rounds: 1, tongits: 1 });
  });
});
