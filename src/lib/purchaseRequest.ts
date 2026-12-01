export type PurchaseRequestLine = {
  medicine_id: number;
  name: string;
  qty: number;
  unit?: string;
};

export function composePurchaseRequestMessage(input: {
  shopName: string;
  shopPhone?: string;
  supplierName?: string;
  poNo?: string;
  lines: PurchaseRequestLine[];
}) {
  const header = [
    `Purchase request from ${input.shopName || 'PharmaCounter'}`,
    input.poNo ? `PO: ${input.poNo}` : null,
    input.supplierName ? `Supplier: ${input.supplierName}` : null,
    input.shopPhone ? `Shop phone: ${input.shopPhone}` : null,
    '',
    'Please supply:',
  ]
    .filter(Boolean)
    .join('\n');

  const body = input.lines
    .map((line, index) => {
      const unit = line.unit ? ` ${line.unit}` : '';
      return `${index + 1}. ${line.name} × ${line.qty}${unit}`;
    })
    .join('\n');

  return `${header}\n${body}\n\nPlease confirm availability, rates, and ETA. Thank you.`;
}

export function mailtoPurchaseRequest(input: {
  email: string;
  shopName: string;
  poNo?: string;
  body: string;
}) {
  const subject = encodeURIComponent(
    input.poNo
      ? `Purchase order ${input.poNo} from ${input.shopName || 'PharmaCounter'}`
      : `Purchase request from ${input.shopName || 'PharmaCounter'}`
  );
  return `mailto:${encodeURIComponent(input.email)}?subject=${subject}&body=${encodeURIComponent(input.body)}`;
}
