import { createRng, randomSeed } from '@cardhub/engine';
import {
  type ClientMsg,
  EMOTES,
  GAMES,
  type PublicUser,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ServerMsg,
  isGameId,
} from '@cardhub/protocol';
import type { RoundRecord } from './accounts.js';
import { Room, RoomError } from './room.js';

export interface Conn {
  user: PublicUser;
  send(msg: ServerMsg): void;
}

export interface HubOptions {
  recordRound(r: RoundRecord): void;
  botDelay?: (kind: 'move' | 'fight') => number;
  now?: () => number;
}

const LEVELS = new Set(['easy', 'normal', 'sharp']);
/** Rooms with no connected humans are closed after this long. */
const ROOM_IDLE_MS = 10 * 60_000;
/** Simple flood guard per connection. */
const MAX_MSGS_PER_10S = 60;

/** Owns every live room and connection. One user may have several tabs open. */
export class Hub {
  readonly rooms = new Map<string, Room>();
  private conns = new Map<number, Set<Conn>>();
  private userRoom = new Map<number, string>();
  private rate = new WeakMap<Conn, { start: number; count: number }>();
  private rand = createRng(randomSeed());
  private readonly now: () => number;
  private readonly botDelay: (kind: 'move' | 'fight') => number;

  constructor(private readonly opts: HubOptions) {
    this.now = opts.now ?? Date.now;
    this.botDelay =
      opts.botDelay ?? ((kind) => (kind === 'fight' ? 1400 : 650) + Math.floor(this.rand() * 600));
  }

  private deps() {
    return {
      send: (userId: number, msg: ServerMsg) => this.sendUser(userId, msg),
      isConnected: (userId: number) => (this.conns.get(userId)?.size ?? 0) > 0,
      recordRound: this.opts.recordRound,
      now: this.now,
      botDelay: this.botDelay,
    };
  }

  sendUser(userId: number, msg: ServerMsg) {
    for (const c of this.conns.get(userId) ?? []) c.send(msg);
  }

  roomOf(userId: number): Room | null {
    const code = this.userRoom.get(userId);
    return code ? (this.rooms.get(code) ?? null) : null;
  }

  connect(conn: Conn) {
    const set = this.conns.get(conn.user.id) ?? new Set();
    set.add(conn);
    this.conns.set(conn.user.id, set);
    conn.send({ t: 'hello', user: conn.user });
    // Reconnecting: drop straight back into your room.
    const room = this.roomOf(conn.user.id);
    if (room) room.join({ id: conn.user.id, name: conn.user.name });
  }

  disconnect(conn: Conn) {
    const set = this.conns.get(conn.user.id);
    set?.delete(conn);
    if (set && set.size > 0) return;
    this.conns.delete(conn.user.id);
    const room = this.roomOf(conn.user.id);
    if (!room) return;
    if (room.seatOf(conn.user.id) === null) {
      // Spectators simply stop watching.
      room.spectators.delete(conn.user.id);
      this.userRoom.delete(conn.user.id);
      room.update([]);
    } else {
      room.onDisconnect(conn.user.id);
    }
  }

  /** The user renamed or registered: refresh every open tab and their seat. */
  userChanged(user: PublicUser) {
    for (const c of this.conns.get(user.id) ?? []) c.user = user;
    const room = this.roomOf(user.id);
    if (room) room.join({ id: user.id, name: user.name });
  }

  handle(conn: Conn, raw: string) {
    const r = this.rate.get(conn) ?? { start: this.now(), count: 0 };
    if (this.now() - r.start > 10_000) {
      r.start = this.now();
      r.count = 0;
    }
    r.count++;
    this.rate.set(conn, r);
    if (r.count > MAX_MSGS_PER_10S) return conn.send({ t: 'error', message: 'Slow down a little.' });

    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
      if (typeof msg !== 'object' || msg === null || typeof msg.t !== 'string') throw new Error();
    } catch {
      return conn.send({ t: 'error', message: 'Malformed message.' });
    }

