import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { homePathForRole } from '../lib/roles';
import {
  APP_BRAND,
  APP_TAGLINE,
  PRIVACY_NOTICE_TEXT,
  PRIVACY_NOTICE_VERSION,
} from '../lib/privacy';

const CONSENT_KEY = 'pharmacounter_privacy_consent_v1';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [showNotice, setShowNotice] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CONSENT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { version?: string };
        if (parsed.version === PRIVACY_NOTICE_VERSION) setConsent(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!consent) {
      setError('Accept the privacy notice (DPDP / IT Act) to continue.');
      setShowNotice(true);
      return;
    }
    setBusy(true);
    setError('');
    setWarning('');
    const res = await login(username, password);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Login failed');
      if (res.warning) setWarning(res.warning);
      return;
    }
    try {
      localStorage.setItem(
        CONSENT_KEY,
        JSON.stringify({
          version: PRIVACY_NOTICE_VERSION,
          accepted_at: new Date().toISOString(),
          username: username.trim(),
        })
      );
    } catch {
      /* ignore */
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
            <h1>{APP_BRAND}</h1>
            <p className="hint">{APP_TAGLINE}</p>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        {warning && warning !== error && (
          <div className="muted login-footnote">{warning}</div>
        )}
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
        <label className="muted" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            style={{ marginTop: 4 }}
          />
          <span>
            I accept the privacy notice under India DPDP Act 2023 / IT Act 2000.{' '}
            <button type="button" className="linkish" onClick={() => setShowNotice((v) => !v)}>
              {showNotice ? 'Hide' : 'Read'}
            </button>
          </span>
        </label>
        {showNotice && (
          <pre className="muted login-footnote" style={{ whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto' }}>
            {PRIVACY_NOTICE_TEXT}
          </pre>
        )}
        <button className="btn" type="submit" disabled={busy || !consent} style={{ width: '100%' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
