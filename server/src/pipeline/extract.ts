import { load, type CheerioAPI } from 'cheerio';

export interface Extracted {
  /** The page's headline, without the site name tacked on. */
  title: string;
  text: string;
  publishedAt: Date | null;
  description: string;
}

/** Most text we send to Gemini per article. News puts the important part first. */
export const MAX_TEXT_CHARS = 3_500;

export function trimText(text: string, max = MAX_TEXT_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastBreak = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('. '));
  return (lastBreak > max * 0.6 ? cut.slice(0, lastBreak + 1) : cut).trim();
}

function walkJsonLd($: CheerioAPI): { body: string; published: string; headline: string } {
  let body = '';
  let published = '';
  let headline = '';
  $('script[type="application/ld+json"]').each((_, el) => {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      return;
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) {
        stack.push(...node);
      } else if (node && typeof node === 'object') {
        const obj = node as Record<string, unknown>;
        if (!body && typeof obj.articleBody === 'string' && obj.articleBody.length > 200) body = obj.articleBody;
        if (!published && typeof obj.datePublished === 'string') published = obj.datePublished;
        if (!headline && typeof obj.headline === 'string' && /Article|Posting/.test(String(obj['@type']))) headline = obj.headline;
        for (const value of Object.values(obj)) if (value && typeof value === 'object') stack.push(value);
      }
    }
  });
  return { body, published, headline };
}

function paragraphs($: CheerioAPI, selector: string): string {
  const container = $(selector).first();
  if (!container.length) return '';
  container.find('nav, aside, footer, figure, script, style, form, [class*="related"], [class*="promo"], [class*="newsletter"], [class*="share"]').remove();
  return container
    .find('p')
    .map((_, p) => $(p).text().replace(/\s+/g, ' ').trim())
    .get()
    .filter((t) => t.length > 40)
    .join('\n\n');
}

/** Pull the article text out of a news page: structured data first, then the body's paragraphs. */
export function extractArticle(html: string, bodySelector?: string): Extracted {
  const $ = load(html);
  const ld = walkJsonLd($);
  let text = ld.body.replace(/\s+\n/g, '\n').trim();
  if (text.length < 300) {
    for (const selector of [bodySelector, 'article', 'main'].filter(Boolean) as string[]) {
      const found = paragraphs($, selector);
      if (found.length > text.length) text = found;
      if (text.length >= 600) break;
    }
  }
  const publishedRaw =
    ld.published ||
    $('meta[property="article:published_time"]').attr('content') ||
    $('time[datetime]').first().attr('datetime') ||
    '';
  const published = publishedRaw ? new Date(publishedRaw) : null;
  const rawTitle = ld.headline || $('meta[property="og:title"]').attr('content') || $('title').first().text() || '';
  return {
    title: rawTitle.replace(/\s+[|–—-]\s+[^|–—-]{2,40}$/, '').replace(/\s+/g, ' ').trim(),
    text: text.length >= 300 ? trimText(text) : '',
    publishedAt: published && !Number.isNaN(published.getTime()) ? published : null,
    description: ($('meta[property="og:description"]').attr('content') ?? '').trim(),
  };
}
