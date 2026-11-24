import type { ProfileInfo } from '@cardhub/protocol';
import { useEffect, useState } from 'react';
import { api, changeIdentity, toast, useNet } from '../lib/net';
import { navigate } from '../lib/router';
import { hueFor, initials } from '../tongits/Table';

const GAME_NAMES: Record<string, string> = { tongits: 'Tongits' };

export function Profile({ name }: { name: string }) {
  const { user } = useNet();
  const [p, setP] = useState<ProfileInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setP(null);
    setError(null);
    api
      .get<ProfileInfo>(`/api/profile/${encodeURIComponent(name)}`)
      .then(setP)
      .catch((e: Error) => setError(e.message));
  }, [name, user?.name]);

  if (error) return <div className="page narrow"><div className="form-error">{error}</div></div>;
  if (!p) return <div className="page narrow"><div className="spinner" /></div>;

  const isMe = user?.id === p.user.id;
  const logout = async () => {
    await changeIdentity('logout');
    toast('Signed out. You’re a guest again.');
    navigate({ page: 'home' });
  };

  return (
    <div className="page narrow">
      <div className="profile-head">
        <div className="avatar xl" style={{ ['--hue' as string]: hueFor(p.user.name) }}>
          {initials(p.user.name)}
        </div>
        <div>
          <div className="eyebrow">{p.user.guest ? 'Guest player' : 'Member'} since {new Date(p.joined).toLocaleDateString()}</div>
          <h1>{p.user.name}</h1>
        </div>
        {isMe && !p.user.guest && (
          <button className="btn ghost small push-right" onClick={logout}>
            Sign out
          </button>
        )}
      </div>

      {p.stats.length === 0 && <p className="empty-state">No rounds played yet.</p>}
      {p.stats.map((s) => (
        <div key={s.game} className="stat-block">
          <h2>{GAME_NAMES[s.game] ?? s.game}</h2>
          <div className="stat-grid">
            <Stat label="Rounds" value={s.rounds} />
            <Stat label="Wins" value={s.wins} sub={`${Math.round((s.wins / Math.max(1, s.rounds)) * 100)}% win rate`} />
            <Stat label="Tongits" value={s.tongits} sub="went out clean" />
            <Stat label="Draws won" value={s.fightsWon} sub="showdowns taken" />
            <Stat label="Burned" value={s.burned} sub="no meld at the end" />
            <Stat label="Points" value={s.points} signed />
          </div>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, sub, signed }: { label: string; value: number; sub?: string; signed?: boolean }) {
  return (
    <div className="stat">
      <div className={`stat-value ${signed ? (value > 0 ? 'pos' : value < 0 ? 'neg' : '') : ''}`}>
        {signed && value > 0 ? '+' : ''}
        {value}
      </div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
