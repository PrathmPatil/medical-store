import { FormEvent, useEffect, useState } from 'react';
import { api, formatMoney } from '../../lib/api';

type Plan = {
  id: number;
  code: string;
  name: string;
  price_monthly: number;
  price_yearly: number;
  max_devices: number;
  features: string;
  active: number;
};

const blank = () => ({
  code: '',
  name: '',
  price_monthly: 499,
  price_yearly: 4990,
  max_devices: 1,
  features: '',
  active: 1,
});

export default function PlatformPlansPage() {
  const [rows, setRows] = useState<Plan[]>([]);
  const [form, setForm] = useState(blank());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [msg, setMsg] = useState('');

  const load = () => api<Plan[]>('platform:plans:list').then(setRows);
  useEffect(() => {
    load();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ ok: boolean; error?: string }>('platform:plans:upsert', {
      id: editingId || undefined,
      ...form,
    });
    if (!res.ok) {
      setMsg(res.error || 'Save failed');
      return;
    }
    setMsg('Plan saved');
    setForm(blank());
    setEditingId(null);
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Subscription plans</h2>
          <p>Pricing for medical store licenses</p>
        </div>
      </div>
      {msg && <div className="badge ok">{msg}</div>}

      <form className="card" onSubmit={onSubmit}>
        <h3>{editingId ? 'Edit plan' : 'New plan'}</h3>
        <div className="grid grid-3">
          <div className="field">
            <label>Code</label>
            <input
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              required
              placeholder="starter"
            />
          </div>
          <div className="field">
            <label>Name</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label>Max devices</label>
            <input
              type="number"
              min={1}
              value={form.max_devices}
              onChange={(e) => setForm({ ...form, max_devices: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Monthly ₹</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.price_monthly}
              onChange={(e) => setForm({ ...form, price_monthly: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Yearly ₹</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.price_yearly}
              onChange={(e) => setForm({ ...form, price_yearly: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Active</label>
            <select
              value={form.active}
              onChange={(e) => setForm({ ...form, active: Number(e.target.value) })}
            >
              <option value={1}>Yes</option>
              <option value={0}>No</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label>Features</label>
          <input
            value={form.features}
            onChange={(e) => setForm({ ...form, features: e.target.value })}
            placeholder="POS, stock, OCR…"
          />
        </div>
        <div className="btn-row">
          <button className="btn" type="submit">
            Save plan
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
        <h3>Plans</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Monthly</th>
                <th>Yearly</th>
                <th>Devices</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>{p.code}</td>
                  <td>
                    <strong>{p.name}</strong>
                    <div className="muted compact">{p.features}</div>
                  </td>
                  <td>{formatMoney(p.price_monthly)}</td>
                  <td>{formatMoney(p.price_yearly)}</td>
                  <td>{p.max_devices}</td>
                  <td>
                    <span className={`badge ${p.active ? 'ok' : 'warn'}`}>
                      {p.active ? 'active' : 'off'}
                    </span>
                  </td>
                  <td className="col-actions">
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => {
                        setEditingId(p.id);
                        setForm({
                          code: p.code,
                          name: p.name,
                          price_monthly: p.price_monthly,
                          price_yearly: p.price_yearly,
                          max_devices: p.max_devices,
                          features: p.features,
                          active: p.active,
                        });
                      }}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
