import "dotenv/config";
import { z } from "zod";
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  FIELD_ENCRYPTION_KEY: z.string().min(32),
  FIELD_ENCRYPTION_KEY_VERSION: z.string().regex(/^[0-9a-f]{2}$/).default('01'),
  FIELD_ENCRYPTION_KEYRING_JSON: z.string().optional(),
  SEED_ADMIN_EMAIL: z.string().email(),
  SEED_ADMIN_PASSWORD: z.string().min(12),
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.string().email().optional(),
  FRONTEND_URL: z.string().url(),
  UPLOAD_DIR: z.string().min(1),
  DOCUMENT_MAX_SIZE_MB: z.coerce.number().positive().max(100).default(10),
  DOCUMENT_ALLOWED_MIME_TYPES: z
    .string()
    .default("application/pdf,image/jpeg,image/png"),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().optional(),
  WHATSAPP_TEMPLATE_NAME: z.string().optional(),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default("en"),
  WHATSAPP_CRM_NAME: z.string().default("Kuvik Loans CRM"),
  WHATSAPP_WORKER_POLL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60000)
    .default(5000),
});
export const env = schema.parse(process.env);
