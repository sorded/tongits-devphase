# Project notes

Running log of decisions and playtest feedback, kept so anyone picking the project up (including future AI-assisted sessions) has the full context.

## Vision

- A card-game hub with a classy-casino look that is still vibrant and highly interactive. Generic, template-looking UI is explicitly unwanted.
- Games, in order: **Tongits** (done), **Blackjack** (in progress, incomplete), then Pusoy (13-card), Lucky 9, Texas Hold'em.
- Online multiplayer by room code, plus bots. Real accounts with profiles, stats and leaderboards; later friends/invites, emotes, achievements and cosmetics.
- Just for fun: no gambling, nothing purchasable.
- Desktop first. Hosted on a school server that can run Node.js.

## Technical decisions

| Decision | Why |
| --- | --- |
| npm workspaces: `packages/engine`, `packages/protocol`, `apps/server`, `apps/web` | Rules are pure and shared; every game implements the `GameModule` interface (`packages/engine/src/core.ts`), so new games are new modules, not new plumbing. |
| Server-authoritative play, per-seat views | Browsers only ever receive their own hand. Tests check that no other player's cards leak before the round ends. |
| SQLite through **sql.js** (WebAssembly), not better-sqlite3 | better-sqlite3 segfaulted on Node 22.6, and a native module is risky on a school server. The bundled server has no native parts. |
| One self-contained server bundle (esbuild) + static Vite build | Deploy = `npm ci && npm run build && npm start`. |
| Guests by default, "Save progress" upgrades a guest into an account | Zero-friction first game; stats carry over. Only accounts appear on the leaderboard. |
| Card table drawn on a fixed 1600×900 stage scaled to the window | Every card is one absolutely positioned sprite keyed by identity, so moves are CSS transform transitions. |
| No AI attribution in commits, PRs, README or package metadata | Owner's explicit instruction. |

## Tongits house rules (Tongits Go style)

These apply to Tongits only, not to future games.

- 3 players, 52 cards. The dealer gets 13 cards and skips the first draw; the others get 12. The round's winner deals next.
- Melds: sets of 3–4 of a rank; runs of 3+ in one suit, ace low only.
- **Draw** from the stock, or take the top discard only by melding it immediately.
- **Sapaw**: lay off onto any exposed meld, yours or a rival's. Laying off on someone's meld blocks them from calling Draw on their next turn.
- **You can't discard a card that fits any exposed meld** (sets and runs); it must be laid off. If every card fits, the discard is allowed so a turn never gets stuck.
- **Scoring at round end counts loose cards only.** Melds still held in hand are worth 0. You are *burned* if you never laid a meld down.
- **Special sets (house rule)**: holding four of a kind, or a same-suit run of 5+ (ace low, so 10-J-Q-K-A doesn't count), in hand keeps you from being burned: you can win at stock-out, skip the burned penalty, and fight a Draw call (you aren't auto-folded). It is never shown to other players; `PlayerView.exposed` stays false. Calling Draw still needs an exposed meld. See `hasSpecialSet` / `safeFromBurn`.
- **Tongits = no unmatched cards left in hand.** You can go out with the Tongits! button (when everything but at most one card is in melds), by dropping your last loose card while holding only melds, or by melding/laying off down to all-melds. Melds are laid down for you. A last card that fits a table meld is laid off instead of thrown.
- **Call Draw** needs an exposed meld. Rivals with exposed melds (or a special set in hand) fight or fold; the lowest hand among caller and fighters wins. Ties go against the caller: a fighter who ties the caller wins, and between tied fighters (including a three-way tie) the player right after the caller wins. Folded players never count.
- **Stock runs out**: the lowest non-burned hand wins.
- Points (just for fun): base 1, +2 Tongits bonus, +1 burned, +1 for losing a Draw fight.
- **Clock (multiplayer only)**: 30 s per turn. On timeout the game draws if needed, then throws the highest-value loose card (melded and must-lay-off cards are protected; ties go to the higher rank). The player is not marked away. A Draw-call answer gets 20 s, then auto-folds. Solo games vs bots have no clock. Disconnected players are auto-played by a bot until they return.

## Adding a game

