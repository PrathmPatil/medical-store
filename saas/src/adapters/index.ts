import { config } from '../config';
import type {
  EmailAdapter,
  ObjectStorageAdapter,
  PaymentAdapter,
  SmsAdapter,
  WhatsAppAdapter,
} from './types';

const stubWhatsApp: WhatsAppAdapter = {
  name: 'stub-whatsapp',
  async sendText(input) {
    console.log('[whatsapp:stub]', input.to, input.body.slice(0, 80));
    return { ok: true, providerMessageId: `wa_stub_${Date.now()}` };
  },
};

const stubSms: SmsAdapter = {
  name: 'stub-sms',
  async send(input) {
    console.log('[sms:stub]', input.to, input.body.slice(0, 80));
    return { ok: true, providerMessageId: `sms_stub_${Date.now()}` };
  },
};

const smtpEmail: EmailAdapter = {
  name: 'smtp',
  async send(input) {
    // Mailpit / local SMTP — log until nodemailer is wired in Phase 1
    console.log('[email:smtp]', config.smtp.host, input.to, input.subject);
    return { ok: true, providerMessageId: `email_stub_${Date.now()}` };
  },
};

const stubPayment: PaymentAdapter = {
  name: 'stub-payment',
  async createIntent(input) {
    return {
      ok: true,
      checkoutUrl: `https://payments.example.local/checkout/${input.reference}`,
      providerRef: `pay_stub_${input.reference}`,
    };
  },
  async verify(input) {
    return { ok: true, status: 'recorded', error: undefined };
  },
};

const stubStorage: ObjectStorageAdapter = {
  name: 'stub-s3',
  async putObject(input) {
    console.log('[s3:stub] put', input.key, input.contentType, input.body.length);
    return { ok: true, url: `${config.s3.endpoint}/${config.s3.bucket}/${input.key}` };
  },
  async signedGetUrl(key) {
    return `${config.s3.endpoint}/${config.s3.bucket}/${key}?X-Amz-Signature=stub`;
  },
};

export const adapters = {
  whatsapp: stubWhatsApp,
  email: smtpEmail,
  sms: stubSms,
  payment: stubPayment,
  storage: stubStorage,
};

export type { WhatsAppAdapter, EmailAdapter, SmsAdapter, PaymentAdapter, ObjectStorageAdapter };
