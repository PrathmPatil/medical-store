import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatMoney } from '../lib/api';
import { calcSaleTotals, parseAmount } from '../lib/formRules';
import { useAppBase } from '../lib/paths';

type StockHit = {
  batch_id: number;
  medicine_id: number;
  name: string;
  generic_name?: string;
  batch_no: string;
  expiry_date: string;
  mrp: number;
  qty: number;
  unit?: string;
};

type CartItem = StockHit & { sellQty: number; lineDiscount: number };
type Customer = { id: number; name: string; phone?: string };

export default function BillingPage() {
  const navigate = useNavigate();
  const base = useAppBase();
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<StockHit[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState<number | ''>('');
  const [discount, setDiscount] = useState(0);
  const [taxPercent, setTaxPercent] = useState(12);
  const [paid, setPaid] = useState(0);
  const [method, setMethod] = useState('cash');
  const [splitUpi, setSplitUpi] = useState(0);
  const [splitCard, setSplitCard] = useState(0);
  const [useSplit, setUseSplit] = useState(false);
  const [parked, setParked] = useState<{ id: number; label: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '' });

  const refreshParked = () => api<{ id: number; label: string }[]>('parkedCarts:list').then(setParked);

  useEffect(() => {
    api<Customer[]>('customers:list').then(setCustomers);
    api<Record<string, string>>('settings:getAll').then((s) => {
      if (s.tax_percent) setTaxPercent(Number(s.tax_percent));
    });
    refreshParked();
  }, []);

  useEffect(() => {
    if (search.trim().length < 1) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      api<StockHit[]>('sales:searchStock', search).then(setHits);
    }, 200);
    return () => clearTimeout(t);
  }, [search]);

  const addToCart = (hit: StockHit) => {
    setCart((prev) => {
      const existing = prev.find((p) => p.batch_id === hit.batch_id);
      if (existing) {
        return prev.map((p) =>
          p.batch_id === hit.batch_id
            ? { ...p, sellQty: Math.min(p.qty, p.sellQty + 1) }
            : p
        );
      }
      return [...prev, { ...hit, sellQty: 1, lineDiscount: 0 }];
    });
    setSearch('');
    setHits([]);
    setError('');
  };

  const updateQty = (batchId: number, next: number, max: number) => {
    const qty = Math.max(1, Math.min(max, next || 1));
    setCart((rows) => rows.map((r) => (r.batch_id === batchId ? { ...r, sellQty: qty } : r)));
  };

  const { subtotal, appliedDiscount, taxable, tax, total } = useMemo(
    () =>
      calcSaleTotals({
        cart: cart.map((c) => ({
          sellQty: c.sellQty,
          mrp: c.mrp,
          lineDiscount: c.lineDiscount,
        })),
        discount,
        taxPercent,
      }),
    [cart, discount, taxPercent]
  );
  const balance = Math.max(0, Number((total - paid).toFixed(2)));

  useEffect(() => {
    if (cart.length === 0) {
      setDiscount(0);
      setPaid(0);
      return;
    }
    // Keep typed discount within subtotal
    setDiscount((d) => Math.min(Math.max(0, d), subtotal));
  }, [cart.length, subtotal]);

  useEffect(() => {
    setPaid(total);
  }, [total]);

  const payments = useSplit
    ? [
        { method: 'cash', amount: paid },
        { method: 'upi', amount: splitUpi },
        { method: 'card', amount: splitCard },
      ].filter((p) => p.amount > 0)
    : [{ method, amount: paid }];
  const paidTotal = payments.reduce((s, p) => s + p.amount, 0);

  const checkout = async () => {
    setError('');
    if (cart.length === 0) {
      setError('Add at least one medicine to the cart');
      return;
    }
    setBusy(true);
    const res = await api<{ ok: boolean; error?: string; id?: number }>('sales:create', {
      customer_id: customerId || null,
      discount: appliedDiscount,
      tax_percent: taxPercent,
      paid: paidTotal,
      payment_method: payments.map((p) => p.method).join('+'),
      payments,
      items: cart.map((c) => ({
        batch_id: c.batch_id,
        medicine_id: c.medicine_id,
        qty: c.sellQty,
        mrp: c.mrp,
        discount: c.lineDiscount,
      })),
    });
    setBusy(false);
    if (!res.ok || !res.id) {
      setError(res.error || 'Checkout failed');
      return;
    }
    navigate(`${base}/sales/${res.id}`);
  };

  const parkCart = async () => {
    if (!cart.length) return;
    const label = window.prompt('Park label', `Park ${new Date().toLocaleTimeString()}`) || '';
    await api('parkedCarts:save', {
      label,
      cart: { cart, customerId, discount, taxPercent },
    });
    setCart([]);
    refreshParked();
  };

  const resumePark = async (id: number) => {
    const res = await api<{
      ok: boolean;
      cart?: { cart: CartItem[]; customerId?: number | ''; discount?: number; taxPercent?: number };
    }>('parkedCarts:get', id);
    if (!res.ok || !res.cart) return;
    setCart(res.cart.cart || []);
    setCustomerId(res.cart.customerId || '');
    setDiscount(Number(res.cart.discount) || 0);
    if (res.cart.taxPercent != null) setTaxPercent(Number(res.cart.taxPercent));
    await api('parkedCarts:delete', id);
    refreshParked();
  };

  const createCustomer = async () => {
    if (!newCustomer.name.trim()) return;
    const res = await api<{ ok: boolean; id: number }>('customers:create', newCustomer);
    const list = await api<Customer[]>('customers:list');
    setCustomers(list);
    setCustomerId(Number(res.id));
    setNewCustomer({ name: '', phone: '' });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>POS Billing</h2>
          <p>Search stock, build the cart, and complete a GST invoice</p>
        </div>
        <div className="badge">{cart.length} item{cart.length === 1 ? '' : 's'} in cart</div>
      </div>

      <div className="pos-layout">
        <div className="panel">
          <div className="panel-head">
            <h3>Medicines & cart</h3>
            <div className="btn-row">
              {cart.length > 0 && (
                <button className="btn secondary" type="button" onClick={parkCart}>
                  Park cart
                </button>
              )}
              {cart.length > 0 && (
                <button className="btn ghost" type="button" onClick={() => setCart([])}>
                  Clear
                </button>
              )}
            </div>
          </div>
          {parked.length > 0 && (
            <div style={{ padding: '0.4rem 0.75rem', borderBottom: '1px solid var(--border)' }}>
              <span className="muted" style={{ fontSize: '0.78rem' }}>
                Parked:{' '}
              </span>
              {parked.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn ghost"
                  style={{ marginRight: 4 }}
                  onClick={() => resumePark(p.id)}
                >
                  {p.label || `#${p.id}`}
                </button>
              ))}
            </div>
          )}
          <div className="panel-body">
            <div className="pos-search-wrap">
              <div className="field">
                <label htmlFor="pos-search">Search medicine / barcode / batch</label>
                <input
                  id="pos-search"
                  className="input-lg"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Start typing to find available stock…"
                />
              </div>

              {hits.length > 0 && (
                <div className="hit-list">
                  {hits.map((h) => (
                    <button
                      key={h.batch_id}
                      type="button"
                      className="hit-row"
                      onClick={() => addToCart(h)}
                    >
                      <div>
                        <strong>{h.name}</strong>
                        {h.generic_name && <div className="muted">{h.generic_name}</div>}
                        <div className="hit-meta">
                          <span>Batch {h.batch_no}</span>
                          <span>Exp {h.expiry_date}</span>
                          <span>
                            Stock {h.qty} {h.unit || ''}
                          </span>
                        </div>
                      </div>
                      <div>
                        <strong>{formatMoney(h.mrp)}</strong>
                      </div>
                      <span className="badge">Add</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="empty-state">
                <strong>Cart is empty</strong>
                <span>Search a medicine above and click Add</span>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Qty</th>
                      <th>MRP</th>
                      <th>Disc (₹)</th>
                      <th>Line</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((c) => {
                      const line = c.sellQty * c.mrp - c.lineDiscount;
                      return (
                        <tr key={c.batch_id}>
                          <td>
                            <strong>{c.name}</strong>
                            <div className="muted">
                              {c.batch_no} · Exp {c.expiry_date}
                            </div>
                          </td>
                          <td>
                            <div className="qty-control">
                              <button
                                type="button"
                                onClick={() => updateQty(c.batch_id, c.sellQty - 1, c.qty)}
                              >
                                −
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={c.qty}
                                value={c.sellQty}
                                onChange={(e) =>
                                  updateQty(c.batch_id, parseAmount(e.target.value), c.qty)
                                }
                              />
                              <button
                                type="button"
                                onClick={() => updateQty(c.batch_id, c.sellQty + 1, c.qty)}
                              >
                                +
                              </button>
                            </div>
                          </td>
                          <td>{formatMoney(c.mrp)}</td>
                          <td>
                            <input
                              className="cart-line-input"
                              type="number"
                              min={0}
                              step="0.01"
                              value={c.lineDiscount}
                              onChange={(e) =>
                                setCart((rows) =>
                                  rows.map((r) =>
                                    r.batch_id === c.batch_id
                                      ? { ...r, lineDiscount: parseAmount(e.target.value) }
                                      : r
                                  )
                                )
                              }
                            />
                          </td>
                          <td>
                            <strong>{formatMoney(line)}</strong>
                          </td>
                          <td>
                            <button
                              className="btn ghost"
                              type="button"
                              onClick={() =>
                                setCart((rows) => rows.filter((r) => r.batch_id !== c.batch_id))
                              }
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>Checkout</h3>
          </div>

          <div className="panel-section">
            <span className="section-label">Customer</span>
            <div className="field">
              <label htmlFor="customer">Select customer</label>
              <select
                id="customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : '')}
              >
                <option value="">Walk-in customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.phone ? ` · ${c.phone}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-form stack-follow">
              <div className="field">
                <label htmlFor="new-name">Quick add name</label>
                <input
                  id="new-name"
                  value={newCustomer.name}
                  onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })}
                  placeholder="Customer name"
                />
              </div>
              <div className="field">
                <label htmlFor="new-phone">Phone</label>
                <input
                  id="new-phone"
                  value={newCustomer.phone}
                  onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                  placeholder="Optional"
                />
              </div>
              <button
                className="btn secondary"
                type="button"
                onClick={createCustomer}
                disabled={!newCustomer.name.trim()}
              >
                Add
              </button>
            </div>
          </div>

          <div className="panel-section">
            <span className="section-label">Bill details</span>
            <p className="muted section-lead">
              Add medicines first. Discount is optional and only reduces the cart subtotal.
            </p>
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="discount">Discount amount (optional)</label>
                <div className="prefix-field">
                  <span className="prefix">₹</span>
                  <input
                    id="discount"
                    type="number"
                    min={0}
                    max={subtotal}
                    step="0.01"
                    disabled={cart.length === 0}
                    value={cart.length === 0 ? 0 : discount}
                    onChange={(e) => {
                      const next = parseAmount(e.target.value);
                      setDiscount(Math.min(next, subtotal));
                    }}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="tax">Tax %</label>
                <input
                  id="tax"
                  type="number"
                  min={0}
                  step="0.01"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(parseAmount(e.target.value))}
                />
              </div>
              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    checked={useSplit}
                    onChange={(e) => setUseSplit(e.target.checked)}
                    disabled={cart.length === 0}
                  />{' '}
                  Split payment
                </label>
              </div>
              {!useSplit ? (
                <>
                  <div className="field">
                    <label htmlFor="paid">Amount paid</label>
                    <div className="prefix-field">
                      <span className="prefix">₹</span>
                      <input
                        id="paid"
                        type="number"
                        min={0}
                        step="0.01"
                        disabled={cart.length === 0}
                        value={paid}
                        onChange={(e) => setPaid(parseAmount(e.target.value))}
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label>Payment method</label>
                    <div className="pay-methods">
                      {(['cash', 'upi', 'card'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={method === m ? 'active' : ''}
                          onClick={() => setMethod(m)}
                          disabled={cart.length === 0}
                        >
                          {m.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="field">
                    <label>Cash</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={paid}
                      onChange={(e) => setPaid(parseAmount(e.target.value))}
                    />
                  </div>
                  <div className="field">
                    <label>UPI</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={splitUpi}
                      onChange={(e) => setSplitUpi(parseAmount(e.target.value))}
                    />
                  </div>
                  <div className="field">
                    <label>Card</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={splitCard}
                      onChange={(e) => setSplitCard(parseAmount(e.target.value))}
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="panel-section">
            <span className="section-label">Summary</span>
            {error && <div className="error">{error}</div>}
            {cart.length === 0 && (
              <div className="error" style={{ background: '#fff7ed', color: '#9a3412' }}>
                Cart is empty — add medicines first. Payable total comes from cart items, not from
                Amount paid.
              </div>
            )}
            <div className="totals-box">
              <div className="totals-row">
                <span>Subtotal (cart)</span>
                <span>{formatMoney(subtotal)}</span>
              </div>
              <div className="totals-row">
                <span>Discount applied</span>
                <span>− {formatMoney(appliedDiscount)}</span>
              </div>
              <div className="totals-row">
                <span>Taxable amount</span>
                <span>{formatMoney(taxable)}</span>
              </div>
              <div className="totals-row">
                <span>Tax ({taxPercent}%)</span>
                <span>{formatMoney(tax)}</span>
              </div>
              <div className="totals-row grand">
                <span>Payable total</span>
                <span>{formatMoney(total)}</span>
              </div>
              <div className="totals-row">
                <span>Amount paid</span>
                <span>{formatMoney(paidTotal)}</span>
              </div>
              {Math.max(0, total - paidTotal) > 0.009 ? (
                <div className="totals-row">
                  <span>Balance due</span>
                  <span className="badge warn">{formatMoney(Math.max(0, total - paidTotal))}</span>
                </div>
              ) : (
                paidTotal > 0 &&
                total > 0 && (
                  <div className="totals-row">
                    <span>Change to return</span>
                    <span className="badge ok">{formatMoney(Math.max(0, paidTotal - total))}</span>
                  </div>
                )
              )}
            </div>

            <button
              className="btn block lg"
             
              onClick={checkout}
              disabled={busy || cart.length === 0}
            >
              {busy ? 'Saving…' : 'Complete sale'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
