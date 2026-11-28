import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';

type Count = { id: number; status: string; notes?: string; created_at: string };
type Line = {
  id: number;
  medicine_name: string;
  batch_no: string;
  system_qty: number;
  counted_qty: number;
  variance: number;
};
type BatchOpt = { id: number; batch_no: string; qty: number; name: string };

export default function StocktakePage() {
  const [counts, setCounts] = useState<Count[]>([]);
  const [activeId, setActiveId] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [batchId, setBatchId] = useState(0);
  const [counted, setCounted] = useState(0);
  const [reason, setReason] = useState('');
  const [batches, setBatches] = useState<BatchOpt[]>([]);
  const [notes, setNotes] = useState('');

  const load = async () => {
    setCounts(await api<Count[]>('stockCounts:list'));
  };

  const openCount = async (id: number) => {
    setActiveId(id);
    const data = await api<{ lines: Line[] }>('stockCounts:get', id);
    setLines(data.lines || []);
  };

  useEffect(() => {
    load();
    api<{ id: number; name: string }[]>('medicines:list').then(async (meds) => {
      const opts: BatchOpt[] = [];
      for (const m of meds.slice(0, 80)) {
        const detail = await api<{ batches: { id: number; batch_no: string; qty: number }[] }>(
          'medicines:get',
          m.id
        );
        for (const b of detail.batches || []) {
          opts.push({ id: b.id, batch_no: b.batch_no, qty: b.qty, name: m.name });
        }
      }
      setBatches(opts);
    });
  }, []);

  const create = async () => {
    const res = await api<{ ok: boolean; id: number }>('stockCounts:create', { notes });
    if (res.ok) {
      await load();
      openCount(Number(res.id));
      setNotes('');
    }
  };

  const addLine = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeId || !batchId) return;
    const res = await api<{ ok: boolean; error?: string }>('stockCounts:addLine', {
      count_id: activeId,
      batch_id: batchId,
      counted_qty: Number(counted),
      reason,
    });
    if (!res.ok) {
      alert(res.error || 'Failed');
      return;
    }
    openCount(activeId);
  };

  const post = async () => {
    if (!activeId || !confirm('Post this count and adjust stock?')) return;
    const res = await api<{ ok: boolean; error?: string }>('stockCounts:post', activeId);
    if (!res.ok) alert(res.error || 'Failed');
    load();
    openCount(activeId);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Stocktake / cycle count</h2>
          <p>Count batches, record variance, post adjustments to the ledger</p>
        </div>
        <div className="btn-row">
          <input
            placeholder="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            style={{ minWidth: 160 }}
          />
          <button className="btn" onClick={create}>
            New count
          </button>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card table-wrap">
          <h3>Counts</h3>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Status</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id}>
                  <td>#{c.id}</td>
                  <td>{c.status}</td>
                  <td>{c.created_at}</td>
                  <td>
                    <button className="btn secondary" onClick={() => openCount(c.id)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>
            {activeId ? `Count #${activeId}` : 'Select a count'}
          </h3>
          {activeId > 0 && (
            <>
              <form onSubmit={addLine} className="grid grid-2">
                <div className="field">
                  <label>Batch</label>
                  <select
                    value={batchId}
                    onChange={(e) => {
                      const id = Number(e.target.value);
                      setBatchId(id);
                      const b = batches.find((x) => x.id === id);
                      if (b) setCounted(b.qty);
                    }}
                    required
                  >
                    <option value={0}>Select…</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} / {b.batch_no} (sys {b.qty})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Counted qty</label>
                  <input
                    type="number"
                    min={0}
                    value={counted}
                    onChange={(e) => setCounted(Number(e.target.value))}
                    required
                  />
                </div>
                <div className="field">
                  <label>Variance reason</label>
                  <input value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                <div className="field" style={{ alignSelf: 'end' }}>
                  <button className="btn" type="submit">
                    Add line
                  </button>
                </div>
              </form>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Medicine</th>
                      <th>Batch</th>
                      <th>System</th>
                      <th>Counted</th>
                      <th>Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.medicine_name}</td>
                        <td>{l.batch_no}</td>
                        <td>{l.system_qty}</td>
                        <td>{l.counted_qty}</td>
                        <td>{l.variance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className="btn" onClick={post}>
                Post adjustments
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
