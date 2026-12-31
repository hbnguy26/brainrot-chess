import { parseOrigins } from './cors';
import { assertTimeZone } from './day';
import { DEFAULT_FEEDBACK, type FeedbackConfig } from './feedback';

export interface DailyConfig {
  /** IANA time zone whose midnight starts a new challenge. DST-aware. */
  timeZone: string;
  /** Day that is challenge #1. */
  epoch: string;
  /** How many days of challenges to keep generated ahead of time. */
  daysAhead: number;
  /** How old cached daily_stats may be before it is recomputed on read. */
  statsTtlMs: number;
}

export interface Config {
  port: number;
  databaseUrl: string;
  /** Origins allowed to call the API from another site (CORS_ORIGIN, comma-separated, may use https://*.host). */
  corsOrigins: string[];
  daily: DailyConfig;
  feedback: FeedbackConfig;
  /** Google OAuth client id (GOOGLE_CLIENT_ID, public). Unset = no Google sign-in. */
  googleClientId?: string;
  /** Origins Lichess may send a player back to after sign-in (SITE_ORIGIN, comma-separated). */
  siteOrigins: string[];
}

export const DEFAULT_SITE_ORIGINS = ['https://brainrot-chess.vercel.app'];

export const DEFAULT_DAILY: DailyConfig = {
  timeZone: 'America/New_York',
  epoch: '2026-12-06',
  daysAhead: 7,
  statsTtlMs: 5 * 60_000,
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Run `neon env pull` (writes .env.local), or copy .env.example to .env and paste your Neon *pooled* connection string.',
    );
  }
  assertTimeZone(env.DAILY_TIMEZONE ?? DEFAULT_DAILY.timeZone);
  return {
    port: Number(env.PORT ?? 8787),
    databaseUrl,
    corsOrigins: parseOrigins(env.CORS_ORIGIN),
    daily: {
      ...DEFAULT_DAILY,
      timeZone: env.DAILY_TIMEZONE ?? DEFAULT_DAILY.timeZone,
      epoch: env.DAILY_EPOCH ?? DEFAULT_DAILY.epoch,
    },
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || undefined,
    siteOrigins: env.SITE_ORIGIN ? env.SITE_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean) : DEFAULT_SITE_ORIGINS,
    feedback: {
      ...DEFAULT_FEEDBACK,
      emailTo: env.FEEDBACK_EMAIL_TO || undefined,
      resendApiKey: env.RESEND_API_KEY || undefined,
      emailFrom: env.FEEDBACK_EMAIL_FROM || DEFAULT_FEEDBACK.emailFrom,
    },
  };
}
