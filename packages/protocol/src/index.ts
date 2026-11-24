import type { BotLevel, TongitsEvent, TongitsMove, TongitsView } from '@cardhub/engine';

/** Everything the server and browser say to each other over the WebSocket. */

export const ROOM_CODE_LENGTH = 5;
/** No 0/O/1/I/L so codes survive being read out loud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const EMOTES = ['nice', 'gg', 'wow', 'haha', 'hurry', 'oops', 'fire', 'cry'] as const;
export type Emote = (typeof EMOTES)[number];

export interface PublicUser {
  id: number;
  name: string;
  guest: boolean;
}

export type SeatInfo =
  | { kind: 'empty' }
  | { kind: 'human'; userId: number; name: string; connected: boolean; away: boolean }
  | { kind: 'bot'; name: string; level: BotLevel };

export type RoomStatus = 'lobby' | 'playing' | 'roundOver';

export interface RoomInfo {
  code: string;
  game: 'tongits';
  hostId: number;
  seats: SeatInfo[];
  status: RoomStatus;
  /** Running score per seat across rounds. */
  scores: number[];
  round: number;
  /** Seats that have clicked "next round" (bots are always ready). */
  ready: boolean[];
  /** Epoch ms when the current actor will be auto-played, or null when no clock runs. */
  deadline: number | null;
  /** Full length of the running clock in ms, for drawing a countdown bar. */
  clockMs: number | null;
  spectators: number;
  /** Your seat, or null if you are watching. */
  you: number | null;
}

export type ClientMsg =
  | { t: 'createRoom'; game: 'tongits'; bots?: BotLevel[] }
  | { t: 'joinRoom'; code: string }
  | { t: 'leaveRoom' }
  | { t: 'addBot'; seat: number; level: BotLevel }
  | { t: 'clearSeat'; seat: number }
  | { t: 'start' }
  | { t: 'move'; move: TongitsMove }
  | { t: 'ready' }
  | { t: 'emote'; emote: Emote }
  /** "I'm back": clears the away flag after the turn clock ran out. */
  | { t: 'back' }
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'hello'; user: PublicUser }
  | { t: 'room'; room: RoomInfo }
  | { t: 'leftRoom' }
  | { t: 'game'; view: TongitsView; events: TongitsEvent[] }
  | { t: 'emote'; seat: number; emote: Emote }
  | { t: 'error'; message: string }
  | { t: 'pong' };

export interface StatsRow {
  game: string;
  rounds: number;
  wins: number;
  tongits: number;
  fightsWon: number;
  burned: number;
  points: number;
}

export interface ProfileInfo {
  user: PublicUser;
  joined: number;
  stats: StatsRow[];
}

export interface LeaderboardEntry {
  name: string;
  rounds: number;
  wins: number;
  tongits: number;
  points: number;
}
