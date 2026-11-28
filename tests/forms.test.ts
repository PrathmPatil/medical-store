import { describe, expect, it } from 'vitest';
import { formatMoney } from '../src/lib/api';
import {
  calcSaleTotals,
  parseAmount,
  validateBatch,
  validateChatMessage,
  validateCustomer,
  validateLogin,
  validateMedicine,
  validatePasswordChange,
  validatePurchase,
  validateReturn,
  validateSaleCheckout,
  validateSettings,
  validateSupplier,
  validateSupplierPayment,
  validateUser,
  normalizeWhatsAppPhone,
} from '../src/lib/formRules';

describe('formatMoney', () => {
  it('always shows two decimal places', () => {
    expect(formatMoney(0)).toContain('0.00');
    expect(formatMoney(12.5)).toContain('12.50');
  });
});

describe('Login form', () => {
  it('requires username and password', () => {
    expect(validateLogin({ username: '', password: '' }).ok).toBe(false);
    expect(validateLogin({ username: 'admin', password: '' }).ok).toBe(false);
    expect(validateLogin({ username: 'admin', password: 'admin123' }).ok).toBe(true);
  });
});

describe('Medicine form', () => {
  it('requires name and non-negative reorder level', () => {
    expect(validateMedicine({ name: '', reorder_level: 10 }).ok).toBe(false);
    expect(validateMedicine({ name: 'Paracetamol', reorder_level: -1 }).ok).toBe(false);
    expect(validateMedicine({ name: 'Paracetamol', reorder_level: 10 }).ok).toBe(true);
  });
});

describe('Batch form', () => {
  it('validates required batch fields and positive MRP', () => {
    expect(
      validateBatch({
        batch_no: '',
        expiry_date: '2027-01-01',
        mrp: 10,
        purchase_price: 5,
        qty: 1,
      }).ok
    ).toBe(false);
    expect(
      validateBatch({
        batch_no: 'B1',
        expiry_date: '2027-01-01',
        mrp: 0,
        purchase_price: 5,
        qty: 1,
      }).ok
    ).toBe(false);
    expect(
      validateBatch({
        batch_no: 'B1',
        expiry_date: '2027-01-01',
        mrp: 20,
        purchase_price: 12,
        qty: 50,
      }).ok
    ).toBe(true);
  });
});

describe('Supplier form', () => {
  it('requires name and validates phone digits', () => {
    expect(validateSupplier({ name: '' }).ok).toBe(false);
    expect(validateSupplier({ name: 'ABC Pharma', phone: '12ab' }).ok).toBe(false);
    expect(validateSupplier({ name: 'ABC Pharma', phone: '9876543210' }).ok).toBe(true);
  });
});

describe('Purchase form', () => {
  it('requires supplier and at least one valid line', () => {
    expect(
      validatePurchase({
        supplier_id: 0,
        items: [],
      }).ok
    ).toBe(false);
    expect(
      validatePurchase({
        supplier_id: 1,
        items: [
          {
            medicine_id: 1,
            batch_no: 'B1',
            expiry_date: '2027-06-01',
            qty: 10,
            purchase_price: 8,
            mrp: 12,
          },
        ],
      }).ok
    ).toBe(true);
  });
});

describe('Customer form', () => {
  it('requires name and optional valid phone', () => {
    expect(validateCustomer({ name: '' }).ok).toBe(false);
    expect(validateCustomer({ name: 'Ravi', phone: '999' }).ok).toBe(false);
    expect(validateCustomer({ name: 'Ravi', phone: '9876543210' }).ok).toBe(true);
  });
});

describe('POS / Sale checkout form', () => {
  it('rejects empty cart', () => {
    const res = validateSaleCheckout({
      cart: [],
      discount: 0,
      taxPercent: 12,
      paid: 0,
    });
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatch(/Cart/);
  });

  it('calculates payable total with tax and capped discount', () => {
    const totals = calcSaleTotals({
      cart: [{ sellQty: 2, mrp: 100, lineDiscount: 0 }],
      discount: 20,
      taxPercent: 12,
    });
    // subtotal 200 - discount 20 = 180; tax 12% = 21.6; total 201.6
    expect(totals.subtotal).toBe(200);
    expect(totals.appliedDiscount).toBe(20);
    expect(totals.taxable).toBe(180);
    expect(totals.tax).toBe(21.6);
    expect(totals.total).toBe(201.6);
  });

  it('does not apply discount when cart is empty', () => {
    const totals = calcSaleTotals({
      cart: [],
      discount: 50,
      taxPercent: 12,
    });
    expect(totals.appliedDiscount).toBe(0);
    expect(totals.total).toBe(0);
  });

  it('caps discount to subtotal', () => {
    const totals = calcSaleTotals({
      cart: [{ sellQty: 1, mrp: 50 }],
      discount: 999,
      taxPercent: 0,
    });
    expect(totals.appliedDiscount).toBe(50);
    expect(totals.total).toBe(0);
  });

  it('accepts valid checkout payload', () => {
    const res = validateSaleCheckout({
      cart: [{ sellQty: 1, mrp: 100 }],
      discount: 10,
      taxPercent: 12,
      paid: 100.8,
    });
    expect(res.ok).toBe(true);
    expect(res.totals.total).toBe(100.8);
  });
});

