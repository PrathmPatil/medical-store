import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { canManageCatalog } from '../lib/roles';
import Modal, { useFormState } from '../components/Modal';

type Medicine = {
  id: number;
  name: string;
  generic_name?: string;
  manufacturer?: string;
  category?: string;
  reorder_level: number;
  stock: number;
  unit?: string;
  barcode?: string;
  hsn?: string;
  strength?: string;
  dosage_form?: string;
  storage_temp?: string;
  high_risk?: number;
};

const empty = {
  name: '',
  generic_name: '',
  manufacturer: '',
  category: '',
  hsn: '',
  barcode: '',
  reorder_level: 10,
  unit: 'strip',
  strength: '',
  dosage_form: '',
  storage_temp: '',
  high_risk: 0,
};

export default function MedicinesPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Medicine[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Medicine | null>(null);
  const { form, set, setForm } = useFormState(empty);

  const load = async (q = search) => {
    const data = await api<Medicine[]>('medicines:list', { search: q });
    setRows(data);
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(empty);
    setOpen(true);
  };

  const openEdit = (m: Medicine) => {
    setEditing(m);
    setForm({
      name: m.name,
      generic_name: m.generic_name || '',
      manufacturer: m.manufacturer || '',
      category: m.category || '',
      hsn: m.hsn || '',
      barcode: m.barcode || '',
      reorder_level: m.reorder_level,
      unit: m.unit || 'strip',
      strength: m.strength || '',
      dosage_form: m.dosage_form || '',
      storage_temp: m.storage_temp || '',
      high_risk: m.high_risk || 0,
    });
    setOpen(true);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (editing) {
      await api('medicines:update', { id: editing.id, ...form });
    } else {
      await api('medicines:create', form);
    }
    setOpen(false);
    load();
  };

  const deactivate = async (id: number) => {
    if (!confirm('Deactivate this medicine?')) return;
    await api('medicines:deactivate', id);
    load();
  };

  const importCsv = async (file: File) => {
    const text = await file.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      alert('CSV needs a header row and at least one data row');
      return;
    }
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idx = (name: string) => headers.indexOf(name);
    const rows = lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      return {
        name: cols[idx('name')] || cols[0] || '',
        generic_name: idx('generic_name') >= 0 ? cols[idx('generic_name')] : '',
        manufacturer: idx('manufacturer') >= 0 ? cols[idx('manufacturer')] : '',
        category: idx('category') >= 0 ? cols[idx('category')] : '',
        hsn: idx('hsn') >= 0 ? cols[idx('hsn')] : '',
        barcode: idx('barcode') >= 0 ? cols[idx('barcode')] : '',
        reorder_level: Number(idx('reorder_level') >= 0 ? cols[idx('reorder_level')] : 10) || 10,
        unit: idx('unit') >= 0 ? cols[idx('unit')] : 'strip',
      };
    });
    const res = await api<{ ok: boolean; created?: number; skipped?: number; error?: string }>(
      'medicines:importCsv',
      { rows }
    );
    if (!res.ok) {
      alert(res.error || 'Import failed');
      return;
    }
    alert(`Import done. Created ${res.created}, skipped ${res.skipped} (duplicates/empty).`);
    load();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Medicines</h2>
          <p>Catalog, stock levels, and reorder alerts</p>
        </div>
        {canManageCatalog(user?.role) && (
          <div className="btn-row">
            <label className="btn secondary" style={{ cursor: 'pointer' }}>
              Import CSV
              <input
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importCsv(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button className="btn" onClick={openCreate}>
              Add medicine
            </button>
          </div>
        )}
      </div>
      {canManageCatalog(user?.role) && (
        <p className="muted compact">
          CSV columns: name, generic_name, manufacturer, category, hsn, barcode, reorder_level, unit
        </p>
      )}

      <div className="search-bar">
        <input
          placeholder="Search name, generic, barcode…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load(search)}
        />
        <button className="btn secondary" onClick={() => load(search)}>
          Search
        </button>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Generic</th>
              <th>Category</th>
              <th>Stock</th>
              <th>Reorder</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td>
                  <Link to={`/medicines/${m.id}`}>{m.name}</Link>
                  {m.manufacturer && <div className="muted">{m.manufacturer}</div>}
                </td>
                <td>{m.generic_name || '—'}</td>
                <td>{m.category || '—'}</td>
                <td>
                  {m.stock} {m.unit}
                  {m.stock <= m.reorder_level && (
                    <span className="badge warn" style={{ marginLeft: 6 }}>
                      Low
                    </span>
                  )}
                </td>
                <td>{m.reorder_level}</td>
                <td>
                  <div className="btn-row">
                    <Link className="btn secondary" to={`/medicines/${m.id}`}>
                      Batches
                    </Link>
                    {user?.role === 'admin' && (
                      <>
                        <button className="btn secondary" onClick={() => openEdit(m)}>
                          Edit
                        </button>
                        <button className="btn danger" onClick={() => deactivate(m.id)}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  No medicines found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <Modal title={editing ? 'Edit medicine' : 'Add medicine'} onClose={() => setOpen(false)}>
          <form onSubmit={onSubmit}>
            <div className="grid grid-2">
              <div className="field">
                <label>Name</label>
                <input value={String(form.name)} onChange={(e) => set('name', e.target.value)} required />
              </div>
              <div className="field">
                <label>Generic name</label>
                <input value={String(form.generic_name)} onChange={(e) => set('generic_name', e.target.value)} />
              </div>
              <div className="field">
                <label>Manufacturer</label>
                <input value={String(form.manufacturer)} onChange={(e) => set('manufacturer', e.target.value)} />
              </div>
              <div className="field">
                <label>Category</label>
                <input value={String(form.category)} onChange={(e) => set('category', e.target.value)} />
              </div>
              <div className="field">
                <label>HSN</label>
                <input value={String(form.hsn)} onChange={(e) => set('hsn', e.target.value)} />
              </div>
              <div className="field">
                <label>Barcode</label>
                <input value={String(form.barcode)} onChange={(e) => set('barcode', e.target.value)} />
              </div>
              <div className="field">
                <label>Reorder level</label>
                <input
                  type="number"
                  min={0}
                  value={Number(form.reorder_level)}
                  onChange={(e) => set('reorder_level', Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label>Unit</label>
                <select value={String(form.unit)} onChange={(e) => set('unit', e.target.value)}>
                  <option value="strip">Strip</option>
                  <option value="bottle">Bottle</option>
                  <option value="tube">Tube</option>
                  <option value="box">Box</option>
                  <option value="unit">Unit</option>
                </select>
              </div>
              <div className="field">
                <label>Strength</label>
                <input
                  value={String(form.strength || '')}
                  onChange={(e) => set('strength', e.target.value)}
                  placeholder="e.g. 500mg"
                />
              </div>
              <div className="field">
                <label>Dosage form</label>
                <input
                  value={String(form.dosage_form || '')}
                  onChange={(e) => set('dosage_form', e.target.value)}
                  placeholder="tablet / syrup / injection"
                />
              </div>
              <div className="field">
                <label>Storage</label>
                <input
                  value={String(form.storage_temp || '')}
                  onChange={(e) => set('storage_temp', e.target.value)}
                  placeholder="Room / cold chain"
                />
              </div>
              <div className="field">
                <label>High-risk</label>
                <select
                  value={Number(form.high_risk || 0)}
                  onChange={(e) => set('high_risk', Number(e.target.value))}
                >
                  <option value={0}>No</option>
                  <option value={1}>Yes (flag only)</option>
                </select>
              </div>
            </div>
            <div className="btn-row">
              <button className="btn" type="submit">
                Save
              </button>
              <button className="btn secondary" type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
