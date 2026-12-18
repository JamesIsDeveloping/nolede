import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Local development reads the repo-root .env. In Docker the variables come from compose.
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(value) ? value : fallback;
}

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: int('PORT', 3000),
  MONGODB_URI: process.env.MONGODB_URI ?? 'mongodb://localhost:27017/nolede',

  // Google Gemini (free tier). Without a key Nolede still runs and shows the outlets' own summaries.
  GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? '',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
  // Our own ceiling, well under the free tier's. A normal day uses about 40 requests.
  /** A stronger model for the two judgement calls per update: grouping duplicates and ranking. */
  GEMINI_JUDGE_MODEL: process.env.GEMINI_JUDGE_MODEL || 'gemini-flash-latest',
  GEMINI_MAX_REQUESTS_PER_DAY: int('GEMINI_MAX_REQUESTS_PER_DAY', 100),
  // Minimum gap between requests, to stay under the free tier's per-minute limit.
  GEMINI_MIN_GAP_MS: int('GEMINI_MIN_GAP_MS', 7000),

  // When to update, in New Zealand time (cron syntax, semicolon-separated for several).
  CRON_SCHEDULE: process.env.CRON_SCHEDULE || '30 6,12,17,21 * * *',
  TIMEZONE: process.env.TIMEZONE || 'Pacific/Auckland',

  // Used in the User-Agent so news sites can see who is reading their feeds.
  SITE_URL: process.env.SITE_URL || 'https://nolede.satherley.org',
};
