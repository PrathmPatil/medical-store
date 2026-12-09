import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

type Medicine = { id: number; name: string };

type EditLine = {
  medicine_name: string;
  hsn: string;
  batch_no: string;
  expiry_date: string;
  qty: string;
  free_qty: string;
  purchase_price: string;
  mrp: string;
  tax_percent: string;
  medicine_id: number | null;
};

type ExtractResult = {
  ok: boolean;
  id?: number;
  extract?: {
    dealer_name: string;
    supplier_gstin?: string;
    supplier_phone?: string;
    invoice_no?: string;
    invoice_date?: string;
    bill_discount?: number;
    tax_percent?: number;
    lines: Array<{
      medicine_name: string;
      hsn?: string;
      batch_no?: string;
      expiry_date?: string;
      qty?: number;
      free_qty?: number;
      purchase_price?: number;
      mrp?: number;
      tax_percent?: number;
    }>;
  };
  skipped?: boolean;
  image_path?: string;
  error?: string;
};

const blankLine = (): EditLine => ({
  medicine_name: '',
  hsn: '',
  batch_no: '',
  expiry_date: '',
  qty: '1',
  free_qty: '0',
  purchase_price: '',
  mrp: '',
  tax_percent: '',
  medicine_id: null,
});

function toEditLines(
  lines: NonNullable<ExtractResult['extract']>['lines'] | undefined
): EditLine[] {
  if (!lines?.length) return [blankLine()];
  return lines.map((l) => ({
    medicine_name: l.medicine_name || '',
    hsn: l.hsn || '',
    batch_no: l.batch_no || '',
    expiry_date: l.expiry_date || '',
    qty: l.qty != null ? String(l.qty) : '1',
    free_qty: l.free_qty != null ? String(l.free_qty) : '0',
    purchase_price: l.purchase_price != null ? String(l.purchase_price) : '',
    mrp: l.mrp != null ? String(l.mrp) : '',
    tax_percent: l.tax_percent != null ? String(l.tax_percent) : '',
    medicine_id: null,
  }));
}

