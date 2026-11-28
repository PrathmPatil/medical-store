import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { homePathForRole } from '../lib/roles';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await login(username, password);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Login failed');
      return;
    }
    if (res.must_change_password) {
      navigate('/change-password', { replace: true });
      return;
    }
    navigate(homePathForRole(res.role || 'admin'), { replace: true });
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={onSubmit}>
        <div className="login-brand">
          <div className="brand-mark login-mark" aria-hidden>
            +
          </div>
          <div>
            <h1>MediCare Pharmacy</h1>
            <p className="hint">Platform Owner · Admin · Shop · Supplier · Delivery</p>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="field">
          <label>Username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
        </div>
        <div className="field">
          <label>Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <button className="btn" type="submit" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="muted login-footnote">
          First login with a seed account requires changing the password (min 8 characters).
          After 5 failed attempts, login is temporarily locked.
        </div>
      </form>
    </div>
  );
}
