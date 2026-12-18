import { env } from '../config/env.js';

/** Nolede identifies itself honestly. Sites that don't want it can block this name. */
export const USER_AGENT = `NoledeBot/2.0 (+${env.SITE_URL}; news digest)`;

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
    const body = res.ok ? await res.text() : '';
    return { status: res.status, url: res.url, body };
  } catch {
    return null;
  }
}

// ── robots.txt ──────────────────────────────────────────────────────────────

interface Rule { allow: boolean; path: string }
const robotsCache = new Map<string, { rules: Rule[]; fetchedAt: number }>();
const ROBOTS_TTL_MS = 12 * 3600_000;

function parseRobots(text: string): Rule[] {
  // Groups of User-agent lines followed by rules. Use our own group if there is one, else '*'.
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && current) {
      if (value) current.rules.push({ allow: key === 'allow', path: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const ours = groups.find((g) => g.agents.some((a) => a.startsWith('noledebot')));
  return (ours ?? groups.find((g) => g.agents.includes('*')))?.rules ?? [];
}

function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + pattern + (anchored ? '$' : '')).test(path);
}

/** True if robots.txt lets us read this URL. A missing or unreadable robots.txt allows everything. */
export async function robotsAllows(url: string): Promise<boolean> {
  const u = new URL(url);
  let entry = robotsCache.get(u.origin);
  if (!entry || Date.now() - entry.fetchedAt > ROBOTS_TTL_MS) {
    const page = await fetchText(`${u.origin}/robots.txt`, 'text/plain', 10_000);
    entry = { rules: page && page.status === 200 ? parseRobots(page.body) : [], fetchedAt: Date.now() };
    robotsCache.set(u.origin, entry);
  }
  const path = u.pathname + u.search;
  // Longest matching rule wins; Allow wins a tie.
  let best: Rule | null = null;
  for (const rule of entry.rules) {
    if (!ruleMatches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
