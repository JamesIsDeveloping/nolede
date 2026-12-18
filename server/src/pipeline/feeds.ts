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

function date(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.trim());
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function readFeed(source: Source, feedUrl: string): Promise<FeedEntry[]> {
  const page = await fetchText(feedUrl, 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5');
  if (!page || page.status !== 200 || !page.body) {
    console.warn(`[feeds] ${source.name}: ${feedUrl} -> ${page ? page.status : 'no response'}`);
    return [];
  }

  const $ = load(page.body, { xml: true });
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
    if (!url || (source.skip && source.skip.test(url))) return;

    const contentEncoded = el.children('content\\:encoded').first().text();
    entries.push({
      url,
      source,
      title: plainText(el.children('title').first().text()),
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
