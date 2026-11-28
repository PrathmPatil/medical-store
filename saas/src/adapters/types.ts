export type SendResult = {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
};

export interface WhatsAppAdapter {
  name: string;
  sendText(input: { to: string; body: string; templateKey?: string }): Promise<SendResult>;
}

export interface EmailAdapter {
  name: string;
  send(input: { to: string; subject: string; html: string }): Promise<SendResult>;
}

export interface SmsAdapter {
  name: string;
  send(input: { to: string; body: string }): Promise<SendResult>;
}

export interface PaymentAdapter {
  name: string;
  createIntent(input: {
    amount: number;
    currency: string;
    reference: string;
    method: 'upi' | 'card' | 'netbanking';
  }): Promise<{ ok: boolean; checkoutUrl?: string; providerRef?: string; error?: string }>;
  verify(input: { providerRef: string }): Promise<{ ok: boolean; status: string; error?: string }>;
}

export interface ObjectStorageAdapter {
  name: string;
  putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ ok: boolean; url?: string; error?: string }>;
  signedGetUrl(key: string, expiresSeconds?: number): Promise<string>;
}