export default function InvoiceScanPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const purchasesHome = location.pathname.startsWith('/shop')
    ? '/shop/purchase-orders'
    : '/purchases';
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [scanId, setScanId] = useState<number | null>(null);
  const [imagePath, setImagePath] = useState('');
  const [dealerName, setDealerName] = useState('');
  const [supplierGstin, setSupplierGstin] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [taxPercent, setTaxPercent] = useState(0);
  const [billDiscount, setBillDiscount] = useState(0);
  const [paid, setPaid] = useState(0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<EditLine[]>([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api<Medicine[]>('medicines:list').then(setMedicines);
    api<Record<string, string>>('settings:getAll').then((s) => {
      if (s.tax_percent) setTaxPercent(Number(s.tax_percent) || 0);
    });
  }, []);

  const matchMedicine = (name: string): number | null => {
    const n = name.trim().toLowerCase();
    if (!n) return null;
    const exact = medicines.find((m) => m.name.toLowerCase() === n);
    if (exact) return exact.id;
    const fuzzy = medicines.find(
      (m) => m.name.toLowerCase().includes(n) || n.includes(m.name.toLowerCase())
    );
    return fuzzy?.id ?? null;
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const line of lines) {
      const qty = Number(line.qty) || 0;
      const rate = Number(line.purchase_price) || 0;
      const lineTotal = qty * rate;
      const lineTax =
        line.tax_percent === '' ? taxPercent : Number(line.tax_percent) || 0;
      subtotal += lineTotal;
      tax += (lineTotal * lineTax) / 100;
    }
    const discount = Math.min(Math.max(0, billDiscount), subtotal);
    const taxable = subtotal - discount;
    let taxAfterDiscount = 0;
    if (subtotal > 0) {
      for (const line of lines) {
        const qty = Number(line.qty) || 0;
        const rate = Number(line.purchase_price) || 0;
        const lineTotal = qty * rate;
        const share = lineTotal / subtotal;
        const lineTax =
          line.tax_percent === '' ? taxPercent : Number(line.tax_percent) || 0;
        taxAfterDiscount += ((lineTotal - discount * share) * lineTax) / 100;
      }
    } else {
      taxAfterDiscount = tax;
    }
    return {
      subtotal,
      discount,
      tax: taxAfterDiscount,
      total: taxable + taxAfterDiscount,
    };
  }, [lines, billDiscount, taxPercent]);

  const pickAndExtract = async () => {
    setError('');
    setMsg('');
    setBusy(true);
    try {
      const picked = await api<{
        ok: boolean;
        cancelled?: boolean;
        image_path?: string;
        source?: string;
      }>('invoiceScan:pickImage');
      if (!picked.ok || !picked.image_path) {
        if (!picked.cancelled) setError('Could not pick image');
        return;
      }
      setImagePath(picked.image_path);
      const res = await api<ExtractResult>('invoiceScan:extract', {
        image_path: picked.image_path,
        source: picked.source || 'file',
      });
      if (!res.ok || !res.id || !res.extract) {
        setError(res.error || 'OCR extract failed');
        return;
      }
      setScanId(res.id);
      setDealerName(res.extract.dealer_name || '');
      setSupplierGstin(res.extract.supplier_gstin || '');
      setSupplierPhone(res.extract.supplier_phone || '');
      setInvoiceNo(res.extract.invoice_no || '');
      if (res.extract.invoice_date) setInvoiceDate(res.extract.invoice_date);
      if (res.extract.bill_discount != null) setBillDiscount(Number(res.extract.bill_discount) || 0);
      if (res.extract.tax_percent != null) setTaxPercent(Number(res.extract.tax_percent) || 0);
      const editLines = toEditLines(res.extract.lines).map((l) => ({
        ...l,
        medicine_id: matchMedicine(l.medicine_name),
      }));
      setLines(editLines);
      setMsg(
        res.skipped
          ? 'No OCR API key configured — enter or edit lines manually, then confirm.'
          : 'OCR draft ready — review and edit before confirming.'
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const updateLine = (index: number, patch: Partial<EditLine>) => {
    setLines((rows) =>
      rows.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, ...patch };
        if (patch.medicine_name != null) {
          next.medicine_id = matchMedicine(patch.medicine_name);
        }
        return next;
      })
    );
  };

  const onConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!scanId) {
      setError('Pick an invoice image first');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; error?: string; id?: number; invoice_no?: string }>(
        'invoiceScan:confirm',
        {
          scan_id: scanId,
          dealer_name: dealerName,
          supplier_gstin: supplierGstin || undefined,
          supplier_phone: supplierPhone || undefined,
          invoice_no: invoiceNo || undefined,
          invoice_date: invoiceDate,
          tax_percent: taxPercent,
          bill_discount: billDiscount,
          paid,
          notes: notes || undefined,
          lines: lines.map((l) => ({
            medicine_name: l.medicine_name,
            hsn: l.hsn || undefined,
            batch_no: l.batch_no || undefined,
            expiry_date: l.expiry_date || undefined,
            qty: l.qty === '' ? undefined : Number(l.qty),
            free_qty: l.free_qty === '' ? 0 : Number(l.free_qty) || 0,
            purchase_price: l.purchase_price === '' ? undefined : Number(l.purchase_price),
            mrp: l.mrp === '' ? undefined : Number(l.mrp),
            tax_percent: l.tax_percent === '' ? undefined : Number(l.tax_percent),
            medicine_id: l.medicine_id,
          })),
        }
      );
      if (!res.ok) {
        setError(res.error || 'Confirm failed');
        return;
      }
      navigate(purchasesHome);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirm failed');
    } finally {
      setBusy(false);
    }
  };

  const onDiscard = async () => {
    if (scanId) await api('invoiceScan:discard', scanId);
    navigate(purchasesHome);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Scan invoice</h2>
          <p>Photo / file → OCR draft → confirm as purchase</p>
        </div>
        <div className="btn-row">
          <Link className="btn secondary" to={purchasesHome}>
            Back
          </Link>
          <button className="btn" type="button" disabled={busy} onClick={pickAndExtract}>
            {busy ? 'Working…' : 'Pick invoice image'}
          </button>
        </div>
      </div>

      {msg && <div className="badge ok">{msg}</div>}
      {error && <div className="badge danger">{error}</div>}

      {imagePath && (
        <p className="muted" style={{ fontSize: '0.85rem' }}>
          Image: {imagePath}
        </p>
      )}

      <form className="card" onSubmit={onConfirm}>
        <div className="grid grid-2">
          <div className="field">
            <label>Dealer / supplier</label>
            <input
              value={dealerName}
              onChange={(e) => setDealerName(e.target.value)}
              required
              placeholder="Matched or created on confirm"
            />
          </div>
          <div className="field">
            <label>Supplier GSTIN</label>
            <input
              value={supplierGstin}
              onChange={(e) => setSupplierGstin(e.target.value)}
              placeholder="Optional"
            />
          </div>
          <div className="field">
            <label>Supplier phone</label>
            <input
              value={supplierPhone}
              onChange={(e) => setSupplierPhone(e.target.value)}
              placeholder="Optional"
            />
          </div>
          <div className="field">
            <label>Invoice no</label>
            <input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </div>
          <div className="field">
            <label>Invoice date</label>
            <input
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>Default GST %</label>
            <input
              type="number"
              step="0.01"
              value={taxPercent}
              onChange={(e) => setTaxPercent(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>Bill discount ₹</label>
            <input
              type="number"
              step="0.01"
              value={billDiscount}
              onChange={(e) => setBillDiscount(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>Paid now</label>
            <input
              type="number"
              step="0.01"
              value={paid}
              onChange={(e) => setPaid(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <h3 className="section-title">Lines</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>HSN</th>
                <th>Catalog</th>
                <th>Batch</th>
                <th>Expiry</th>
                <th>Qty</th>
                <th>Free</th>
                <th>Rate ₹</th>
                <th>MRP</th>
                <th>GST %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx}>
                  <td>
                    <input
                      value={line.medicine_name}
                      onChange={(e) => updateLine(idx, { medicine_name: e.target.value })}
                      required
                    />
                  </td>
                  <td>
                    <input
                      value={line.hsn}
                      onChange={(e) => updateLine(idx, { hsn: e.target.value })}
                    />
                  </td>
                  <td>
                    <select
                      value={line.medicine_id ?? ''}
                      onChange={(e) =>
                        updateLine(idx, {
                          medicine_id: e.target.value ? Number(e.target.value) : null,
                          medicine_name: e.target.value
                            ? medicines.find((m) => m.id === Number(e.target.value))?.name ||
                              line.medicine_name
                            : line.medicine_name,
                        })
                      }
                    >
                      <option value="">Create new on confirm</option>
                      {medicines.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      value={line.batch_no}
                      onChange={(e) => updateLine(idx, { batch_no: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="date"
                      value={line.expiry_date}
                      onChange={(e) => updateLine(idx, { expiry_date: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      value={line.qty}
                      onChange={(e) => updateLine(idx, { qty: e.target.value })}
                      required
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      value={line.free_qty}
                      onChange={(e) => updateLine(idx, { free_qty: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      value={line.purchase_price}
                      onChange={(e) => updateLine(idx, { purchase_price: e.target.value })}
                      required
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      value={line.mrp}
                      onChange={(e) => updateLine(idx, { mrp: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      value={line.tax_percent}
                      onChange={(e) => updateLine(idx, { tax_percent: e.target.value })}
                      placeholder={String(taxPercent)}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => setLines((rows) => rows.filter((_, i) => i !== idx))}
                      disabled={lines.length <= 1}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-3" style={{ marginTop: '0.75rem' }}>
          <div className="muted">Subtotal: ₹{totals.subtotal.toFixed(2)}</div>
          <div className="muted">Discount: ₹{totals.discount.toFixed(2)}</div>
          <div className="muted">GST: ₹{totals.tax.toFixed(2)}</div>
          <strong>Grand total: ₹{totals.total.toFixed(2)}</strong>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn secondary"
            onClick={() => setLines((rows) => [...rows, blankLine()])}
          >
            Add line
          </button>
          <button className="btn" type="submit" disabled={busy || !scanId}>
            Confirm → Purchase
          </button>
          <button type="button" className="btn secondary" onClick={onDiscard} disabled={busy}>
            Discard
          </button>
        </div>
      </form>
    </div>
  );
}
