import { type FormEvent, useState } from 'react';
import { changeIdentity, toast, useNet } from '../lib/net';

export function AuthDialog({ mode: initial, onClose }: { mode: 'login' | 'register'; onClose: () => void }) {
  const { user } = useNet();
  const [mode, setMode] = useState(initial);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await changeIdentity(mode, { username, password });
      toast(mode === 'register' ? `Welcome to the club, ${u?.name}.` : `Welcome back, ${u?.name}.`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-scrim page-scrim" onMouseDown={onClose}>
      <form className="panel auth-panel" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>
            Create account
          </button>
          <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>
            Sign in
          </button>
        </div>
        {mode === 'register' ? (
          <p className="muted">
            {user?.guest
              ? `Your rounds as ${user.name} come with you. Accounts show up on the leaderboard.`
              : 'Pick a username to show on the leaderboard.'}
          </p>
        ) : (
          <p className="muted">Signing in switches this browser to your account.</p>
        )}
        <label>
          Username
          <input
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            maxLength={16}
            placeholder="3 to 16 letters, numbers or _"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            placeholder={mode === 'register' ? 'At least 6 characters' : ''}
          />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="row">
          <button className="btn gold big" disabled={busy || !username || !password}>
            {mode === 'register' ? 'Create account' : 'Sign in'}
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
