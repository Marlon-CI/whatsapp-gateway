import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().default('postgres://gateway:gateway@localhost:5432/gateway'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  // Protects the /admin routes used by the platform operator.
  ADMIN_TOKEN: z.string().min(24, 'ADMIN_TOKEN must be at least 24 characters'),
  // 32-byte key, base64, used to encrypt Meta business tokens at rest.
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64'),
  BRAND_NAME: z.string().default('ChatShout'),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  META_APP_ID: z.string().default(''),
  META_APP_SECRET: z.string().default(''),
  META_WEBHOOK_VERIFY_TOKEN: z.string().default(''),
  // Configuration id of the Embedded Signup flow, created in the Meta app dashboard.
  META_ES_CONFIG_ID: z.string().default(''),
  META_GRAPH_VERSION: z.string().default('v25.0'),
  // SMS fallback for broadcasts, through SMSShout. Empty: no fallback.
  SMS_FALLBACK_URL: z.string().default(''),
  SMS_FALLBACK_TOKEN: z.string().default(''),
  SMS_FALLBACK_SENDER: z.string().default('ChatShout'),
  // AI agent add-on (Claude). Empty: AI steps hand the conversation to a colleague.
  ANTHROPIC_API_KEY: z.string().default(''),
  META_GRAPH_BASE_URL: z.string().url().default('https://graph.facebook.com'),
  // Which backend new companies use: Meta Cloud API directly, or YCloud (Partner Direct Link).
  // The Lucelence admin can change it per company.
  MESSAGING_PROVIDER: z.enum(['meta', 'ycloud']).default('meta'),
  YCLOUD_API_KEY: z.string().default(''),
  // Signing secret (whsec_...) of the webhook endpoint created in the YCloud console.
  YCLOUD_WEBHOOK_SECRET: z.string().default(''),
  YCLOUD_BASE_URL: z.string().url().default('https://api.ycloud.com/v2'),
  // The operator dashboard warns when the prepaid YCloud balance (USD) drops below this.
  YCLOUD_LOW_BALANCE_USD: z.coerce.number().default(100),
  // Margin added to Meta's charges when they are passed on to clients on the invoice, in percent.
  META_CHARGES_MARKUP_PCT: z.coerce.number().min(0).default(0),
  // Language of YCloud's hosted signup page: en_US, es_ES, pt_BR, id_ID, ru_RU or zh_CN.
  YCLOUD_SIGNUP_LOCALE: z.enum(['en_US', 'es_ES', 'pt_BR', 'id_ID', 'ru_RU', 'zh_CN']).default('en_US'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return parsed.data;
}