describe('Return form', () => {
  it('requires sale and valid return qty', () => {
    expect(validateReturn({ sale_id: 0, items: [] }).ok).toBe(false);
    expect(
      validateReturn({
        sale_id: 1,
        items: [{ sale_item_id: 1, qty: 3, soldQty: 2 }],
      }).ok
    ).toBe(false);
    expect(
      validateReturn({
        sale_id: 1,
        items: [{ sale_item_id: 1, qty: 1, soldQty: 2 }],
      }).ok
    ).toBe(true);
  });
});

describe('Supplier payment form', () => {
  it('requires supplier, amount > 0, and date', () => {
    expect(
      validateSupplierPayment({ supplier_id: 0, amount: 100, payment_date: '2026-07-13' }).ok
    ).toBe(false);
    expect(
      validateSupplierPayment({ supplier_id: 1, amount: 0, payment_date: '2026-07-13' }).ok
    ).toBe(false);
    expect(
      validateSupplierPayment({ supplier_id: 1, amount: 500, payment_date: '2026-07-13' }).ok
    ).toBe(true);
  });
});

describe('Settings form', () => {
  it('requires shop name and numeric tax/expiry days', () => {
    expect(
      validateSettings({ shop_name: '', tax_percent: '12', expiry_alert_days: '30' }).ok
    ).toBe(false);
    expect(
      validateSettings({ shop_name: 'MediCare', tax_percent: 'abc', expiry_alert_days: '30' }).ok
    ).toBe(false);
    expect(
      validateSettings({ shop_name: 'MediCare', tax_percent: '12', expiry_alert_days: '30' }).ok
    ).toBe(true);
  });
});

describe('User form', () => {
  it('validates new and edit user rules', () => {
    expect(
      validateUser({
        isNew: true,
        username: '',
        full_name: 'Shop',
        password: '1234',
        role: 'shop',
      }).ok
    ).toBe(false);
    expect(
      validateUser({
        isNew: true,
        username: 'shop1',
        full_name: 'Shop',
        password: '12',
        role: 'shop',
      }).ok
    ).toBe(false);
    expect(
      validateUser({
        isNew: false,
        full_name: 'Admin',
        role: 'admin',
      }).ok
    ).toBe(true);
    expect(
      validateUser({
        isNew: true,
        username: 'sup1',
        full_name: 'Supplier User',
        password: '1234',
        role: 'supplier',
      }).ok
    ).toBe(false);
    expect(
      validateUser({
        isNew: true,
        username: 'sup1',
        full_name: 'Supplier User',
        password: '1234',
        role: 'supplier',
        supplier_id: 2,
      }).ok
    ).toBe(true);
    expect(
      validateUser({
        isNew: true,
        username: 'rider1',
        full_name: 'Rider',
        password: '1234',
        role: 'delivery',
      }).ok
    ).toBe(true);
  });
});

describe('Chat message form', () => {
  it('requires non-empty message body', () => {
    expect(validateChatMessage({ body: '   ' }).ok).toBe(false);
    expect(validateChatMessage({ body: 'Need stock of Paracetamol' }).ok).toBe(true);
  });

  it('rejects messages over 2000 characters', () => {
    expect(validateChatMessage({ body: 'x'.repeat(2001) }).ok).toBe(false);
    expect(validateChatMessage({ body: 'x'.repeat(2000) }).ok).toBe(true);
  });
});

describe('WhatsApp phone normalization', () => {
  it('strips non-digits and prefixes Indian 10-digit numbers with 91', () => {
    expect(normalizeWhatsAppPhone('9876543210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('919876543210')).toBe('919876543210');
  });
});

describe('Password change form', () => {
  it('requires different current and new passwords', () => {
    expect(validatePasswordChange({ current: '', next: 'abcd' }).ok).toBe(false);
    expect(validatePasswordChange({ current: 'old', next: 'old' }).ok).toBe(false);
    expect(validatePasswordChange({ current: 'old', next: 'newpass' }).ok).toBe(true);
  });
});

describe('parseAmount helper', () => {
  it('parses numeric strings safely', () => {
    expect(parseAmount('10')).toBe(10);
    expect(parseAmount('010')).toBe(10);
    expect(parseAmount('abc')).toBe(0);
  });
});
