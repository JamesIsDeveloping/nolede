export interface Source {
  /** Display name. Several feeds can share one name (RNZ). */
  name: string;
  /** RSS or Atom feed URLs, or for kind 'sitemap' the sitemap URLs. */
  feeds: string[];
  /** 'feed' (default): RSS/Atom. 'sitemap': a site with no feed; new articles are picked from its
   *  sitemap by the date in their address, and the headline comes from the page. */
  kind?: 'feed' | 'sitemap';
  region: 'nz' | 'world';
  /** Most entries to take from each feed per update (newest first). Keeps Gemini use down. */
  maxPerFeed: number;
  /** Fetch the article page for its text. Off when the site's pages can't be read (we then use the feed's text). */
  fetchPage: boolean;
  /** CSS selector for the article body, tried before the generic <article>/<main> fallbacks. */
  bodySelector?: string;
  /** Article URLs to leave out (puzzles, recipes, podcasts and the like). */
  skip?: RegExp;
  /** Only article URLs matching this are used. */
  only?: RegExp;
}

/*
 * Checked from the server on 18 Dec 2026: every feed works with Nolede's own honest user agent and
 * robots.txt allows it. Left out on purpose, because their published terms forbid what Nolede does
 * (summarising with AI) or reading by automated tools:
 *   NZ Herald and Newstalk ZB (NZME): no use "with" LLMs or AI; BBC: "No using BBC content to create
 *   summaries"; Al Jazeera, DW: no automated scraping or mining; SBS: no AI grounding; France 24:
 *   reserves text and data mining; the Guardian: its API terms forbid combining its content using AI;
 *   AP News: refuses automated readers and only licenses its feed commercially.
 * Any site can also opt out at any time with "Content-Signal: ai-input=no" in its robots.txt, or by
 * disallowing NoledeBot; Nolede checks on every update.
 */
export const sources: Source[] = [
  // ── New Zealand ──────────────────────────────────────────────────────────
  {
    name: 'RNZ',
    feeds: [
      'https://www.rnz.co.nz/rss/national.xml',
      'https://www.rnz.co.nz/rss/political.xml',
      'https://www.rnz.co.nz/rss/business.xml',
      'https://www.rnz.co.nz/rss/pacific.xml',
      'https://www.rnz.co.nz/rss/te-manu-korihi.xml',
      'https://www.rnz.co.nz/rss/world.xml',
      'https://www.rnz.co.nz/rss/sport.xml',
    ],
    region: 'nz',
    maxPerFeed: 12,
    fetchPage: true,
    bodySelector: '.article__body, .story__body, [class*="article-body"]',
    skip: /\/(podcast|programmes|concert|recipes)\/|\/live-/,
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
    name: 'The Post',
    feeds: ['https://www.thepost.co.nz/rss'],
    region: 'nz',
    maxPerFeed: 12,
    // Pages are built in the browser, so there's no text in them for us; the feed's summary is used.
    fetchPage: false,
    skip: /\/(life-style|travel|puzzles|quizzes|homed)\//,
  },
  {
    name: 'The Press',
    feeds: ['https://www.thepress.co.nz/rss'],
    region: 'nz',
    maxPerFeed: 10,
    fetchPage: false,
    skip: /\/(life-style|travel|puzzles|quizzes|homed)\//,
  },
  {
    name: '1News',
    feeds: ['https://www.1news.co.nz/arc/outboundfeeds/rss/?outputType=xml'],
    region: 'nz',
    maxPerFeed: 25,
    fetchPage: true,
  },
  {
    name: 'ODT',
    feeds: ['https://www.odt.co.nz/sitemaps/odt/rss'],
    region: 'nz',
    maxPerFeed: 20,
    fetchPage: true,
    skip: /\/(lifestyle|life-style|entertainment|puzzles|games|horoscopes|competitions|property|motoring|opinion|star-news\/star-sport)\//,
  },
  {
    name: 'Newsroom',
    feeds: ['https://newsroom.co.nz/feed/'],
    region: 'nz',
    maxPerFeed: 10,
    // Its pages refuse automated readers; the feed carries the text.
    fetchPage: false,
  },
  {
    name: 'The Spinoff',
    kind: 'sitemap',
    feeds: ['https://thespinoff.co.nz/sitemaps/articles/1.xml'],
    region: 'nz',
    maxPerFeed: 8,
    fetchPage: true,
    only: /^https:\/\/thespinoff\.co\.nz\/(politics|society|business|climate|science|te-ao-maori|pacific|auckland|money|tech|internet|health)\/\d{2}-\d{2}-\d{4}\//,
  },
  {
    name: 'interest.co.nz',
    feeds: ['https://www.interest.co.nz/rss'],
    region: 'nz',
    maxPerFeed: 8,
    fetchPage: true,
    skip: /\/(personal-finance\/calculators|property-listings|news-quiz)\//,
  },
  {
    name: 'Waatea News',
    feeds: ['https://waateanews.com/feed/'],
    region: 'nz',
    maxPerFeed: 5,
    fetchPage: true,
  },

  // ── World ────────────────────────────────────────────────────────────────
  {
    name: 'ABC',
    feeds: ['https://www.abc.net.au/news/feed/2942460/rss.xml'],
    region: 'world',
    maxPerFeed: 12,
    fetchPage: true,
  },
  {
    name: 'NPR',
    feeds: ['https://feeds.npr.org/1001/rss.xml'],
    region: 'world',
    maxPerFeed: 8,
    // NPR's article pages time out from the server; the feed carries enough text.
    fetchPage: false,
  },
  {
    name: 'CBS News',
    feeds: ['https://www.cbsnews.com/latest/rss/main'],
    region: 'world',
    maxPerFeed: 10,
    fetchPage: true,
    skip: /\/(video|live-updates|pictures)\//,
  },
  {
    name: 'PBS News',
    feeds: ['https://www.pbs.org/newshour/feeds/rss/headlines'],
    region: 'world',
    maxPerFeed: 8,
    fetchPage: true,
    skip: /\/(show|video|arts|brief-but-spectacular)\//,
  },
  {
    name: 'CNA',
    feeds: ['https://www.channelnewsasia.com/rssfeeds/8395986'],
    region: 'world',
    maxPerFeed: 10,
    fetchPage: true,
    skip: /\/(watch|listen|commentary|lifestyle|experiences|dining)\//,
  },
  {
    name: 'Euronews',
    feeds: ['https://www.euronews.com/rss?format=mrss&level=theme&name=news'],
    region: 'world',
    maxPerFeed: 8,
    fetchPage: true,
    skip: /\/(video|culture|travel|lifestyle)\//,
  },
  {
    name: 'Japan Times',
    feeds: ['https://www.japantimes.co.jp/feed/'],
    region: 'world',
    maxPerFeed: 6,
    fetchPage: true,
    skip: /\/(opinion|life|culture|sports)\//,
  },
  {
    name: 'UN News',
    feeds: ['https://news.un.org/feed/subscribe/en/news/all/rss.xml'],
    region: 'world',
    maxPerFeed: 5,
    fetchPage: true,
  },
];
