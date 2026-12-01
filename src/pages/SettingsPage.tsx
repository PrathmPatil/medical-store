import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import Modal, { useFormState } from '../components/Modal';
import { validateUser } from '../lib/formRules';
import { canAccessDeviceSettings, canManageSettings, normalizeRole, roleLabel } from '../lib/roles';

type UserRow = {
  id: number;
  username: string;
  full_name: string;
  role: string;
  active: number;
  supplier_id?: number | null;
  supplier_name?: string;
};

type Supplier = { id: number; name: string };

type CloudStatus = {
  tenant?: {
    organization_code?: string;
    organization_name?: string;
    shop_code?: string;
    sync_enabled?: number;
    api_base_url?: string;
    device_id?: string;
    cloud_organization_id?: string;
    last_pull_cursor?: number;
  };
  pendingOutbox: number;
  flags: Array<{ feature_key: string; enabled: number }>;
  runtime?: {
    mode?: string;
    messagingActive?: boolean;
    pendingOutbox?: number;
    pendingAudit?: number;
    pendingChat?: number;
  };
};

export default function SettingsPage() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [users, setUsers] = useState<UserRow[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [msg, setMsg] = useState('');
  const [audit, setAudit] = useState<
    { id: number; actor_username?: string; action: string; entity?: string; detail?: string; occurred_at: string }[]
  >([]);
  const [cloud, setCloud] = useState<CloudStatus | null>(null);
  const [cloudForm, setCloudForm] = useState({
    sync_enabled: false,
  });
  const [shopCode, setShopCode] = useState('');
  const [userOpen, setUserOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const { form, set, setForm } = useFormState({
    username: '',
    password: '',
    full_name: '',
    role: 'shop',
    active: 1,
    supplier_id: 0,
  });
  const [pwd, setPwd] = useState({ current: '', next: '' });

  const load = async () => {
    try {
      setSettings(await api('settings:getAll'));
    } catch {
      setSettings({});
    }
    if (canManageSettings(user?.role)) {
      try {
        setUsers(await api('users:list'));
      } catch {
        setUsers([]);
      }
      try {
        setSuppliers(await api('suppliers:list'));
      } catch {
        setSuppliers([]);
      }
      try {
        setAudit(await api('audit:list', 50));
      } catch {
        setAudit([]);
      }
    }
    try {
      const status = await api<CloudStatus>('cloud:getStatus');
      setCloud(status);
      setCloudForm({
        sync_enabled: !!status.tenant?.sync_enabled,
      });
    } catch {
      setCloud(null);
    }
  };

  useEffect(() => {
    load();
  }, [user?.role]);

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const payload = { ...settings };
    // Masked key from getAll — only send a replace if the admin typed a new value
    if (payload.ocr_api_key?.startsWith('••••')) {
      payload.ocr_api_key = '__SECRET_UNCHANGED__';
    }
    await api('settings:update', payload);
    setMsg('Shop settings saved (OCR key encrypted at rest)');
    load();
  };

  const saveUser = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateUser({
      isNew: !editingUser,
      username: String(form.username),
      full_name: String(form.full_name),
      password: String(form.password || ''),
      role: String(form.role),
      supplier_id: form.role === 'supplier' ? Number(form.supplier_id) || null : null,
    });
    if (!check.ok) {
      setMsg(check.errors[0]);
      return;
    }

    const payload = {
      full_name: form.full_name,
      role: form.role,
      active: Number(form.active),
      password: form.password || undefined,
      supplier_id: form.role === 'supplier' ? Number(form.supplier_id) : null,
    };

    if (editingUser) {
      const res = await api<{ ok: boolean; error?: string }>('users:update', {
        id: editingUser.id,
        ...payload,
      });
      if (!res.ok) {
        setMsg(res.error || 'Update failed');
        return;
      }
    } else {
      const createdUser = String(form.username).trim();
      const createdPass = String(form.password);
      const createdRole = roleLabel(String(form.role));
      const res = await api<{ ok: boolean; error?: string }>('users:create', {
        username: createdUser,
        password: createdPass,
        full_name: String(form.full_name),
        role: String(form.role),
        supplier_id: form.role === 'supplier' ? Number(form.supplier_id) : null,
      });
      if (!res.ok) {
        setMsg(res.error || 'Create failed');
        return;
      }
      const code = cloud?.tenant?.shop_code || 'your shop code';
      setMsg(
        `Counter login ready — ${createdUser} / ${createdPass} (${createdRole}). On that device: Settings → Join shop with ${code}, then sign in.`
      );
      setUserOpen(false);
      load();
      return;
    }
    setUserOpen(false);
    setMsg('User saved');
    load();
  };

  const isAdmin = canManageSettings(user?.role);
  const canDevice = canAccessDeviceSettings(user?.role);

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string }>('auth:changePassword', pwd);
    setMsg(res.ok ? 'Password updated' : res.error || 'Failed');
    if (res.ok) setPwd({ current: '', next: '' });
  };

  if (!canDevice) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h2>Settings</h2>
            <p>No settings for this role</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Settings</h2>
          <p>
            {isAdmin
              ? 'Shop profile, counter logins, shop code, and sync'
              : 'Join this medical shop with the owner shop code and sync'}
          </p>
        </div>
      </div>

      {msg && (
        <div className="badge ok">
          {msg}
        </div>
      )}

      <div className="grid grid-2">
        {isAdmin ? (
        <form className="card" onSubmit={saveSettings}>
          <h3>Shop profile</h3>
          {[
            ['shop_name', 'Shop name'],
            ['shop_address', 'Address'],
            ['shop_phone', 'Phone'],
            ['shop_whatsapp', 'Shop WhatsApp (for supplier replies)'],
            ['shop_gstin', 'GSTIN'],
            ['tax_percent', 'Default tax %'],
            ['invoice_prefix', 'Invoice prefix'],
            ['credit_prefix', 'Credit note prefix'],
            ['purchase_prefix', 'Purchase prefix'],
            ['expiry_alert_days', 'Expiry alert days'],
            ['return_quarantine', 'Quarantine returned stock (1=yes, 0=restock)'],
            ['ocr_api_base_url', 'OCR API base URL (OpenAI-compatible)'],
            ['ocr_api_key', 'OCR API key (encrypted; paste new to replace, clear to remove)'],
            ['ocr_model', 'OCR vision model'],
            ['sync_api_token', 'Cloud sync API token (Bearer)'],
            ['sync_device_secret', 'Cloud sync device secret'],
          ].map(([key, label]) => (
            <div className="field" key={key}>
              <label>{label}</label>
              <input
                type={
                  key === 'ocr_api_key' || key === 'sync_api_token' || key === 'sync_device_secret'
                    ? 'password'
                    : 'text'
                }
                autoComplete={
                  key === 'ocr_api_key' || key === 'sync_api_token' || key === 'sync_device_secret'
                    ? 'off'
                    : undefined
                }
                placeholder={
                  key === 'ocr_api_key' && settings[key]?.startsWith('••••')
                    ? 'Key saved (encrypted) — paste a new key only to replace'
                    : undefined
                }
                value={settings[key] || ''}
                onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                onFocus={() => {
                  if (key === 'ocr_api_key' && settings.ocr_api_key?.startsWith('••••')) {
                    setSettings({ ...settings, ocr_api_key: '' });
                  }
                }}
              />
            </div>
          ))}
          <button className="btn" type="submit">
            Save settings
          </button>
        </form>
        ) : (
          <div className="card">
            <h3>Counter / delivery device</h3>
            <p className="muted">
              Ask the medical owner for their shop code, join below, then keep sync enabled so this
              device only sees that shop’s data.
            </p>
          </div>
        )}

        <div>
          <form className="card" onSubmit={changePassword}>
            <h3>Change my password</h3>
            <p className="muted">Signed in as {user?.username}</p>
            <div className="field">
              <label>Current password</label>
              <input
                type="password"
                value={pwd.current}
                onChange={(e) => setPwd({ ...pwd, current: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label>New password</label>
              <input
                type="password"
                value={pwd.next}
                onChange={(e) => setPwd({ ...pwd, next: e.target.value })}
                required
              />
            </div>
            <button className="btn" type="submit">
              Update password
            </button>
          </form>

          {canDevice && (
            <div className="card">
              <h3>1) Connect this shop to the server</h3>
              <p className="muted">
                One server holds every medical owner, their shop counters, and delivery status.
                Only devices that register or join this shop code can sync this medical data.
              </p>
              {cloud?.tenant?.shop_code ? (
                <div className="shop-code-box">
                  <div className="muted">Your shop code</div>
                  <div className="shop-code-value">{cloud.tenant.shop_code}</div>
                  <p className="muted compact">Give this code to every counter and delivery login.</p>
                </div>
              ) : (
                <p className="muted">Not linked yet — register (owner) or join with a shop code.</p>
              )}
              {isAdmin && (
              <div className="btn-row">
                <button
                  className="btn"
                  type="button"
                  onClick={async () => {
                    const res = await api<{ ok: boolean; error?: string; shopCode?: string }>('cloud:registerShop');
                    setMsg(res.ok ? `Shop registered. Code ${res.shopCode}` : res.error || 'Register failed');
                    load();
                  }}
                >
                  Register this medical shop
                </button>
              </div>
              )}
              <div className="field">
                <label>{isAdmin ? 'Or join with a shop code from application owner' : 'Join with medical owner shop code'}</label>
                <input value={shopCode} onChange={(e) => setShopCode(e.target.value.toUpperCase())} placeholder="AB12CD" />
              </div>
              <div className="btn-row">
                <button
                  className="btn secondary"
                  type="button"
                  onClick={async () => {
                    const res = await api<{ ok: boolean; error?: string }>('cloud:joinShop', shopCode.trim());
                    setMsg(res.ok ? 'Joined the medical shop' : res.error || 'Join failed');
                    load();
                  }}
                >
                  Join shop
                </button>
              </div>
              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    checked={cloudForm.sync_enabled}
                    onChange={(e) => setCloudForm({ ...cloudForm, sync_enabled: e.target.checked })}
                  />{' '}
                  Enable cloud sync
                </label>
              </div>
              <p className="muted compact">
                Mode: {cloud?.runtime?.mode ?? '—'}
                {cloud?.runtime?.messagingActive ? ' · Messaging on' : ''}
                {' · '}Pending: {cloud?.runtime?.pendingOutbox ?? cloud?.pendingOutbox ?? '—'}
                {typeof cloud?.runtime?.pendingAudit === 'number'
                  ? ` · Audit logs: ${cloud.runtime.pendingAudit}`
                  : ''}
                {cloud?.tenant?.device_id ? ` · Device: ${cloud.tenant.device_id}` : ''}
              </p>
              <div className="btn-row">
                <button
                  className="btn"
                  type="button"
                  onClick={async () => {
                    const res = await api<{ ok: boolean; error?: string }>('cloud:updateSettings', cloudForm);
                    setMsg(res.ok ? 'Cloud settings saved' : res.error || 'Save failed');
                    load();
                  }}
                >
                  Save cloud settings
                </button>
                <button
                  className="btn secondary"
                  type="button"
                  onClick={async () => {
                    const res = await api<{
                      ok: boolean;
                      pushed?: number;
                      messagingStarted?: boolean;
                      error?: string;
                    }>('cloud:syncNow');
                    setMsg(
                      res.ok
                        ? `Online sync done — backed up ${res.pushed ?? 0} task(s)${
                            res.messagingStarted ? '; messaging started' : ''
                          }`
                        : res.error || 'Sync failed'
                    );
                    load();
                  }}
                >
                  Sync now (backup + messaging)
                </button>
                <button
                  className="btn ghost"
                  type="button"
                  onClick={async () => {
                    const res = await api<{ ok: boolean; pulled?: number; error?: string }>('cloud:pullNow');
                    setMsg(
                      res.ok ? `Pulled ${res.pulled ?? 0} change(s)` : res.error || 'Pull failed'
                    );
                    load();
                  }}
                >
                  Pull changes
                </button>
              </div>
              {cloud?.flags && cloud.flags.length > 0 && (
                <div>
                  <p className="muted compact">
                    Local feature flags (cloud overrides later)
                  </p>
                  <div className="btn-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                    {cloud.flags.map((f) => (
                      <span key={f.feature_key} className={`badge ${f.enabled ? 'ok' : ''}`}>
                        {f.feature_key}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {isAdmin && (
          <>
          <div className="card">
            <h3>Backup</h3>
            <p className="muted">
              Exports both local.db (shop inventory) and service.db (deliveries and chat). Restore asks for each file.
            </p>
            <div className="btn-row">
              <button
                className="btn"
                type="button"
                onClick={async () => {
                  const res = await api<{ ok: boolean; path?: string }>('backup:export');
                  setMsg(res.ok ? `Backup saved to ${res.path}` : 'Backup cancelled');
                }}
              >
                Export dual DB backup
              </button>
              <button
                className="btn secondary"
                type="button"
                onClick={async () => {
                  if (!confirm('Restore will replace local + service data and restart. Continue?')) return;
                  await api('backup:import');
                }}
              >
                Restore dual DB
              </button>
            </div>
          </div>

          <div className="card">
            <h3>Privacy (DPDP / IT Act)</h3>
            <p className="muted compact">
              Shop is the Data Fiduciary for customer personal data. Erase a customer&apos;s personal
              fields on request (name/phone/email/address anonymised; sales history retained for tax).
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  const id = window.prompt('Customer ID to anonymise (erasure request)');
                  if (!id) return;
                  const res = await api<{ ok: boolean; error?: string }>(
                    'privacy:anonymizeCustomer',
                    Number(id)
                  );
                  setMsg(res.ok ? `Customer #${id} anonymised` : res.error || 'Failed');
                }}
              >
                Anonymise customer (erasure)
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  const data = await api<{ customers: unknown[]; exported_at: string }>(
                    'privacy:exportCustomers'
                  );
                  const blob = new Blob([JSON.stringify(data, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `pharmacounter-customer-export-${Date.now()}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  setMsg('Customer data export downloaded (handle securely)');
                }}
              >
                Export customer data (JSON)
              </button>
            </div>
          </div>

          <div className="card">
            <h3>Audit log</h3>
            <p className="muted compact">
              Recent sensitive actions (sales, imports, batch adjustments)
            </p>
            <div className="table-wrap" style={{ maxHeight: 220, overflow: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id}>
                      <td>{a.occurred_at}</td>
                      <td>{a.actor_username || '—'}</td>
                      <td>{a.action}</td>
                      <td>{a.detail || a.entity || '—'}</td>
                    </tr>
                  ))}
                  {audit.length === 0 && (
                    <tr>
                      <td colSpan={4} className="empty">
                        No audit events yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="page-header">
              <h3>2) Create counter / delivery logins</h3>
              <button
                className="btn"
                onClick={() => {
                  setEditingUser(null);
                  setForm({
                    username: '',
                    password: '',
                    full_name: '',
                    role: 'shop',
                    active: 1,
                    supplier_id: 0,
                  });
                  setUserOpen(true);
                }}
              >
                Add counter login
              </button>
            </div>
            <p className="muted">
              Create role <strong>shop</strong> for counters and <strong>delivery</strong> for riders. Give them the
              shop code above so their device joins only this medical owner’s data.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        {u.full_name}
                        <div className="muted">{u.username}</div>
                        {u.supplier_name && <div className="muted">{u.supplier_name}</div>}
                      </td>
                      <td>{u.role}</td>
                      <td>
                        <span className={`badge ${u.active ? 'ok' : 'danger'}`}>
                          {u.active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td>
                        <div className="btn-row">
                          <button
                            className="btn secondary"
                            onClick={() => {
                              setEditingUser(u);
                              setForm({
                                username: u.username,
                                password: '',
                                full_name: u.full_name,
                                role: u.role,
                                active: u.active,
                                supplier_id: u.supplier_id || 0,
                              });
                              setUserOpen(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            className="btn ghost"
                            onClick={async () => {
                              const password = window.prompt(`New temp password for ${u.username}`);
                              if (!password) return;
                              const res = await api<{ ok: boolean; error?: string }>(
                                'users:resetPassword',
                                { id: u.id, password }
                              );
                              setMsg(res.ok ? 'Password reset' : res.error || 'Failed');
                            }}
                          >
                            Reset pwd
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      {userOpen && isAdmin && (
        <Modal title={editingUser ? 'Edit user' : 'New counter / staff login'} onClose={() => setUserOpen(false)}>
          <form onSubmit={saveUser}>
            {!editingUser && (
              <div className="field">
                <label>Username</label>
                <input
                  value={String(form.username)}
                  onChange={(e) => set('username', e.target.value)}
                  required
                />
              </div>
            )}
            <div className="field">
              <label>Full name</label>
              <input
                value={String(form.full_name)}
                onChange={(e) => set('full_name', e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>{editingUser ? 'New password (optional)' : 'Password'}</label>
              <input
                type="password"
                value={String(form.password)}
                onChange={(e) => set('password', e.target.value)}
                required={!editingUser}
              />
            </div>
            <div className="grid grid-2">
              <div className="field">
                <label>Role</label>
                <select value={String(form.role)} onChange={(e) => set('role', e.target.value)}>
                  <option value="admin">Admin / Owner</option>
                  <option value="shop">Cashier / Medical Shop</option>
                  <option value="pharmacist">Pharmacist</option>
                  <option value="inventory">Inventory Manager</option>
                  <option value="accountant">Accountant</option>
                  <option value="supplier">Supplier</option>
                  <option value="delivery">Delivery Agent</option>
                </select>
              </div>
              {editingUser && (
                <div className="field">
                  <label>Active</label>
                  <select
                    value={Number(form.active)}
                    onChange={(e) => set('active', Number(e.target.value))}
                  >
                    <option value={1}>Active</option>
                    <option value={0}>Disabled</option>
                  </select>
                </div>
              )}
            </div>
            {String(form.role) === 'supplier' && (
              <div className="field">
                <label>Linked supplier</label>
                <select
                  value={Number(form.supplier_id)}
                  onChange={(e) => set('supplier_id', Number(e.target.value))}
                  required
                >
                  <option value={0}>Select…</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button className="btn" type="submit">
              Save user
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
