import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export type InvoiceOcrLine = {
  medicine_name: string;
  hsn?: string;
  batch_no?: string;
  expiry_date?: string;
  qty?: number;
  free_qty?: number;
  purchase_price?: number;
  mrp?: number;
  tax_percent?: number;
};

export type InvoiceOcrExtract = {
  dealer_name: string;
  supplier_gstin?: string;
  supplier_phone?: string;
  invoice_no?: string;
  invoice_date?: string;
  bill_discount?: number;
  tax_percent?: number;
  lines: InvoiceOcrLine[];
};

const OCR_PROMPT = `Extract GST pharmaceutical purchase invoice fields from this image.
Return ONLY valid JSON with this exact shape (no markdown):
{
  "dealer_name": string,
  "supplier_gstin": string | optional,
  "supplier_phone": string | optional,
  "invoice_no": string | optional,
  "invoice_date": "YYYY-MM-DD" | optional,
  "bill_discount": number | optional,
  "tax_percent": number | optional,
  "lines": [{
    "medicine_name": string,
    "hsn": string | optional,
    "batch_no": string | optional,
    "expiry_date": "YYYY-MM-DD" | optional,
    "qty": number | optional,
    "free_qty": number | optional,
    "purchase_price": number | optional,
    "mrp": number | optional,
    "tax_percent": number | optional
  }]
}
Rules:
- dealer_name is the SELLER / supplier at the top of the bill (not the buyer/To party).
- qty is paid quantity only; Free / scheme / bonus quantity goes in free_qty (0 if none).
- purchase_price is the unit Rate (tax-exclusive), NOT the line Amount.
- mrp is M.R.P.
- Convert expiry like 7/28 or 07/28 to the last day of that month as YYYY-MM-DD (e.g. 2028-07-31).
- Header tax_percent when the bill uses one GST rate (e.g. 5). Also set line tax_percent when shown per line.
- bill_discount is the invoice-level discount AMOUNT in rupees (not a percent).
- Ignore bank details, QR codes, salesman, and buyer/ship-to blocks.
Use empty string / omit unknowns. Prefer numbers for qty and prices.`;

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function asOptionalString(v: unknown): string | undefined {
  const s = asString(v);
  return s || undefined;
}

function asOptionalNumber(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** Normalize pharma expiry forms (7/28, 07/2028, 2028-07) to YYYY-MM-DD end-of-month. */
export function normalizeExpiryDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  let month: number | null = null;
  let year: number | null = null;

  const my = s.match(/^(\d{1,2})[\/\-](\d{2}|\d{4})$/);
  if (my) {
    month = Number(my[1]);
    year = Number(my[2]);
    if (year < 100) year += 2000;
  } else {
    const ym = s.match(/^(\d{4})[\/\-](\d{1,2})$/);
    if (ym) {
      year = Number(ym[1]);
      month = Number(ym[2]);
    }
  }

  if (!month || !year || month < 1 || month > 12) return s;
  const lastDay = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/** Validate / normalize model JSON into the shared OCR contract. */
export function parseInvoiceOcrExtract(raw: unknown): InvoiceOcrExtract {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const linesRaw = Array.isArray(obj.lines) ? obj.lines : [];
  const lines: InvoiceOcrLine[] = linesRaw.map((line) => {
    const row = (line && typeof line === 'object' ? line : {}) as Record<string, unknown>;
    return {
      medicine_name: asString(row.medicine_name),
      hsn: asOptionalString(row.hsn),
      batch_no: asOptionalString(row.batch_no),
      expiry_date: normalizeExpiryDate(asOptionalString(row.expiry_date)),
      qty: asOptionalNumber(row.qty),
      free_qty: asOptionalNumber(row.free_qty),
      purchase_price: asOptionalNumber(row.purchase_price),
      mrp: asOptionalNumber(row.mrp),
      tax_percent: asOptionalNumber(row.tax_percent),
    };
  });
  return {
    dealer_name: asString(obj.dealer_name),
    supplier_gstin: asOptionalString(obj.supplier_gstin),
    supplier_phone: asOptionalString(obj.supplier_phone),
    invoice_no: asOptionalString(obj.invoice_no),
    invoice_date: asOptionalString(obj.invoice_date),
    bill_discount: asOptionalNumber(obj.bill_discount),
    tax_percent: asOptionalNumber(obj.tax_percent),
    lines,
  };
}

export function emptyInvoiceOcrExtract(): InvoiceOcrExtract {
  return { dealer_name: '', lines: [] };
}

export function getInvoiceScansDir(): string {
  const dir = path.join(app.getPath('userData'), 'invoice-scans');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Reject path traversal — only files under invoice-scans/ may be OCR'd. */
export function assertInvoiceScanPath(imagePath: string): string {
  const root = path.resolve(getInvoiceScansDir());
  const resolved = path.resolve(imagePath);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Image path is outside the invoice-scans folder');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('Image not found');
  }
  return resolved;
}

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error('OCR response was not valid JSON');
  }
}

export type OcrSettings = {
  ocr_api_base_url: string;
  ocr_api_key: string;
  ocr_model: string;
};

/**
 * OpenAI-compatible vision chat. Without an API key, returns an empty draft
 * so the user can still enter lines manually offline.
 */
export async function extractInvoiceFromImage(
  imagePath: string,
  settings: OcrSettings
): Promise<{ extract: InvoiceOcrExtract; rawText: string; skipped: boolean }> {
  const key = settings.ocr_api_key?.trim();
  if (!key) {
    return { extract: emptyInvoiceOcrExtract(), rawText: '', skipped: true };
  }

  const base = (settings.ocr_api_base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = settings.ocr_model?.trim() || 'gpt-4o-mini';
  const buf = fs.readFileSync(imagePath);
  const dataUrl = `data:${mimeFromPath(imagePath)};base64,${buf.toString('base64')}`;

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: OCR_PROMPT },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`OCR API error ${res.status}: ${body.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawText = data.choices?.[0]?.message?.content ?? '';
  const parsed = extractJsonObject(rawText || '{}');
  return { extract: parseInvoiceOcrExtract(parsed), rawText, skipped: false };
}
