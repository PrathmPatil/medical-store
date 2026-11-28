import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { homePathForRole } from '../lib/roles';

export default function ForcePasswordPage() {
  const { user, refreshSession, logout } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (next.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (next !== confirm) {
      setError('New passwords do not match');
      return;
    }
    setBusy(true);
    const res = await api<{ ok: boolean; error?: string }>('auth:changePassword', {
      current,
      next,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Could not update password');
      return;
    }
    await refreshSession();
    navigate(homePathForRole(user?.role || 'admin'), { replace: true });
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={onSubmit}>
        <h1>Change password</h1>
        <p className="hint">
          Default or reset passwords must be changed before you can use the app.
          {user?.username ? ` Signed in as ${user.username}.` : ''}
        </p>
        {error && <div className="error">{error}</div>}
        <div className="field">
          <label>Current password</label>
          <input
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
            autoFocus
          />
        </div>
        <div className="field">
          <label>New password (min 8 characters)</label>
          <input
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <div className="field">
          <label>Confirm new password</label>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <button className="btn" type="submit" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Saving…' : 'Save and continue'}
        </button>
        <button
          className="btn secondary"
          type="button"
          style={{ width: '100%', marginTop: '0.5rem' }}
          onClick={async () => {
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          Sign out
        </button>
      </form>
    </div>
  );
}
