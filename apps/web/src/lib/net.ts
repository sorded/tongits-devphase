import type {
  ClientMsg,
  Emote,
  GameEvent,
  GameMove,
  GameView,
  PublicUser,
  RoomInfo,
  ServerMsg,
} from '@cardhub/protocol';
import { useSyncExternalStore } from 'react';

export interface EventBatch<E = GameEvent> {
  id: number;
  events: E[];
}

export interface EmoteBubble {
  id: number;
  seat: number;
  emote: Emote;
}

export interface NetState {
  user: PublicUser | null;
  online: boolean;
  room: RoomInfo | null;
  view: GameView | null;
  batch: EventBatch;
  emotes: EmoteBubble[];
  toast: { id: number; message: string; tone: 'error' | 'info' } | null;
}

let state: NetState = {
  user: null,
  online: false,
  room: null,
  view: null,
  batch: { id: 0, events: [] },
  emotes: [],
  toast: null,
};
const listeners = new Set<() => void>();
let seq = 1;

function set(patch: Partial<NetState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useNet(): NetState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
export const getNet = () => state;

export function toast(message: string, tone: 'error' | 'info' = 'info') {
  const id = seq++;
  set({ toast: { id, message, tone } });
  setTimeout(() => {
    if (state.toast?.id === id) set({ toast: null });
  }, 3600);
}

// ───────────────────────────── REST ─────────────────────────────

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T>(url: string) => call<T>('GET', url),
  post: <T>(url: string, body?: unknown) => call<T>('POST', url, body ?? {}),
};

/** Sign in, register, log out or rename, then reconnect the socket as the new identity. */
export async function changeIdentity(action: 'login' | 'register' | 'logout' | 'name', body?: unknown) {
  if (action === 'logout') {
    await api.post('/api/logout');
    const { user } = await api.get<{ user: PublicUser }>('/api/session');
    set({ user, room: null, view: null });
  } else {
    const { user } = await api.post<{ user: PublicUser }>(`/api/${action}`, body);
    set({ user });
    if (action === 'name' || action === 'register') return user;
  }
  reconnect();
  return state.user;
}

// ───────────────────────────── socket ─────────────────────────────

let ws: WebSocket | null = null;
let retry = 0;
let retryTimer: number | undefined;
const outbox: ClientMsg[] = [];

export async function boot() {
  try {
    const { user } = await api.get<{ user: PublicUser }>('/api/session');
    set({ user });
  } catch {
    toast('Could not reach the server. Retrying…', 'error');
    setTimeout(boot, 3000);
    return;
  }
  open();
}

function open() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    set({ online: true });
    for (const m of outbox.splice(0)) sock.send(JSON.stringify(m));
  };
  sock.onmessage = (e) => receive(JSON.parse(e.data as string) as ServerMsg);
  sock.onclose = () => {
    if (ws !== sock) return;
    set({ online: false });
    clearTimeout(retryTimer);
    retryTimer = window.setTimeout(open, Math.min(8000, 500 * 2 ** retry++));
  };
}

function reconnect() {
  const old = ws;
  ws = null;
  old?.close();
  clearTimeout(retryTimer);
  open();
}

export function send(msg: ClientMsg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  else outbox.push(msg);
}

export const sendMove = (move: GameMove) => send({ t: 'move', move });

function receive(msg: ServerMsg) {
  switch (msg.t) {
    case 'hello':
      return set({ user: msg.user });
    case 'room':
      // A different table: drop the old one's cards so they never flash up.
      return set(state.room?.code === msg.room.code ? { room: msg.room } : { room: msg.room, view: null });
    case 'leftRoom':
      return set({ room: null, view: null });
    case 'game':
      return set({ view: msg.view, batch: { id: seq++, events: msg.events } });
    case 'emote': {
      const bubble = { id: seq++, seat: msg.seat, emote: msg.emote };
      set({ emotes: [...state.emotes.slice(-5), bubble] });
      setTimeout(() => set({ emotes: state.emotes.filter((b) => b.id !== bubble.id) }), 2600);
      return;
    }
    case 'error':
      return toast(msg.message, 'error');
    case 'pong':
      return;
  }
}

// Keep idle connections (and proxies) awake.
setInterval(() => {
  if (ws?.readyState === WebSocket.OPEN) send({ t: 'ping' });
}, 25_000);
