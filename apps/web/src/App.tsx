import { useEffect, useState } from 'react';
import { useNet } from './lib/net';
import { href, navigate, useRoute } from './lib/router';
import { isMuted, setMuted } from './lib/sound';
import { AuthDialog } from './pages/AuthDialog';
import { Home } from './pages/Home';
import { Leaderboard } from './pages/Leaderboard';
import { Profile } from './pages/Profile';
import { RoomPage } from './pages/RoomPage';
import { Rules } from './pages/Rules';

export const BRAND = 'Cardhub';

export function App() {
  const route = useRoute();
  const net = useNet();
  const [auth, setAuth] = useState<null | 'login' | 'register'>(null);

  // Whenever the server puts us at a table, follow it.
  useEffect(() => {
    if (net.room && !(route.page === 'room' && route.code === net.room.code)) {
      if (route.page === 'home' || route.page === 'room') navigate({ page: 'room', code: net.room.code }, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net.room?.code]);

  const atTable = route.page === 'room';
  return (
    <div className={`app ${atTable ? 'at-table' : ''}`}>
      <TopBar onAuth={setAuth} compact={atTable} />
      <main>
        {route.page === 'home' && <Home />}
        {route.page === 'room' && <RoomPage code={route.code} />}
        {route.page === 'leaderboard' && <Leaderboard />}
        {route.page === 'profile' && <Profile name={route.name} />}
        {route.page === 'rules' && <Rules />}
      </main>
      {auth && <AuthDialog mode={auth} onClose={() => setAuth(null)} />}
      {net.toast && (
        <div key={net.toast.id} className={`toast ${net.toast.tone}`} role="status">
          {net.toast.message}
        </div>
      )}
      {!net.online && net.user && <div className="offline-pill">Reconnecting…</div>}
    </div>
  );
}

function TopBar({ onAuth, compact }: { onAuth: (m: 'login' | 'register') => void; compact: boolean }) {
  const { user, room } = useNet();
  const [muted, setM] = useState(isMuted());
  return (
    <header className={`topbar ${compact ? 'compact' : ''}`}>
      <a className="brand" href={href({ page: 'home' })}>
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 40 40">
            <rect x="7" y="4" width="22" height="31" rx="3.5" transform="rotate(-12 18 20)" />
            <rect x="13" y="5" width="22" height="31" rx="3.5" transform="rotate(8 24 20)" />
          </svg>
        </span>
        <span className="brand-word">{BRAND}</span>
      </a>
      <nav>
        {room && (
          <a className="nav-table" href={href({ page: 'room', code: room.code })}>
            Your table <code>{room.code}</code>
          </a>
        )}
        <a href={href({ page: 'leaderboard' })}>Leaderboard</a>
        <a href={href({ page: 'rules' })}>How to play</a>
      </nav>
      <div className="topbar-right">
        <button
          className="icon-btn"
          onClick={() => {
            setMuted(!muted);
            setM(!muted);
          }}
          aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          title={muted ? 'Sound off' : 'Sound on'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 9h4l5-4v14l-5-4H4z" />
            {muted ? <path d="M16 9l5 6M21 9l-5 6" className="stroke" /> : <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" className="stroke" />}
          </svg>
        </button>
        {user && (
          <>
            <a className="user-chip" href={href({ page: 'profile', name: user.guest ? String(user.id) : user.name })}>
              <span className="user-name">{user.name}</span>
              {user.guest && <span className="tag">guest</span>}
            </a>
            {user.guest ? (
              <>
                <button className="btn ghost small" onClick={() => onAuth('login')}>
                  Sign in
                </button>
                <button className="btn gold small" onClick={() => onAuth('register')}>
                  Save progress
                </button>
              </>
            ) : null}
          </>
        )}
      </div>
    </header>
  );
}
