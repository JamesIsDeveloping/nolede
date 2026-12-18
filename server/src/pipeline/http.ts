import { env } from '../config/env.js';

/** Nolede identifies itself honestly. Sites that don't want it can block this name. */
export const USER_AGENT = `NoledeBot/2.0 (+${env.SITE_URL}; news digest)`;

const MAX_BYTES = 5_000_000;

export interface Page {
  status: number;
  url: string;
  body: string;
}

export async function fetchText(url: string, accept: string, timeoutMs = 20_000): Promise<Page | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'en-NZ,en;q=0.8' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Refuse anything absurdly large rather than run out of memory on it.
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > MAX_BYTES) {
      await res.body?.cancel();
      return { status: 413, url: res.url, body: '' };
    }
    const body = res.ok ? (await res.text()).slice(0, MAX_BYTES) : '';
    return { status: res.status, url: res.url, body };
  } catch {
    return null;
  }
}

// ── robots.txt ──────────────────────────────────────────────────────────────

interface Rule { allow: boolean; path: string }
interface Robots { rules: Rule[]; aiInput: boolean; fetchedAt: number; ttl: number }
const robotsCache = new Map<string, Robots>();
const ROBOTS_TTL_MS = 12 * 3600_000;

/**
 * Parse the rules that apply to us (our own group if there is one, else '*'), and any
 * Content-Signal line (https://contentsignals.org) that says the site's content must not be
 * used as AI input. Summarising with Gemini is exactly that, so such a site is left out.
 */
function parseRobots(text: string): { rules: Rule[]; aiInput: boolean } {
  type Group = { agents: string[]; rules: Rule[]; signals: string[] };
  const groups: Group[] = [];
  const globalSignals: string[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], signals: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if ((key === 'allow' || key === 'disallow') && current) {
      if (value) current.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'content-signal') {
      (current ? current.signals : globalSignals).push(value.toLowerCase());
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => a.startsWith('noledebot')));
  const applicable = ours.length ? ours : groups.filter((g) => g.agents.includes('*'));
  const signals = [...globalSignals, ...applicable.flatMap((g) => g.signals)];
  return {
    rules: applicable.flatMap((g) => g.rules),
    aiInput: !signals.some((sig) => /(^|[\s,])ai-input\s*=\s*no\b/.test(sig)),
  };
}

function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + pattern + (anchored ? '$' : '')).test(path);
}

async function robotsFor(origin: string): Promise<Robots> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < cached.ttl) return cached;
  const page = await fetchText(`${origin}/robots.txt`, 'text/plain', 10_000);
  let entry: Robots;
  if (page && page.status === 200) {
    entry = { ...parseRobots(page.body), fetchedAt: Date.now(), ttl: ROBOTS_TTL_MS };
  } else if (!page || page.status >= 500) {
    // Site trouble: read nothing there for an hour (what search engines do too).
    entry = { rules: [{ allow: false, path: '/' }], aiInput: true, fetchedAt: Date.now(), ttl: 3600_000 };
  } else {
    // No robots.txt (404 and similar): no restrictions.
    entry = { rules: [], aiInput: true, fetchedAt: Date.now(), ttl: ROBOTS_TTL_MS };
  }
  robotsCache.set(origin, entry);
  return entry;
}

export interface RobotsPolicy {
  /** robots.txt lets us read this URL. */
  allowed: boolean;
  /** The site hasn't asked (Content-Signal: ai-input=no) for its content to be kept out of AI tools. */
  aiInput: boolean;
}

export async function robotsPolicy(url: string): Promise<RobotsPolicy> {
  const u = new URL(url);
  const robots = await robotsFor(u.origin);
  const path = u.pathname + u.search;
  // Longest matching rule wins; Allow wins a tie.
  let best: Rule | null = null;
  for (const rule of robots.rules) {
    if (!ruleMatches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return { allowed: best ? best.allow : true, aiInput: robots.aiInput };
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
