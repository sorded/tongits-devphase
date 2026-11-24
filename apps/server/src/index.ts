import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { AccountError, Accounts } from './accounts.js';
import { Db } from './db.js';
import { type Conn, Hub } from './hub.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Works both from src/ (dev, via tsx) and dist/ (built bundle).
const appRoot = path.resolve(here, '..');
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_FILE = process.env.DB_FILE ?? path.join(appRoot, 'data', 'cardhub.sqlite');
const WEB_DIST = process.env.WEB_DIST ?? path.resolve(appRoot, '..', 'web', 'dist');
/** Set COOKIE_SECURE=1 when served over HTTPS. */
const SECURE = process.env.COOKIE_SECURE === '1';
const COOKIE = 'ch_session';

const db = await Db.open(DATA_FILE);
const accounts = new Accounts(db);
const hub = new Hub({ recordRound: (r) => accounts.recordRound(r) });
setInterval(() => hub.sweep(), 60_000).unref();

// ───────────────────────────── helpers ─────────────────────────────

function cookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(res: http.ServerResponse, token: string | null) {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', ...(SECURE ? ['Secure'] : [])];
  res.setHeader(
    'Set-Cookie',
    token
      ? `${COOKIE}=${token}; Max-Age=${60 * 60 * 24 * 60}; ${attrs.join('; ')}`
      : `${COOKIE}=; Max-Age=0; ${attrs.join('; ')}`,
  );
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 10_000) throw new AccountError('Request too large.');
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return typeof v === 'object' && v !== null ? v : {};
  } catch {
    throw new AccountError('Malformed request.');
  }
}

/** Login/register attempts per IP, to slow down password guessing. */
const attempts = new Map<string, { start: number; count: number }>();
function tooManyAttempts(ip: string): boolean {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now - a.start > 15 * 60_000) {
    attempts.set(ip, { start: now, count: 1 });
    return false;
  }
  return ++a.count > 20;
}

// ───────────────────────────── API ─────────────────────────────

async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const token = cookies(req)[COOKIE];
  const me = accounts.userForToken(token);
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/session') {
    if (me) return json(res, 200, { user: me });
    const guest = accounts.createGuest();
    setSessionCookie(res, accounts.createSession(guest.id));
    return json(res, 200, { user: guest });
  }

  if (route === 'POST /api/register' || route === 'POST /api/login') {
    if (tooManyAttempts(req.socket.remoteAddress ?? '?')) {
      return json(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
    }
    const body = await readJson(req);
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const user =
      route === 'POST /api/register'
        ? accounts.register(me?.guest ? me.id : null, username, password)
        : accounts.login(username, password);
    if (token) accounts.endSession(token);
    setSessionCookie(res, accounts.createSession(user.id));
    hub.userChanged(user);
    return json(res, 200, { user });
  }

  if (route === 'POST /api/logout') {
    if (token) accounts.endSession(token);
    setSessionCookie(res, null);
    return json(res, 200, { ok: true });
  }

  if (route === 'POST /api/name') {
    if (!me) return json(res, 401, { error: 'Not signed in.' });
    if (!me.guest) return json(res, 400, { error: 'Account names are your username.' });
    const body = await readJson(req);
    const user = accounts.rename(me.id, String(body.name ?? ''));
    hub.userChanged(user);
    return json(res, 200, { user });
  }

  if (route === 'GET /api/leaderboard') {
    return json(res, 200, { entries: accounts.leaderboard(url.searchParams.get('game') ?? 'tongits') });
  }

  const profile = /^GET \/api\/profile\/([^/]+)$/.exec(route);
  if (profile) {
    const p = accounts.profile(decodeURIComponent(profile[1]!));
    return p ? json(res, 200, p) : json(res, 404, { error: 'No such player.' });
  }

  return json(res, 404, { error: 'Not found.' });
}

// ───────────────────────────── static files ─────────────────────────────

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
};

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  if (!fs.existsSync(WEB_DIST)) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('Web client not built yet. Run `npm run build`, or use `npm run dev` for development.');
  }
  const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  let file = path.join(WEB_DIST, rel);
  if (!file.startsWith(WEB_DIST + path.sep) ||!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(WEB_DIST, 'index.html'); // SPA fallback
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ───────────────────────────── server ─────────────────────────────

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url);
    res.writeHead(405).end();
  } catch (e) {
    if (e instanceof AccountError) return json(res, 400, { error: e.message });
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'Server error.' });
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://local');
  const user = url.pathname === '/ws' ? accounts.userForToken(cookies(req)[COOKIE]) : null;
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn: Conn = {
      user,
      send: (msg) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    let alive = true;
    ws.on('pong', () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 30_000);
    ws.on('message', (data) => hub.handle(conn, data.toString()));
    ws.on('close', () => {
      clearInterval(heartbeat);
      hub.disconnect(conn);
    });
    hub.connect(conn);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Cardhub listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    db.saveNow();
    process.exit(0);
  });
}
