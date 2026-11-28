/** Shared form validation + billing math used by UI and tests */

export function parseAmount(raw: string | number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function roundMoney(n: number): number {
  return Number(n.toFixed(2));
}

export type CartLine = {
  sellQty: number;
  mrp: number;
  lineDiscount?: number;
};

export function calcCartSubtotal(cart: CartLine[]): number {
  return roundMoney(
    cart.reduce((sum, i) => sum + Math.max(0, i.sellQty * i.mrp - (i.lineDiscount || 0)), 0)
  );
}

export function calcSaleTotals(input: {
  cart: CartLine[];
  discount: number;
  taxPercent: number;
}) {
  const subtotal = calcCartSubtotal(input.cart);
  const appliedDiscount =
    input.cart.length === 0 ? 0 : Math.min(Math.max(0, input.discount), subtotal);
  const taxable = Math.max(0, roundMoney(subtotal - appliedDiscount));
  const tax = roundMoney((taxable * input.taxPercent) / 100);
  const total = roundMoney(taxable + tax);
  return { subtotal, appliedDiscount, taxable, tax, total };
}

export function validateLogin(form: { username: string; password: string }) {
  const errors: string[] = [];
  if (!form.username.trim()) errors.push('Username is required');
  if (!form.password) errors.push('Password is required');
  return { ok: errors.length === 0, errors };
}

export function validateMedicine(form: {
  name: string;
  reorder_level: number;
}) {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Medicine name is required');
  if (form.reorder_level < 0) errors.push('Reorder level cannot be negative');
  return { ok: errors.length === 0, errors };
}

export function validateBatch(form: {
  batch_no: string;
  expiry_date: string;
  mrp: number;
  purchase_price: number;
  qty: number;
}) {
  const errors: string[] = [];
  if (!form.batch_no.trim()) errors.push('Batch number is required');
  if (!form.expiry_date) errors.push('Expiry date is required');
  if (form.mrp <= 0) errors.push('MRP must be greater than 0');
  if (form.purchase_price < 0) errors.push('Purchase price cannot be negative');
  if (form.qty < 0) errors.push('Quantity cannot be negative');
  return { ok: errors.length === 0, errors };
}

export function validateSupplier(form: { name: string; phone?: string }) {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Supplier name is required');
  if (form.phone && form.phone.trim() && !/^\d{7,15}$/.test(form.phone.trim())) {
    errors.push('Phone must be 7–15 digits');
  }
  return { ok: errors.length === 0, errors };
}

export function validatePurchase(form: {
  supplier_id: number;
  items: Array<{
    medicine_id: number;
    batch_no: string;
    expiry_date: string;
    qty: number;
    purchase_price: number;
    mrp: number;
  }>;
}) {
  const errors: string[] = [];
  if (!form.supplier_id) errors.push('Supplier is required');
  const validItems = form.items.filter(
    (i) => i.medicine_id && i.batch_no.trim() && i.expiry_date && i.qty > 0
  );
  if (validItems.length === 0) errors.push('At least one purchase line is required');
  for (const item of validItems) {
    if (item.purchase_price < 0) errors.push('Purchase price cannot be negative');
    if (item.mrp <= 0) errors.push('MRP must be greater than 0');
  }
  return { ok: errors.length === 0, errors, validItems };
}

export function validateCustomer(form: { name: string; phone?: string }) {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Customer name is required');
  if (form.phone && form.phone.trim() && !/^\d{7,15}$/.test(form.phone.trim())) {
    errors.push('Phone must be 7–15 digits');
  }
  return { ok: errors.length === 0, errors };
}

export function validateSaleCheckout(form: {
  cart: CartLine[];
  discount: number;
  taxPercent: number;
  paid: number;
}) {
  const errors: string[] = [];
  if (form.cart.length === 0) errors.push('Cart cannot be empty');
  if (form.discount < 0) errors.push('Discount cannot be negative');
  if (form.taxPercent < 0) errors.push('Tax percent cannot be negative');
  if (form.paid < 0) errors.push('Paid amount cannot be negative');
  const totals = calcSaleTotals({
    cart: form.cart,
    discount: form.discount,
    taxPercent: form.taxPercent,
  });
  if (form.discount > totals.subtotal && form.cart.length > 0) {
    // applied discount is capped; warn only if raw exceeds
  }
  return { ok: errors.length === 0, errors, totals };
}

export function validateReturn(form: {
  sale_id: number;
  items: Array<{ sale_item_id: number; qty: number; soldQty: number }>;
}) {
  const errors: string[] = [];
  if (!form.sale_id) errors.push('Sale invoice is required');
  const lines = form.items.filter((i) => i.qty > 0);
  if (lines.length === 0) errors.push('Select at least one item to return');
  for (const line of lines) {
    if (line.qty > line.soldQty) errors.push('Return qty cannot exceed sold qty');
  }
  return { ok: errors.length === 0, errors };
}

export function validateSupplierPayment(form: {
  supplier_id: number;
  amount: number;
  payment_date: string;
}) {
  const errors: string[] = [];
  if (!form.supplier_id) errors.push('Supplier is required');
  if (form.amount <= 0) errors.push('Payment amount must be greater than 0');
  if (!form.payment_date) errors.push('Payment date is required');
  return { ok: errors.length === 0, errors };
}

export function validateSettings(form: {
  shop_name: string;
  tax_percent: string;
  expiry_alert_days: string;
}) {
  const errors: string[] = [];
  if (!form.shop_name.trim()) errors.push('Shop name is required');
  const tax = Number(form.tax_percent);
  if (!Number.isFinite(tax) || tax < 0) errors.push('Tax percent must be a valid number');
  const days = Number(form.expiry_alert_days);
  if (!Number.isFinite(days) || days < 0) errors.push('Expiry alert days must be a valid number');
  return { ok: errors.length === 0, errors };
}

export function validateChatMessage(form: { body: string }) {
  const errors: string[] = [];
  if (!form.body.trim()) errors.push('Message is required');
  if (form.body.trim().length > 2000) errors.push('Message is too long');
  return { ok: errors.length === 0, errors };
}

export function normalizeWhatsAppPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function validateUser(form: {
  username?: string;
  full_name: string;
  password?: string;
  isNew: boolean;
  role: string;
  supplier_id?: number | null;
}) {
  const errors: string[] = [];
  if (form.isNew && !form.username?.trim()) errors.push('Username is required');
  if (!form.full_name.trim()) errors.push('Full name is required');
  if (form.isNew && !form.password) errors.push('Password is required');
  if (form.password && form.password.length < 8) errors.push('Password must be at least 8 characters');
  if (
    !['admin', 'shop', 'supplier', 'delivery', 'cashier', 'pharmacist', 'inventory', 'accountant'].includes(
      form.role
    )
  ) {
    errors.push('Invalid role');
  }
  if ((form.role === 'supplier') && !form.supplier_id) {
    errors.push('Supplier account must be linked to a supplier');
  }
  return { ok: errors.length === 0, errors };
}

export function validatePasswordChange(form: { current: string; next: string }) {
  const errors: string[] = [];
  if (!form.current) errors.push('Current password is required');
  if (!form.next) errors.push('New password is required');
  if (form.next && form.next.length < 8) errors.push('New password must be at least 8 characters');
  if (form.current && form.next && form.current === form.next) {
    errors.push('New password must be different');
  }
  return { ok: errors.length === 0, errors };
}
