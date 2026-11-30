import type {
  BlackjackEvent,
  BlackjackMove,
  BlackjackView,
  BotLevel,
  TongitsEvent,
  TongitsMove,
  TongitsView,
} from '@cardhub/engine';

/** Everything the server and browser say to each other over the WebSocket. */

export type GameId = 'tongits' | 'blackjack';

export interface GameInfo {
  name: string;
  /** Seats at the table. */
  seats: number;
  /** Filled seats needed before the host can deal. */
  minToStart: number;
  /** People can sit down in an empty seat between rounds, not just in the lobby. */
  joinBetweenRounds: boolean;
  /** Leaving mid-game hands the seat to a bot (otherwise the seat just empties). */
  leaverBecomesBot: boolean;
}

export const GAMES: Record<GameId, GameInfo> = {
  tongits: { name: 'Tongits', seats: 3, minToStart: 3, joinBetweenRounds: false, leaverBecomesBot: true },
  blackjack: { name: 'Blackjack', seats: 5, minToStart: 1, joinBetweenRounds: true, leaverBecomesBot: false },
};

export const isGameId = (g: unknown): g is GameId => typeof g === 'string' && Object.hasOwn(GAMES, g);

export type GameMove = TongitsMove | BlackjackMove;
export type GameView = TongitsView | BlackjackView;
export type GameEvent = TongitsEvent | BlackjackEvent;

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
  game: GameId;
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
  /** With `bots`, the table deals at once if that fills enough seats (quick play). */
  | { t: 'createRoom'; game: GameId; bots?: BotLevel[] }
  | { t: 'joinRoom'; code: string }
  | { t: 'leaveRoom' }
  | { t: 'addBot'; seat: number; level: BotLevel }
  | { t: 'clearSeat'; seat: number }
  | { t: 'start' }
  | { t: 'move'; move: GameMove }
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
  | { t: 'game'; view: BlackjackView; events: BlackjackEvent[] }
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
