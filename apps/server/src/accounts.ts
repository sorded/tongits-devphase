import crypto from 'node:crypto';
import type { LeaderboardEntry, ProfileInfo, PublicUser, StatsRow } from '@cardhub/protocol';
import type { Db } from './db.js';

interface UserRow {
  id: number;
  username: string | null;
  name: string;
  pass_hash: string | null;
  is_guest: number;
  created_at: number;
}

export interface RoundRecord {
  userId: number;
  game: string;
  won: boolean;
  tongits: boolean;
  fightWon: boolean;
  burned: boolean;
  delta: number;
}

const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 60; // 60 days

const toPublic = (u: UserRow): PublicUser => ({ id: u.id, name: u.name, guest: u.is_guest === 1 });
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// ── Guest names: two words that sound like a card-room regular. ──
const ADJECTIVES = [
  'Velvet', 'Copper', 'Midnight', 'Lucky', 'Silent', 'Gilded', 'Scarlet', 'Smoky', 'Brass', 'Ivory',
  'Crimson', 'Jade', 'Dapper', 'Cunning', 'Steady', 'Wild', 'Golden', 'Sly', 'Bold', 'Quiet',
];
const NOUNS = [
  'Jack', 'Queen', 'King', 'Ace', 'Joker', 'Dealer', 'Spade', 'Heart', 'Club', 'Diamond',
  'Shark', 'Fox', 'Owl', 'Tiger', 'Raven', 'Gambit', 'Bluff', 'Trick', 'Shuffle', 'Rook',
];
export function guestName(rand: () => number = Math.random): string {
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  return `${pick(ADJECTIVES)} ${pick(NOUNS)} ${Math.floor(rand() * 90 + 10)}`;
}

// ── Passwords: scrypt with a per-user salt. ──
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, keyHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
export function validateDisplayName(name: string): string | null {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 20) return 'Names are 2 to 20 characters.';
  if (!/^[\p{L}\p{N} _.'-]+$/u.test(n)) return 'Letters, numbers, spaces and _ . \' - only.';
  return null;
}

export class AccountError extends Error {}

export class Accounts {
  constructor(private readonly db: Db) {}

  private user(id: number): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
  }

  getPublic(id: number): PublicUser | null {
    const u = this.user(id);
    return u ? toPublic(u) : null;
  }

  createGuest(): PublicUser {
    const id = this.db.run('INSERT INTO users (name, is_guest, created_at) VALUES (?, 1, ?)', [guestName(), Date.now()]);
    return toPublic(this.user(id)!);
  }

  // ── Sessions: random token in an httpOnly cookie; only its hash is stored. ──
  createSession(userId: number): string {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.run('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)', [
      sha256(token),
      userId,
      now,
      now,
    ]);
    return token;
  }

  userForToken(token: string | undefined): PublicUser | null {
    if (!token) return null;
    const row = this.db.get<{ user_id: number; last_seen: number }>(
      'SELECT user_id, last_seen FROM sessions WHERE token_hash = ?',
      [sha256(token)],
    );
    if (!row) return null;
    const now = Date.now();
    if (now - row.last_seen > SESSION_MAX_AGE_MS) {
      this.endSession(token);
      return null;
    }
    // Only touch the row (and trigger a disk write) about once an hour.
    if (now - row.last_seen > 1000 * 60 * 60) {
      this.db.run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', [now, sha256(token)]);
    }
    return this.getPublic(row.user_id);
  }

  endSession(token: string) {
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  }

  /** Turn the current guest into a real account, keeping their stats. */
  register(guestId: number | null, username: string, password: string): PublicUser {
    if (!USERNAME_RE.test(username)) throw new AccountError('Usernames are 3 to 16 letters, numbers or _.');
    if (password.length < 6 || password.length > 200) throw new AccountError('Passwords need at least 6 characters.');
    if (this.db.get('SELECT 1 FROM users WHERE username = ?', [username])) {
      throw new AccountError('That username is taken.');
    }
    const hash = hashPassword(password);
    const guest = guestId ? this.user(guestId) : undefined;
    if (guest && guest.is_guest === 1) {
      this.db.run('UPDATE users SET username = ?, name = ?, pass_hash = ?, is_guest = 0 WHERE id = ?', [
        username,
        username,
        hash,
        guest.id,
      ]);
      return toPublic(this.user(guest.id)!);
    }
    const id = this.db.run(
      'INSERT INTO users (username, name, pass_hash, is_guest, created_at) VALUES (?, ?, ?, 0, ?)',
      [username, username, hash, Date.now()],
    );
    return toPublic(this.user(id)!);
  }

  login(username: string, password: string): PublicUser {
    const u = this.db.get<UserRow>('SELECT * FROM users WHERE username = ? AND is_guest = 0', [username]);
    if (!u || !u.pass_hash || !verifyPassword(password, u.pass_hash)) {
      throw new AccountError('Wrong username or password.');
    }
    return toPublic(u);
  }

  rename(userId: number, name: string): PublicUser {
    const err = validateDisplayName(name);
    if (err) throw new AccountError(err);
    this.db.run('UPDATE users SET name = ? WHERE id = ?', [name.trim().replace(/\s+/g, ' '), userId]);
    return this.getPublic(userId)!;
  }

  // ── Stats ──
  recordRound(r: RoundRecord) {
    this.db.run(
      `INSERT INTO stats (user_id, game, rounds, wins, tongits, fights_won, burned, points)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, game) DO UPDATE SET
         rounds = rounds + 1,
         wins = wins + excluded.wins,
         tongits = tongits + excluded.tongits,
         fights_won = fights_won + excluded.fights_won,
         burned = burned + excluded.burned,
         points = points + excluded.points`,
      [r.userId, r.game, +r.won, +r.tongits, +r.fightWon, +r.burned, r.delta],
    );
  }

  profile(name: string): ProfileInfo | null {
    const u =
      this.db.get<UserRow>('SELECT * FROM users WHERE username = ? AND is_guest = 0', [name]) ??
      (/^\d+$/.test(name) ? this.user(Number(name)) : undefined);
    if (!u) return null;
    const stats = this.db
      .all<{ game: string; rounds: number; wins: number; tongits: number; fights_won: number; burned: number; points: number }>(
        'SELECT * FROM stats WHERE user_id = ? ORDER BY rounds DESC',
        [u.id],
      )
      .map(
        (s): StatsRow => ({
          game: s.game,
          rounds: s.rounds,
          wins: s.wins,
          tongits: s.tongits,
          fightsWon: s.fights_won,
          burned: s.burned,
          points: s.points,
        }),
      );
    return { user: toPublic(u), joined: u.created_at, stats };
  }

  leaderboard(game: string, limit = 50): LeaderboardEntry[] {
    return this.db.all<LeaderboardEntry>(
      `SELECT u.name AS name, s.rounds AS rounds, s.wins AS wins, s.tongits AS tongits, s.points AS points
       FROM stats s JOIN users u ON u.id = s.user_id
       WHERE s.game = ? AND u.is_guest = 0 AND s.rounds > 0
       ORDER BY s.points DESC, s.wins DESC, s.rounds ASC
       LIMIT ?`,
      [game, limit],
    );
  }
}
