import { type BotLevel, parseCards } from '@cardhub/engine';
import { GAMES, type GameId, isGameId } from '@cardhub/protocol';
import { type FormEvent, useState } from 'react';
import { changeIdentity, send, toast, useNet } from '../lib/net';
import { href, navigate } from '../lib/router';
import { CardView, SuitIcon } from '../ui/Card';

const HERO_FAN = parseCards('7H 8H 9H QS QD QC');

const LEVELS: { id: BotLevel; label: string; blurb: string }[] = [
  { id: 'easy', label: 'Easy', blurb: 'Friendly. Forgets to meld.' },
  { id: 'normal', label: 'Normal', blurb: 'Plays it straight.' },
  { id: 'sharp', label: 'Sharp', blurb: 'Counts cards. Calls Draw.' },
];

const COMING = [
  { name: 'Pusoy', note: '13 cards, three hands', suit: 3 },
  { name: 'Lucky 9', note: 'Closest to nine', suit: 1 },
  { name: 'Hold’em', note: 'Two down, five up', suit: 2 },
];

/** What each game's play area says. */
const FEATURE: Record<GameId, { blurb: string; quick: string; private: string }> = {
  tongits: {
    blurb:
      'Three players, one deck. Meld sets and runs, lay off on your rivals, and empty your hand or call Draw with the lowest count.',
    quick: 'You and two house bots. Starts right away, no clock.',
    private: 'Get a room code to share. Fill empty seats with friends or bots.',
  },
  blackjack: {
    blurb:
      'Up to five players against the house. Six decks, dealer stands on all 17s, blackjack pays 3 to 2. Double, split, insure or surrender.',
    quick: 'Just you and the dealer. Starts right away, no clock.',
    private: 'Get a room code to share. Deal alone or with friends; people sit down between hands, and you can add bots.',
  },
};

/** The game picked on the home page and the rules page, remembered between visits. */
export function useGamePick() {
  const [game, setGame] = useState<GameId>(() => {
    try {
      const g = localStorage.getItem('ch_game');
      return isGameId(g) ? g : 'tongits';
    } catch {
      return 'tongits';
    }
  });
  const pick = (g: GameId) => {
    setGame(g);
    try {
      localStorage.setItem('ch_game', g);
    } catch {
      /* private mode: just don't remember */
    }
  };
  return [game, pick] as const;
}

export function GameTabs({ game, onPick }: { game: GameId; onPick: (g: GameId) => void }) {
  return (
    <div className="game-tabs" role="tablist" aria-label="Game">
      {(Object.keys(GAMES) as GameId[]).map((g) => (
        <button key={g} role="tab" aria-selected={game === g} className={game === g ? 'on' : ''} onClick={() => onPick(g)}>
          <SuitIcon suit={g === 'tongits' ? 2 : 3} className={`tab-suit ${g === 'tongits' ? 'red' : ''}`} />
          {GAMES[g].name}
        </button>
      ))}
    </div>
  );
}

export function Home() {
  const { user, room } = useNet();
  const [game, setGame] = useGamePick();
  const [level, setLevel] = useState<BotLevel>('normal');
  const [code, setCode] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const feature = FEATURE[game];

  const quickPlay = () =>
    send(
      game === 'tongits'
        ? { t: 'createRoom', game, bots: [level, level] }
        : { t: 'createRoom', game, bots: [] },
    );
  const privateTable = () => send({ t: 'createRoom', game });
  const join = (e: FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c.length < 4) return toast('Room codes are 5 characters.', 'error');
    navigate({ page: 'room', code: c });
  };
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await changeIdentity('name', { name: newName });
      setRenaming(false);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">Tonight’s table is open</div>
          <h1>
            Pull up a chair.
            <br />
            <em>Deal’s on us.</em>
          </h1>
          <p className="lede">
            Tongits and Blackjack with friends by room code, or against the house. Just for fun: no chips to buy, no
            money on the felt. Bragging rights only.
          </p>
          {user?.guest && (
            <div className="guest-line">
              Playing as <strong>{user.name}</strong>
              {renaming ? (
                <form onSubmit={rename} className="inline-form">
                  <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={20} placeholder="New name" />
                  <button className="btn small gold">Save</button>
                  <button type="button" className="btn small ghost" onClick={() => setRenaming(false)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <button className="link" onClick={() => (setNewName(user.name), setRenaming(true))}>
                  change name
                </button>
              )}
            </div>
          )}
        </div>
        <div className="hero-art" aria-hidden="true">
          {HERO_FAN.map((c, i) => (
            <div key={c} className="hero-card" style={{ ['--i' as string]: i - (HERO_FAN.length - 1) / 2 }}>
              <CardView card={c} faceUp />
            </div>
          ))}
          <div className="hero-card back-card" style={{ ['--i' as string]: 3.4 }}>
            <CardView card={null} faceUp={false} />
          </div>
        </div>
      </section>

      <section className="game-feature">
        <div className="feature-head">
          <div>
            <div className="eyebrow">Now dealing</div>
            <GameTabs game={game} onPick={setGame} />
            <h2>{GAMES[game].name}</h2>
            <p className="muted">
              {feature.blurb} <a href={href({ page: 'rules' })}>Learn the rules</a>
            </p>
          </div>
          {room && (
            <a className="btn gold" href={href({ page: 'room', code: room.code })}>
              Back to your table · {room.code}
            </a>
          )}
        </div>

        <div className="play-grid">
          <div className="play-card primary">
            <h3>Quick game</h3>
            <p className="muted">{feature.quick}</p>
            {game === 'tongits' && (
              <div className="level-pick" role="radiogroup" aria-label="Bot difficulty">
                {LEVELS.map((l) => (
                  <button
                    key={l.id}
                    role="radio"
                    aria-checked={level === l.id}
                    className={level === l.id ? 'on' : ''}
                    onClick={() => setLevel(l.id)}
                  >
                    <strong>{l.label}</strong>
                    <span>{l.blurb}</span>
                  </button>
                ))}
              </div>
            )}
            <button className="btn gold big" onClick={quickPlay}>
              Deal me in
            </button>
          </div>

          <div className="play-card">
            <h3>Private table</h3>
            <p className="muted">{feature.private}</p>
            <button className="btn big" onClick={privateTable}>
              Open a table
            </button>
          </div>

          <form className="play-card" onSubmit={join}>
            <h3>Join a friend</h3>
            <p className="muted">Got a code? Punch it in.</p>
            <input
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))}
              placeholder="ABCDE"
              aria-label="Room code"
            />
            <button className="btn big" disabled={code.length < 5}>
              Take a seat
            </button>
          </form>
        </div>
      </section>

      <section className="coming">
        <div className="eyebrow">Coming to the floor</div>
        <div className="coming-row">
          {COMING.map((g) => (
            <div key={g.name} className="coming-tile">
              <SuitIcon suit={g.suit} className={`coming-suit ${g.suit === 1 || g.suit === 2 ? 'red' : ''}`} />
              <strong>{g.name}</strong>
              <span>{g.note}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
