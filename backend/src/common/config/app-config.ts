import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** DI token for the validated configuration. */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Default for dev machines (matches docker-compose.yml). */
export const DEFAULT_DATABASE_URL = 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu';

export const DEFAULT_AUTH0_CONNECTION = 'shisetsu-users';
export const DEFAULT_SESSION_TTL_DAYS = 30;
/** Mail defaults point at Mailpit of docker-compose.yml (dev). */
export const DEFAULT_MAIL_SMTP_HOST = 'localhost';
export const DEFAULT_MAIL_SMTP_PORT = 1025;
export const DEFAULT_MAIL_FROM = 'no-reply@shisetsu.local';
/** Web app address used in emailed links (Expo web dev server). */
export const DEFAULT_APP_WEB_URL = 'http://localhost:8081';
/** Redis of docker-compose.yml (realtime fan-out between servers + missed-event log). */
export const DEFAULT_REDIS_URL = 'redis://localhost:6379';

const blankToUndefined = (v: unknown): unknown =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

/** Empty string → undefined, so `AUTH0_DOMAIN=` in .env counts as "not set". */
const optionalText = z.preprocess(blankToUndefined, z.string().trim().optional());

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must start with postgresql://')
    .default(DEFAULT_DATABASE_URL),
  CORS_ORIGINS: z.string().default('http://localhost:8081'),
  // Accepts `tenant.jp.auth0.com` as well as `https://tenant.jp.auth0.com/` (as copied from the
  // dashboard); the scheme and trailing slash are dropped and the call always uses https.
  AUTH0_DOMAIN: optionalText.pipe(
    z
      .string()
      .transform((v) => v.replace(/^https?:\/\//i, '').replace(/\/+$/, ''))
      .pipe(z.string().regex(/^[a-z0-9.-]+$/i, 'must be a host name without path'))
      .optional(),
  ),
  AUTH0_CLIENT_ID: optionalText,
  AUTH0_CLIENT_SECRET: optionalText,
  AUTH0_CONNECTION: optionalText,
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(DEFAULT_SESSION_TTL_DAYS),
  MAIL_SMTP_HOST: optionalText.pipe(z.string().default(DEFAULT_MAIL_SMTP_HOST)),
  MAIL_SMTP_PORT: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(65535).default(DEFAULT_MAIL_SMTP_PORT),
  ),
  // true = TLS from the first byte (port 465); false = plain, upgraded by STARTTLS when offered.
  MAIL_SMTP_SECURE: optionalText.pipe(
    z
      .string()
      .regex(/^(true|false|1|0)$/i, 'must be true or false')
      .transform((v) => v === '1' || v.toLowerCase() === 'true')
      .default(false),
  ),
  MAIL_SMTP_USER: optionalText,
  MAIL_SMTP_PASS: optionalText,
  MAIL_FROM: optionalText.pipe(z.email('must be an email address').default(DEFAULT_MAIL_FROM)),
  // Base of links in emails (e.g. password reset): http(s), no query or fragment.
  APP_WEB_URL: optionalText.pipe(
    z
      .string()
      .regex(/^https?:\/\/[^\s?#]+$/i, 'must be an http(s) URL without query or fragment')
      .transform((v) => v.replace(/\/+$/, ''))
      .default(DEFAULT_APP_WEB_URL),
  ),
  // redis:// or rediss:// (TLS), with a host; optional database index 0-15.
  REDIS_URL: optionalText.pipe(
    z
      .string()
      .regex(
        /^rediss?:\/\/([^\s/@]+@)?[^\s/:@]+(:\d{1,5})?(\/([0-9]|1[0-5]))?\/?$/i,
        'must be a redis or rediss URL with a host (database 0-15)',
      )
      .default(DEFAULT_REDIS_URL),
  ),
});

export interface Auth0Config {
  domain: string;
  clientId: string;
  clientSecret: string;
  connection: string;
}

export interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  /** null when no SMTP login is configured (Mailpit in dev). */
  auth: { user: string; pass: string } | null;
  from: string;
}

export interface AppConfig {
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
  /** null when AUTH0_DOMAIN, AUTH0_CLIENT_ID or AUTH0_CLIENT_SECRET is missing (login → 503). */
  auth0: Auth0Config | null;
  sessionTtlDays: number;
  mail: MailConfig;
  /** Web app base URL without a trailing slash (links in emails). */
  appWebUrl: string;
  redisUrl: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Only variable names and rule messages; never the values (they may be secrets).
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment variables — ${issues}`);
  }
  const d = parsed.data;
  if (Boolean(d.MAIL_SMTP_USER) !== Boolean(d.MAIL_SMTP_PASS)) {
    throw new Error(
      'Invalid environment variables — MAIL_SMTP_USER and MAIL_SMTP_PASS must be set together',
    );
  }
  const auth0 =
    d.AUTH0_DOMAIN && d.AUTH0_CLIENT_ID && d.AUTH0_CLIENT_SECRET
      ? {
          domain: d.AUTH0_DOMAIN,
          clientId: d.AUTH0_CLIENT_ID,
          clientSecret: d.AUTH0_CLIENT_SECRET,
          connection: d.AUTH0_CONNECTION ?? DEFAULT_AUTH0_CONNECTION,
        }
      : null;
  return {
    port: d.PORT,
    databaseUrl: d.DATABASE_URL,
    corsOrigins: d.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    auth0,
    sessionTtlDays: d.SESSION_TTL_DAYS,
    mail: {
      host: d.MAIL_SMTP_HOST,
      port: d.MAIL_SMTP_PORT,
      secure: d.MAIL_SMTP_SECURE,
      auth:
        d.MAIL_SMTP_USER && d.MAIL_SMTP_PASS
          ? { user: d.MAIL_SMTP_USER, pass: d.MAIL_SMTP_PASS }
          : null,
      from: d.MAIL_FROM,
    },
    appWebUrl: d.APP_WEB_URL,
    redisUrl: d.REDIS_URL,
  };
}

/** Loads backend/.env when present (optional). Variables already in the environment are kept. */
export function loadEnvFileIfPresent(dir: string = process.cwd()): void {
  const file = join(dir, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}
