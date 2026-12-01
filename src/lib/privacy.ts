/** India DPDP Act 2023 / IT Act aligned notices for PharmaCounter. */

export const APP_BRAND = 'PharmaCounter';
export const APP_TAGLINE = 'Medical Store Management';

export const PRIVACY_NOTICE_VERSION = '2026-11-30';

export const PRIVACY_NOTICE_TEXT = `${APP_BRAND} (${APP_TAGLINE}) processes shop and customer data to run billing, inventory, delivery, and sync.

Under India's Digital Personal Data Protection Act, 2023 (DPDP) and the Information Technology Act, 2000:
• We process data only for operating your medical store (billing, stock, suppliers, delivery, support).
• Keep customer phone/name/address accurate; do not collect more personal data than needed.
• Access is role-based; failed logins are rate-limited; shop data is stored separately and encrypted at rest on this device where enabled.
• You (the shop) are the Data Fiduciary for your customers' personal data. ${APP_BRAND} is a processing tool on your device/server.
• Customers may request correction or erasure of their personal data via your shop Settings → Privacy.
• Do not share login credentials. Change default passwords immediately.
• Cloud sync (if enabled) sends operational data to your configured API over HTTPS.

By continuing you confirm you will use this software lawfully and protect personal data.`;

export type PrivacyConsentRecord = {
  version: string;
  accepted_at: string;
  username: string;
};