    try {
      this.dispatch(conn, msg);
    } catch (e) {
      if (e instanceof RoomError) conn.send({ t: 'error', message: e.message });
      else {
        console.error('hub error', e);
        conn.send({ t: 'error', message: 'Something went wrong on the server.' });
      }
    }
  }

  private dispatch(conn: Conn, msg: ClientMsg) {
    const user = conn.user;
    const room = this.roomOf(user.id);
    // Keepalive pings come from idle tabs too, so they don't count as being back.
    if (room && msg.t !== 'ping') room.touch(user.id);

    switch (msg.t) {
      case 'ping':
        return conn.send({ t: 'pong' });

      case 'createRoom': {
        if (!isGameId(msg.game)) throw new RoomError('That game is not available yet.');
        const rules = GAMES[msg.game];
        const quick = Array.isArray(msg.bots);
        const bots = quick ? msg.bots!.slice(0, rules.seats - 1) : [];
        if (!bots.every((b) => LEVELS.has(b))) throw new RoomError('Unknown bot level.');
        if (room) this.leave(user.id);
        const fresh = new Room(this.newCode(), user, this.deps(), msg.game);
        this.rooms.set(fresh.code, fresh);
        this.userRoom.set(user.id, fresh.code);
        bots.forEach((level, i) => fresh.addBot(user.id, i + 1, level));
        // Quick play deals at once when the bots fill enough seats.
        if (quick && 1 + bots.length >= rules.minToStart) fresh.start(user.id);
        else fresh.update([]);
        return;
      }

      case 'joinRoom': {
        const code = String(msg.code ?? '').toUpperCase().trim();
        const target = this.rooms.get(code);
        if (!target) throw new RoomError(`No table with code ${code || '(blank)'}.`);
        if (room && room !== target) this.leave(user.id);
        this.userRoom.set(user.id, code);
        target.join(user);
        return;
      }

      case 'leaveRoom':
        if (room) this.leave(user.id);
        else conn.send({ t: 'leftRoom' });
        return;
    }

    if (!room) throw new RoomError('You are not at a table.');
    switch (msg.t) {
      case 'addBot':
        if (!LEVELS.has(msg.level)) throw new RoomError('Unknown bot level.');
        return room.addBot(user.id, Number(msg.seat), msg.level);
      case 'clearSeat': {
        const seat = Number(msg.seat);
        const slot = room.slots[seat];
        room.clearSeat(user.id, seat);
        // A kicked player keeps watching; nothing else to do.
        if (slot?.kind === 'human') this.sendUser(slot.userId, { t: 'error', message: 'The host moved you to the rail.' });
        return;
      }
      case 'start':
        return room.start(user.id);
      case 'move':
        if (typeof msg.move !== 'object' || msg.move === null) throw new RoomError('Bad move.');
        return room.move(user.id, msg.move);
      case 'ready':
        return room.setReady(user.id);
      case 'back':
        return; // touch() above already did the work
      case 'emote':
        if (!EMOTES.includes(msg.emote)) return;
        return room.emote(user.id, msg.emote);
      default:
        throw new RoomError('Unknown message.');
    }
  }

  private leave(userId: number) {
    const room = this.roomOf(userId);
    this.userRoom.delete(userId);
    if (!room) return;
    room.leave(userId);
    if (room.humans().length === 0 && room.spectators.size === 0) this.close(room);
  }

  private close(room: Room) {
    room.dispose();
    this.rooms.delete(room.code);
    for (const [userId, code] of this.userRoom) {
      if (code === room.code) {
        this.userRoom.delete(userId);
        this.sendUser(userId, { t: 'leftRoom' });
      }
    }
  }

  /** Close rooms nobody has been connected to for a while. Call periodically. */
  sweep() {
    for (const room of [...this.rooms.values()]) {
      if (room.emptySince !== null && this.now() - room.emptySince > ROOM_IDLE_MS) {
        const anyone = room.humans().some((id) => (this.conns.get(id)?.size ?? 0) > 0);
        if (!anyone) this.close(room);
        else room.emptySince = null;
      }
    }
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(this.rand() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
  }
}
