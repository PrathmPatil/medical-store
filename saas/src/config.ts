import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.join(__dirname, '../.env') });

export const config = {
  port: Number(process.env.PORT || 8080),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://msm:msm_dev_password@localhost:5432/medical_store_saas',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret',
  webhookSecret: process.env.WEBHOOK_SIGNING_SECRET || 'dev-webhook-secret',
  s3: {
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    bucket: process.env.S3_BUCKET || 'msm-files',
    accessKey: process.env.S3_ACCESS_KEY || 'msmminio',
    secretKey: process.env.S3_SECRET_KEY || 'msmminio_dev_secret',
  },
  smtp: {
    host: process.env.SMTP_HOST || 'localhost',
    port: Number(process.env.SMTP_PORT || 1025),
  },
  providers: {
    whatsapp: process.env.WHATSAPP_PROVIDER || 'stub',
    email: process.env.EMAIL_PROVIDER || 'smtp',
    sms: process.env.SMS_PROVIDER || 'stub',
    payment: process.env.PAYMENT_PROVIDER || 'stub',
  },
  features: {
    mfa: process.env.FEATURE_MFA === 'true',
    multiBranch: process.env.FEATURE_MULTI_BRANCH === 'true',
    sync: process.env.FEATURE_SYNC !== 'false',
  },
};
