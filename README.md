# Cardhub

A classy-casino card room for the browser. **Tongits** is playable now. **Blackjack** is in progress on the `blackjack` branch (incomplete: still being tested). Pusoy, Lucky 9 and Texas Hold'em are next.

- Play against house bots (easy, normal, sharp) or with friends using a 5-letter room code
- Blackjack (work in progress) seats 1–5 players against the dealer; deal alone and let friends sit down between hands
- The server is authoritative: your browser only ever receives your own hand
- Guest play out of the box; save progress with an account to appear on the leaderboard
- Profiles with per-game stats, emotes, a turn clock for multiplayer, and reconnecting to your seat
- Just for fun: no betting, nothing to buy

## Project layout

```
packages/engine     Game rules, meld logic, bots (pure TypeScript, no I/O)
packages/protocol   Message types shared by server and browser
apps/server         HTTP + WebSocket server, rooms, accounts (SQLite via sql.js)
apps/web            React client (Vite)
```

## Development

Requires Node.js 20 or newer.

```bash
npm install
npm run dev        # API on :3000, web client on http://localhost:5173
npm test           # engine + server tests
npm run typecheck
```

## Production

```bash
npm ci
npm run build      # builds apps/web/dist and apps/server/dist/index.js
npm start          # serves the site and the WebSocket on PORT (default 3000)
```

The server bundle is self-contained and uses no native modules, so it runs anywhere Node does.

| Variable        | Default                                | Purpose                                         |
| --------------- | -------------------------------------- | ----------------------------------------------- |
| `PORT`          | `3000`                                 | Port to listen on                               |
| `HOST`          | `0.0.0.0`                              | Interface to bind                               |
| `DB_FILE`       | `apps/server/data/cardhub.sqlite`      | Where accounts and stats are stored             |
| `WEB_DIST`      | `apps/web/dist`                        | Built client to serve                           |
| `COOKIE_SECURE` | unset                                  | Set to `1` when the site is served over HTTPS   |

If the site sits behind a reverse proxy (nginx, Apache), make sure it forwards WebSocket upgrades on `/ws`.

Back up the `DB_FILE`: it holds every account and stat.
