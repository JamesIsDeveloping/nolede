import { GoogleGenAI, ApiError } from '@google/genai';
import { env } from '../config/env.js';
import { sleep } from './http.js';

/** Thrown when Gemini can't be used right now (no key, our daily cap, or Google's quota). */
export class AiUnavailable extends Error {}

/** Google is overloaded (it said so, even after retrying). Nothing is wrong with the request: try again next update. */
export class GeminiBusy extends Error {}

// v1beta: the "-latest" model aliases and JSON-schema output are only on the beta API.
const client = env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, apiVersion: 'v1beta' }) : null;

// Google's free-tier daily quotas reset at midnight Pacific time; count ours the same way.
function pacificDay(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

function msUntilPacificMidnight(): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return ((24 * 60 - (h * 60 + m)) + 5) * 60_000;
}

const state = { day: pacificDay(), used: 0, lastAt: 0, blockedUntil: 0, blockedReason: '', googleDailyLimit: 0 };

/** Start of today in Pacific time, when Google's daily quotas reset. */
export function pacificDayStart(): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date());
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return new Date(Date.now() - ((n('hour') * 60 + n('minute')) * 60 + n('second')) * 1000);
}

/**
 * Requests already made today, counted from the update records. Keeps the daily cap honest across
 * restarts and between the server and the admin command (separate processes).
 */
export function noteRequestsSoFarToday(count: number): void {
  aiStatus();
  state.used = Math.max(state.used, count);
}

/** Requests left today under Nolede's own cap. */
export function requestsLeftToday(): number {
  aiStatus();
  return Math.max(0, env.GEMINI_MAX_REQUESTS_PER_DAY - state.used);
}

/** Models Google said don't exist, until when to stop asking for them. */
const missingModels = new Map<string, number>();

export function aiStatus(): { ok: boolean; reason: string; usedToday: number } {
  if (state.day !== pacificDay()) Object.assign(state, { day: pacificDay(), used: 0 });
  if (!client) return { ok: false, reason: 'No Gemini API key is set', usedToday: 0 };
  if (Date.now() < state.blockedUntil) return { ok: false, reason: state.blockedReason, usedToday: state.used };
  if (state.used >= env.GEMINI_MAX_REQUESTS_PER_DAY) {
    return { ok: false, reason: `Reached Nolede's own limit of ${env.GEMINI_MAX_REQUESTS_PER_DAY} Gemini requests today`, usedToday: state.used };
  }
  return { ok: true, reason: '', usedToday: state.used };
}

/** Seconds Google asks us to wait, from a 429 error's details. */
function retryDelayMs(err: ApiError): number | null {
  const match = /retry(?:Delay"?:\s*"|\s+in\s+)(\d+(?:\.\d+)?)s/i.exec(err.message);
  return match ? Math.ceil(Number(match[1]) * 1000) : null;
}

export interface JsonRequest {
  label: string;
  /** Defaults to GEMINI_MODEL. */
  model?: string;
  /** Tries when Google says it's overloaded (5xx). Each try counts as a request. */
  tries?: number;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
}

/**
 * One Gemini request that must return JSON matching `schema`.
 * Spaces requests out, retries brief rate limits and server errors, and stops for the day on a daily quota.
 */
export async function generateJson<T>(req: JsonRequest, counter?: { requests: number }): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const status = aiStatus();
    if (!status.ok || !client) throw new AiUnavailable(status.reason);
    const model = req.model ?? env.GEMINI_MODEL;
    if ((missingModels.get(model) ?? 0) > Date.now()) throw new AiUnavailable(`Gemini model "${model}" was not found`);

    const wait = state.lastAt + env.GEMINI_MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    state.lastAt = Date.now();
    state.used++;
    if (counter) counter.requests++;

    try {
      const res = await client.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          temperature: 0.2,
          maxOutputTokens: req.maxOutputTokens ?? 4096,
          responseMimeType: 'application/json',
          responseJsonSchema: req.schema,
        },
      });
      const usage = res.usageMetadata;
      const finish = res.candidates?.[0]?.finishReason;
      console.log(
        `[gemini] ${req.label} (${res.modelVersion ?? model}): ${Date.now() - state.lastAt} ms, ${usage?.promptTokenCount ?? '?'} in, ` +
          `${usage?.candidatesTokenCount ?? '?'} out, ${usage?.thoughtsTokenCount ?? 0} thinking` +
          (finish && finish !== 'STOP' ? `, stopped: ${finish}` : '') + ` (request ${state.used} today)`,
      );
      const text = res.text ?? '';
      try {
        if (finish === 'MAX_TOKENS') throw new Error('cut off');
        return JSON.parse(text) as T;
      } catch {
        if (attempt >= 2) throw new Error(`${req.label}: Gemini returned unreadable JSON${finish ? ` (${finish})` : ''}`);
        continue;
      }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.status === 429) {
        if (/PerDay|per day|daily/i.test(err.message)) {
          // Google names the limit in the error ("limit: 20"); log it so the cap can be set to match.
          const limit = /limit:\s*(\d+)/i.exec(err.message);
          if (limit) state.googleDailyLimit = Number(limit[1]);
          console.warn(`[gemini] Google's free daily limit reached after ${state.used} requests today` +
            (limit ? ` (Google's limit: ${limit[1]} a day)` : ''));
          state.blockedUntil = Date.now() + msUntilPacificMidnight();
          state.blockedReason = "Gemini's free daily limit was reached; it resets overnight";
          throw new AiUnavailable(state.blockedReason);
        }
        if (attempt >= 4) throw new AiUnavailable('Gemini kept saying "too many requests"');
        await sleep(retryDelayMs(err) ?? 30_000 * attempt);
        continue;
      }
      if (err.status >= 500) {
        if (attempt < (req.tries ?? 3)) {
          await sleep(20_000 * attempt);
          continue;
        }
        throw new GeminiBusy(`Gemini was too busy (Google said ${err.status})`);
      }
      if (err.status === 400 && /location is not supported|billing/i.test(err.message)) {
        state.blockedUntil = Date.now() + 24 * 3600_000;
        state.blockedReason = "Gemini's free tier refused requests from this server's location";
        throw new AiUnavailable(state.blockedReason);
      }
      if (err.status === 404) {
        // Wrong model name or API version: every request for it would fail the same way, so stop
        // asking for that model for an hour, and don't count it against the articles.
        missingModels.set(model, Date.now() + 3600_000);
        console.error(`[gemini] ${err.message.slice(0, 200)}`);
        throw new AiUnavailable(`Gemini model "${model}" was not found`);
      }
      if (err.status === 401 || err.status === 403) {
        state.blockedUntil = Date.now() + 3600_000;
        state.blockedReason = 'Google rejected the Gemini API key';
        throw new AiUnavailable(state.blockedReason);
      }
      throw new Error(`${req.label}: Gemini error ${err.status}: ${err.message.slice(0, 200)}`);
    }
  }
}
