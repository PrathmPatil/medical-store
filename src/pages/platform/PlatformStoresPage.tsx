import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../../lib/api';

type Plan = { id: number; name: string; code: string };
type Store = {
  id: number;
  code: string;
  name: string;
  owner_name: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  status: string;
  plan_id: number | null;
  plan_name?: string;
  subscribed_until: string | null;
  credit_balance: number;
  login_username?: string | null;
  shop_code?: string | null;
  notes: string;
};

const blank = (): Omit<Store, 'id' | 'credit_balance' | 'plan_name' | 'login_username'> => ({
  code: '',
  name: '',
  owner_name: '',
  phone: '',
  email: '',
  city: '',
  address: '',
  status: 'trial',
  plan_id: null,
  subscribed_until: '',
  notes: '',
});

export default function PlatformStoresPage() {
  const [rows, setRows] = useState<Store[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [form, setForm] = useState(blank());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [creds, setCreds] = useState<{
    username: string;
    password: string;
    store?: string;
    shopCode?: string;
  } | null>(null);

  const load = async () => {
    setRows(await api<Store[]>('platform:stores:list'));
    setPlans(await api<Plan[]>('platform:plans:list', true));
  };

  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    setCreds(null);
    const payload = {
      ...form,
      plan_id: form.plan_id || null,
      subscribed_until: form.subscribed_until || null,
    };
    if (editingId) {
      const res = await api<{ ok: boolean; error?: string }>(
        'platform:stores:update',
        editingId,
        payload
      );
      if (!res.ok) {
        setMsg(res.error || 'Save failed');
        return;
      }
      setForm(blank());
      setEditingId(null);
      setMsg('Store updated');
      load();
      return;
    }

    const res = await api<{
      ok: boolean;
      error?: string;
      login_username?: string;
      login_password?: string;
      shop_code?: string;
      cloud_error?: string;
    }>('platform:stores:create', payload);
    if (!res.ok) {
      setMsg(res.error || 'Save failed');
      return;
    }
    if (res.login_username && res.login_password) {
      setCreds({
        username: res.login_username,
        password: res.login_password,
        store: form.name,
        shopCode: res.shop_code,
      });
      setMsg(
        res.shop_code
          ? `Store created. Give the medical owner login + shop code ${res.shop_code}.`
          : `Store created. Login ready for ${form.name}.${res.cloud_error ? ` Cloud note: ${res.cloud_error}` : ''}`
      );
    } else {
      setMsg('Store created');
    }
    setForm(blank());
    load();
  };

  const createLogin = async (s: Store) => {
    setCreds(null);
    const res = await api<{
      ok: boolean;
      error?: string;
      username?: string;
      password?: string;
    }>('platform:stores:provisionLogin', s.id);
    if (!res.ok) {
      setMsg(res.error || 'Could not create login');
      if (res.username) setMsg(`${res.error}`);
      return;
    }
    setCreds({
      username: res.username || '',
      password: res.password || '',
      store: s.name,
    });
    setMsg(`Login created for ${s.name} — share the one-time password; user must change it.`);
    load();
  };

  const resetPassword = async (s: Store) => {
    const res = await api<{
      ok: boolean;
      error?: string;
      username?: string;
      password?: string;
    }>('platform:stores:resetPassword', s.id);
    if (!res.ok) {
      setMsg(res.error || 'Reset failed');
      return;
    }
    setCreds({
      username: res.username || s.login_username || '',
      password: res.password || '',
      store: s.name,
    });
    setMsg(`Password reset for ${s.name} — share the one-time password only once.`);
  };

  const edit = (s: Store) => {
    setEditingId(s.id);
    setForm({
      code: s.code,
      name: s.name,
      owner_name: s.owner_name,
      phone: s.phone,
      email: s.email,
      city: s.city,
      address: s.address,
      status: s.status,
      plan_id: s.plan_id,
      subscribed_until: s.subscribed_until || '',
      notes: s.notes,
    });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Medical stores</h2>
          <p>Each store gets an Admin login so the pharmacy can open the shop console</p>
        </div>
      </div>

      {msg && <div className="badge ok">{msg}</div>}

      {creds && (
        <div className="card">
          <h3>Medical owner pack — {creds.store || 'Pharmacy'}</h3>
          <p className="muted">
            Give these details to the medical shop owner. On their desktop/phone they join with the
            shop code so only this shop’s data syncs to their counters.
          </p>
          <div className="grid grid-3" style={{ marginTop: '0.75rem' }}>
            <div className="field">
              <label>Username</label>
              <input readOnly value={creds.username} />
            </div>
            <div className="field">
              <label>Temporary password</label>
              <input readOnly value={creds.password} />
            </div>
            <div className="field">
              <label>Shop code (for counters)</label>
              <input readOnly value={creds.shopCode || 'Pending — register shop on their device'} />
            </div>
          </div>
        </div>
      )}

      <form className="card" onSubmit={onSubmit}>
        <h3>{editingId ? 'Edit store' : 'Register store'}</h3>
        <div className="grid grid-3">
          <div className="field">
            <label>Store code</label>
            <input
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              required
              placeholder="SHOP-001"
            />
          </div>
          <div className="field">
            <label>Store name</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              placeholder="Krishna Medical"
            />
          </div>
          <div className="field">
            <label>Owner name</label>
            <input
              value={form.owner_name}
              onChange={(e) => setForm({ ...form, owner_name: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Phone</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="field">
            <label>Email</label>
            <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="field">
            <label>City</label>
            <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </div>
          <div className="field">
            <label>Status</label>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="trial">Trial</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="churned">Churned</option>
            </select>
          </div>
          <div className="field">
            <label>Plan</label>
            <select
              value={form.plan_id ?? ''}
              onChange={(e) =>
                setForm({ ...form, plan_id: e.target.value ? Number(e.target.value) : null })
              }
            >
              <option value="">No plan</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Subscribed until</label>
            <input
              type="date"
              value={form.subscribed_until || ''}
              onChange={(e) => setForm({ ...form, subscribed_until: e.target.value })}
            />
          </div>
        </div>
        <div className="field">
          <label>Address / notes</label>
          <input
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Optional notes"
          />
        </div>
        <div className="btn-row">
          <button className="btn" type="submit">
            {editingId ? 'Update store' : 'Create store + login'}
          </button>
          {editingId && (
            <button
              className="btn secondary"
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(blank());
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="card">
        <h3>All stores</h3>
        {rows.length === 0 ? (
          <div className="empty-state">
            <strong>No stores yet</strong>
            <span>Register your first customer pharmacy above.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Store</th>
                  <th>Login</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Credit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td>{s.code}</td>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="muted compact">{s.owner_name || s.city || s.phone}</div>
                    </td>
                    <td>
                      {s.login_username ? (
                        <strong>{s.login_username}</strong>
                      ) : (
                        <span className="badge warn">No login</span>
                      )}
                    </td>
                    <td>{s.plan_name || '—'}</td>
                    <td>
                      <span
                        className={`badge ${
                          s.status === 'active' ? 'ok' : s.status === 'suspended' ? 'danger' : 'warn'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td>{formatMoney(s.credit_balance)}</td>
                    <td className="col-actions">
                      <div className="btn-row">
                        <button className="btn secondary" type="button" onClick={() => edit(s)}>
                          Edit
                        </button>
                        {!s.login_username ? (
                          <button className="btn" type="button" onClick={() => createLogin(s)}>
                            Create login
                          </button>
                        ) : (
                          <button
                            className="btn secondary"
                            type="button"
                            onClick={() => resetPassword(s)}
                          >
                            Reset password
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