- `packages/protocol` `GAMES` lists each game's seats, how many filled seats it needs to deal (`minToStart`), whether people can sit down between rounds, and whether a leaver's seat goes to a bot.
- `apps/server/src/games.ts` has one `GameDef` per game: how to deal a round (`newRound`, which gets the previous state so a shoe can carry over), bot and timeout moves, the clock, and the round outcome (score deltas, next dealer, stats to record or null). `Room` drives every game through it.
- The web client picks the table component from `room.game`; shared table pieces (stage scaling, sprites, turn banner, avatars) live in `apps/web/src/ui/table-kit.tsx` and `ui/stage.ts`.

## Blackjack status: incomplete

Blackjack lives on the `blackjack` branch and is **not finished**; it is not on `main`. As of the first playtest (2026-11-30):

- **Needs more playtesting**, especially splits, insurance and multi-player tables over the tunnel.
- **Features missing**: Blackjack stats and a Blackjack leaderboard tab, plus more still to be listed by the owner.
- **Bugs found** in testing, to be written down here once the owner lists them.

## Blackjack house rules

- 1–5 players against the house dealer; the host can deal alone, and anyone can take an open seat at any time (dealt in from the next hand). Leavers' seats empty (their current hand stands). Bots play basic strategy; Quick game is you alone vs the dealer.
- Six decks with unique card ids (`id % 52` is the face); reshuffled before a hand once 75% has been dealt.
- Dealer stands on all 17s, peeks under an ace or ten. Blackjack pays 3:2.
- Double on any first two cards; double after split allowed. Split equal values up to 4 hands; aces once, one card each; 21 on a split hand isn't blackjack. Late surrender, first two cards only, not after a split. Insurance (½ point, pays 2:1) offered on a dealer ace before the peek.
- Fixed 1-point hands, no betting: win +1, blackjack +1.5, double ±2, surrender −½. Turns go one at a time in seat order; 30 s per hand (15 s for insurance) with 2+ humans; timeout = stand / no insurance. No stats recorded yet.

## Tongits table UI

- **Hand**: drag loose cards into any order. One **Sort** button toggles A→K / grouped by suit.
- **Groups**: melds in hand sit in a teal tray labelled "SET · 0 PTS" / "RUN · 0 PTS". Auto-group (toggle) finds them after the deal and every draw. **Group** groups a selected meld; ✕ ungroups.
  - Clicking any card of a group selects the whole group. Clicking the label is *not* the interaction.
  - Dragging a card out of a tray pulls it loose; a group that's no longer a meld breaks up.
- **Blocked discards** wear a teal SAPAW tag (loose cards only).
- **Dock** (bottom right): points if the round ended now (loose cards only) and how many cards are safe in melds; Call Draw / Meld / Discard; a glowing **Tongits!** button when you can go out.
- **Discard pile**: "View all (N)" under the pile opens a viewer listing every card, oldest to newest, with the top card marked.
- Emotes, seat plates with turn clock, dealer chip, open / no-meld / blocked tags, round results with revealed hands (held melds outlined as free).

## Playtest feedback log

### Round 1 (2026-11-24)
1. Let me sort my hand by hand, plus an auto sort (ascending) and a suit sort like Tongits Go. → Drag to reorder plus one toggling Sort button.
2. Grouped cards still count as points. → Melds held in hand score 0 at round end.
3. You can't drop a card that can be added to a meld (Tongits Go rule). → Enforced server-side for any exposed meld.
4. Need a 30 s timer; on timeout drop the largest card, unless it's grouped. → Multiplayer only; keep auto-discarding rather than handing the seat to a bot; Draw answers keep 20 s and fold.

### Round 2
5. "Grouped" means visibly grouped. → Auto-group melds in hand plus a manual Group feature (the owner asked for both, like Tongits Go).
6. A hand of melds plus one card should have been Tongits when the last card was dropped, but wasn't. → Tongits when no unmatched cards remain; Tongits! button; auto-Tongits on the last drop.

### Round 3
7. Clicking a set should select the actual set, not each card, and not by clicking the word "set". → Click any grouped card to toggle the whole group; drag a card out to use it alone.
8. I should be able to see the discard pile. → "View all (N)" viewer, just the cards.

## Not done yet

- Achievements, cosmetics, friends/invites, match history.
- The next games: Pusoy, Lucky 9, Texas Hold'em.
- Blackjack stats and a Blackjack leaderboard tab.
- Mobile layout (desktop first for now).
