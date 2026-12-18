import { load } from 'cheerio';
import type { Source } from '../sources/index.js';
import { fetchText } from './http.js';

export interface FeedEntry {
  url: string;
  source: Source;
  title: string;
  teaser: string;
  /** Longer text some feeds include (content:encoded / Atom content). */
  content: string;
  publishedAt: Date | null;
}

/** Strip HTML and squeeze whitespace. */
export function plainText(html: string): string {
  if (!html) return '';
  const text = /[<&]/.test(html) ? load(`<div>${html}</div>`)('div').first().text() : html;
  return text.replace(/\s+/g, ' ').trim();
}

/** Drop the query string and fragment (tracking parameters) so the same article always has one URL. */
export function cleanUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A wall-clock time in New Zealand as a real instant (handles daylight saving). */
function nzTime(year: number, month: number, day: number, hour: number, minute: number): Date {
  const guess = Date.UTC(year, month, day, hour, minute);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Pacific/Auckland', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess - (shown - guess));
}

function date(value: string | undefined): Date | null {
  if (!value) return null;
  const v = value.trim();
  const d = new Date(v);
  if (!Number.isNaN(d.getTime())) return d;
  // interest.co.nz writes NZ time like "18th Dec 26, 3:59pm".
  const m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?\s+(\d{2}|\d{4}),?\s+(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(v);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.toLowerCase());
    if (month < 0) return null;
    const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const hour = (Number(m[4]) % 12) + (m[6]!.toLowerCase() === 'pm' ? 12 : 0);
    return nzTime(year, month, Number(m[1]), hour, Number(m[5]));
  }
  return null;
}

export interface FeedResult {
  entries: FeedEntry[];
  /** Why the feed gave nothing usable, in a few words. */
  problem?: string;
}

/** Read one feed. Never throws: a broken, moved or blocked feed just yields no entries and a reason. */
export async function readFeed(source: Source, feedUrl: string): Promise<FeedResult> {
  const page = await fetchText(feedUrl, 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5');
  if (!page) return { entries: [], problem: 'no response' };
  if (page.status !== 200 || !page.body) return { entries: [], problem: `HTTP ${page.status}` };

  try {
    const entries = source.kind === 'sitemap' ? parseSitemap(source, page.body) : parseFeed(source, page.body);
    return entries.length ? { entries } : { entries: [], problem: 'no articles in the feed' };
  } catch (err) {
    return { entries: [], problem: `unreadable feed (${(err as Error).message.slice(0, 60)})` };
  }
}

function parseFeed(source: Source, xml: string): FeedEntry[] {
  const $ = load(xml, { xml: true });
  const entries: FeedEntry[] = [];
  const isAtom = $('feed > entry').length > 0;
  const nodes = isAtom ? $('feed > entry') : $('item');

  nodes.each((_, node) => {
    const el = $(node);
    let link = '';
    if (isAtom) {
      link = el.find('link[rel="alternate"]').attr('href') ?? el.find('link').first().attr('href') ?? '';
    } else {
      link = el.children('link').first().text() || '';
      if (!link) {
        const guid = el.children('guid').first();
        if (/^https?:\/\//.test(guid.text().trim())) link = guid.text();
      }
    }
    const url = cleanUrl(link);
    if (!url || !wanted(source, url)) return;
    const title = plainText(el.children('title').first().text());
    if (!title) return;

    const contentEncoded = el.children('content\\:encoded').first().text();
    entries.push({
      url,
      source,
      title,
      teaser: plainText(isAtom ? el.children('summary').first().text() : el.children('description').first().text()),
      content: plainText(isAtom ? el.children('content').first().text() : contentEncoded),
      publishedAt: date(
        isAtom
          ? el.children('published').first().text() || el.children('updated').first().text()
          : el.children('pubDate').first().text() || el.children('dc\\:date').first().text(),
      ),
    });
  });

  // Newest first, then cap.
  entries.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return entries.slice(0, source.maxPerFeed);
}

function wanted(source: Source, url: string): boolean {
  if (source.skip && source.skip.test(url)) return false;
  if (source.only && !source.only.test(url)) return false;
  return true;
}

/** "18-12-2026" for today and yesterday in New Zealand. */
function recentNzDates(): string[] {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', day: '2-digit', month: '2-digit', year: 'numeric' });
  return [0, 1].map((daysAgo) => fmt.format(new Date(Date.now() - daysAgo * 86_400_000)).replaceAll('/', '-'));
}

/**
 * For sites without a feed: take the newest article addresses from the sitemap, using only those
 * dated today or yesterday in their address. The headline and date come from the page itself.
 */
function parseSitemap(source: Source, xml: string): FeedEntry[] {
  const $ = load(xml, { xml: true });
  const dates = recentNzDates();
  const found: { url: string; lastmod: number }[] = [];
  $('url').each((_, node) => {
    const el = $(node);
    const url = cleanUrl(el.children('loc').first().text());
    if (!url || !wanted(source, url)) return;
    const inUrl = /\/(\d{2}-\d{2}-\d{4})\//.exec(url)?.[1];
    if (inUrl && !dates.includes(inUrl)) return;
    const lastmod = new Date(el.children('lastmod').first().text().trim()).getTime();
    if (!inUrl && !(Date.now() - lastmod < 26 * 3600_000)) return;
    found.push({ url, lastmod: Number.isNaN(lastmod) ? 0 : lastmod });
  });
  return found
    .sort((a, b) => b.lastmod - a.lastmod)
    .slice(0, source.maxPerFeed)
    .map(({ url }) => ({ url, source, title: '', teaser: '', content: '', publishedAt: null }));
}
