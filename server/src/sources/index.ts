export interface Source {
  /** Display name. Several feeds can share one name (RNZ). */
  name: string;
  /** RSS or Atom feed URLs. */
  feeds: string[];
  region: 'nz' | 'world';
  /** Most entries to take from each feed per update (newest first). */
  maxPerFeed: number;
  /** Fetch the article page for its text. Off when the site's pages can't be read (we then use the feed's text). */
  fetchPage: boolean;
  /** CSS selector for the article body, tried before the generic <article>/<main> fallbacks. */
  bodySelector?: string;
  /** Article URLs to leave out (puzzles, recipes, podcasts and the like). */
  skip?: RegExp;
}

// Checked from the server on 18 Dec 2026. The Guardian and AP News now refuse automated readers,
// so they were dropped rather than worked around.
export const sources: Source[] = [
  {
    name: 'NZ Herald',
    feeds: ['https://www.nzherald.co.nz/arc/outboundfeeds/rss/section/nz/?outputType=xml&_website=nzh'],
    region: 'nz',
    maxPerFeed: 20,
    fetchPage: true,
    bodySelector: '.article-body-wrap, [class*="ArticleBody"], .article__body',
    skip: /\/(lifestyle|travel|entertainment\/quiz|puzzles)\//,
  },
  {
    name: 'RNZ',
    feeds: [
      'https://www.rnz.co.nz/rss/national.xml',
      'https://www.rnz.co.nz/rss/political.xml',
      'https://www.rnz.co.nz/rss/business.xml',
      'https://www.rnz.co.nz/rss/world.xml',
    ],
    region: 'nz',
    maxPerFeed: 15,
    fetchPage: true,
    bodySelector: '.article__body, .story__body, [class*="article-body"]',
    skip: /\/(podcast|programmes|concert|recipes)\//,
  },
  {
    name: 'Stuff',
    feeds: ['https://www.stuff.co.nz/rss'],
    region: 'nz',
    maxPerFeed: 25,
    fetchPage: true,
    bodySelector: '[data-testid*="article"], .article-content, .story__content',
    skip: /\/(life-style|travel|homed|puzzles|quizzes|culture\/quiz)\//,
  },
  {
    name: '1News',
    feeds: ['https://www.1news.co.nz/arc/outboundfeeds/rss/?outputType=xml'],
    region: 'nz',
    maxPerFeed: 25,
    fetchPage: true,
  },
  {
    name: 'BBC',
    feeds: ['https://feeds.bbci.co.uk/news/world/rss.xml'],
    region: 'world',
    maxPerFeed: 15,
    fetchPage: true,
    skip: /\/(sounds|iplayer|videos|av)\//,
  },
  {
    name: 'ABC',
    feeds: ['https://www.abc.net.au/news/feed/2942460/rss.xml'],
    region: 'world',
    maxPerFeed: 15,
    fetchPage: true,
  },
  {
    name: 'NPR',
    feeds: ['https://feeds.npr.org/1001/rss.xml'],
    region: 'world',
    maxPerFeed: 10,
    // NPR's article pages time out from the server; the feed carries enough text.
    fetchPage: false,
  },
  {
    name: 'CBS News',
    feeds: ['https://www.cbsnews.com/latest/rss/main'],
    region: 'world',
    maxPerFeed: 12,
    fetchPage: true,
    skip: /\/(video|live-updates|pictures)\//,
  },
];
