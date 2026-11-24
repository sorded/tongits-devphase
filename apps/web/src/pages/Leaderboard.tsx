import type { LeaderboardEntry } from '@cardhub/protocol';
import { useEffect, useState } from 'react';
import { api, useNet } from '../lib/net';
import { href } from '../lib/router';

export function Leaderboard() {
  const { user } = useNet();
  const [rows, setRows] = useState<LeaderboardEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ entries: LeaderboardEntry[] }>('/api/leaderboard?game=tongits')
      .then((r) => setRows(r.entries))
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div className="page narrow">
      <div className="eyebrow">Tongits</div>
      <h1>Leaderboard</h1>
      <p className="muted">
        Ranked by total points won across all rounds. Only saved accounts are listed
        {user?.guest ? ', so save your progress to get on the board.' : '.'}
      </p>
      {error && <div className="form-error">{error}</div>}
      {!rows && !error && <div className="spinner" />}
      {rows && rows.length === 0 && <p className="empty-state">Nobody on the board yet. First seat is yours.</p>}
      {rows && rows.length > 0 && (
        <table className="board">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Points</th>
              <th>Wins</th>
              <th>Tongits</th>
              <th>Rounds</th>
              <th>Win rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.name} className={user?.name === r.name && !user.guest ? 'me' : ''}>
                <td className={`rank r${i + 1}`}>{i + 1}</td>
                <td>
                  <a href={href({ page: 'profile', name: r.name })}>{r.name}</a>
                </td>
                <td className={`num ${r.points > 0 ? 'pos' : r.points < 0 ? 'neg' : ''}`}>
                  {r.points > 0 ? '+' : ''}
                  {r.points}
                </td>
                <td className="num">{r.wins}</td>
                <td className="num">{r.tongits}</td>
                <td className="num">{r.rounds}</td>
                <td className="num">{Math.round((r.wins / r.rounds) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
