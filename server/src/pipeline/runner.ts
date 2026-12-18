import type { Types } from 'mongoose';
import { asCategory } from '../categories.js';
import { Item, ITEM_LIFETIME_MS, type ItemDoc } from '../models/Item.js';
import { Run } from '../models/Run.js';
import { Story, STORY_LIFETIME_MS, type StoryDoc } from '../models/Story.js';
import { sources, type Source } from '../sources/index.js';
import { clusterItems, headlineOf } from './cluster.js';
import { extractArticle, trimText } from './extract.js';
import { readFeed, type FeedEntry } from './feeds.js';
import { aiStatus, noteRequestsSoFarToday, pacificDayStart } from './gemini.js';
import { fetchText, robotsPolicy, sleep } from './http.js';
import { rankStories, scoreStory } from './rank.js';
import { summariseItems } from './summarise.js';

/** Feed entries older than this are ignored. */
const FRESH_MS = 26 * 3600_000;
/** Items this recent are grouped into stories on each update. */
const WINDOW_MS = 36 * 3600_000;
/** Pause between two page requests to the same site. */
const PER_SITE_GAP_MS = 1_500;

let running = false;
export const isRunning = () => running;

export type Trigger = 'schedule' | 'startup' | 'manual';

/** After this many failed page requests in a row, stop asking that site for pages this update. */
const SITE_FAILURES_BEFORE_GIVING_UP = 3;

export interface RunOptions {
  /** false: only regroup and re-rank what's already stored (the admin `regroup` command). */
  readFeeds?: boolean;
}

export async function runPipeline(trigger: Trigger, options: RunOptions = {}): Promise<void> {
  const readFeeds = options.readFeeds ?? true;
  if (running) {
    console.log('[run] already running; skipped');
    return;
  }
  running = true;
  const counter = { requests: 0 };
  const notes = new Set<string>();
  const t0 = Date.now();
  let run;
  try {
    // The admin command runs in its own process, so check the database for an update in progress too.
    if (await Run.exists({ status: 'running', startedAt: { $gt: new Date(t0 - 2 * 3600_000) } })) {
      console.log('[run] another update is in progress; skipped');
      return;
    }
    run = await Run.create({ trigger, startedAt: new Date() });
    const [today] = await Run.aggregate<{ n: number }>([
      { $match: { startedAt: { $gte: pacificDayStart() } } },
      { $group: { _id: null, n: { $sum: '$stats.aiRequests' } } },
    ]);
    noteRequestsSoFarToday(today?.n ?? 0);

    // 0. Forget outlets that have been taken off the list.
    const removed = readFeeds ? await forgetRemovedSources() : 0;

    // 1. Read every feed. A feed that fails just gives nothing this time.
    const now = Date.now();
    const results = readFeeds ? await Promise.all(sources.flatMap((s) => s.feeds.map((f) => readSource(s, f)))) : [];
    const failedFeeds = results.filter((r) => r.problem).map((r) => `${r.label}: ${r.problem}`);
    for (const f of failedFeeds) console.warn(`[feeds] ${f}`);
    const entries = new Map<string, FeedEntry>();
    for (const e of results.flatMap((r) => r.entries)) {
      if (e.publishedAt && now - e.publishedAt.getTime() > FRESH_MS) continue;
      if (!entries.has(e.url)) entries.set(e.url, e);
    }

    // 2. Store what's new, with its article text.
    const known = new Set(
      (await Item.find({ url: { $in: [...entries.keys()] } }).select('url').lean()).map((i) => i.url),
    );
    const fresh = [...entries.values()].filter((e) => !known.has(e.url));
    const newItems = await storeNewItems(fresh);

    // 3. Summarise everything still waiting (new items, plus any Gemini couldn't do last time).
    const waiting = !readFeeds ? [] : await Item.find({ 'ai.status': 'pending', publishedAt: { $gte: new Date(now - WINDOW_MS) } })
      .sort({ publishedAt: -1 })
      .limit(200);
    const summary = waiting.length ? await summariseItems(waiting, counter) : { summarised: 0, skipped: 0 };
    if (summary.aiNote) notes.add(summary.aiNote);

    // 4. Group into stories when anything changed.
    let touched: StoryDoc[] = [];
    if (!readFeeds || newItems > 0 || removed > 0 || summary.summarised > 0 || summary.skipped > 0) {
      touched = await rebuildStories(now, counter, notes);
    }

    // 5. Rank: all of the recent stories in one request, so Gemini judges them against each other.
    //    Skipped when nothing changed. Then refresh every recent story's score.
    const recent = await Story.find({ lastPublishedAt: { $gte: new Date(now - WINDOW_MS) } });
    if (touched.length > 0 || recent.some((s) => s.nz == null)) {
      const ranking = await rankStories(recent, counter);
      if (ranking.aiNote) notes.add(ranking.aiNote);
    }
    for (const story of recent) {
      story.score = scoreStory(story);
      await story.save();
    }

    const stillWaiting = await Item.countDocuments({ 'ai.status': 'pending', publishedAt: { $gte: new Date(now - WINDOW_MS) } });
    if (!aiStatus().ok) notes.add(aiStatus().reason);
    run.set({
      status: 'done',
      finishedAt: new Date(),
      stats: {
        candidates: entries.size,
        newItems,
        summarised: summary.summarised,
        skipped: summary.skipped,
        waitingForAi: stillWaiting,
        stories: touched.length,
        aiRequests: counter.requests,
        feedsOk: results.length - failedFeeds.length,
        feedsFailed: failedFeeds.length,
      },
      failedFeeds,
      aiNote: notes.size ? [...notes].join('. ') : undefined,
    });
    await run.save();
    console.log(
      `[run] ${trigger}: ${results.length - failedFeeds.length}/${results.length} feeds ok, ${entries.size} recent articles, ` +
        `${newItems} new, ${summary.summarised} summarised, ${summary.skipped} not news, ${stillWaiting} waiting, ` +
        `${touched.length} stories updated, ${counter.requests} Gemini requests (${aiStatus().usedToday} today), ` +
        `${Math.round((Date.now() - t0) / 1000)}s` + (notes.size ? ` (${[...notes].join('; ')})` : ''),
    );
  } catch (err) {
    console.error('[run] failed:', err);
    if (run) {
      run.set({ status: 'failed', finishedAt: new Date(), error: (err as Error).message, 'stats.aiRequests': counter.requests });
      await run.save().catch(() => {});
    }
  } finally {
    running = false;
  }
}

interface SourceResult {
  label: string;
  entries: FeedEntry[];
  problem?: string;
}

/** Read one feed, if the site allows it. Never throws. */
async function readSource(source: Source, feedUrl: string): Promise<SourceResult> {
  const label = `${source.name} ${new URL(feedUrl).pathname.split('/').filter(Boolean).slice(-2).join('/')}`.trim();
  try {
    const policy = await robotsPolicy(feedUrl);
    if (!policy.allowed) return { label, entries: [], problem: 'robots.txt asks us not to read it' };
    if (!policy.aiInput) return { label, entries: [], problem: 'the site asks for its content to be kept out of AI tools' };
    return { label, ...(await readFeed(source, feedUrl)) };
  } catch (err) {
    return { label, entries: [], problem: (err as Error).message.slice(0, 80) };
  }
}

/** Delete articles (and their stories) from outlets no longer on the list. Returns how many went. */
async function forgetRemovedSources(): Promise<number> {
  const names = sources.map((s) => s.name);
  const gone = await Item.find({ source: { $nin: names } }).select('_id storyId source').lean();
  if (!gone.length) return 0;
  const storyIds = [...new Set(gone.map((i) => i.storyId?.toString()).filter((id): id is string => !!id))];
  await Story.deleteMany({ _id: { $in: storyIds } });
  await Item.updateMany({ storyId: { $in: storyIds } }, { $unset: { storyId: 1 } });
  await Item.deleteMany({ _id: { $in: gone.map((i) => i._id) } });
  console.log(`[run] removed ${gone.length} articles from outlets no longer used (${[...new Set(gone.map((i) => i.source))].join(', ')})`);
  return gone.length;
}

/**
 * Fetch article pages politely and save new items: one request at a time per site with a pause,
 * robots.txt respected, and a site that keeps failing is left alone for the rest of the update
 * (its feed text is used instead). One bad page never stops the rest.
 */
async function storeNewItems(fresh: FeedEntry[]): Promise<number> {
  const bySite = new Map<string, FeedEntry[]>();
  for (const e of fresh) {
    const host = new URL(e.url).host;
    bySite.set(host, [...(bySite.get(host) ?? []), e]);
  }

  const docs: Record<string, unknown>[] = [];
  await Promise.all(
    [...bySite.entries()].map(async ([host, list]) => {
      let failures = 0;
      let requested = false;
      for (const e of list) {
        try {
          const policy = await robotsPolicy(e.url);
          if (!policy.aiInput) continue; // the site asks to be kept out of AI tools
          let text = '';
          let published = e.publishedAt;
          let description = '';
          let title = e.title;
          if (e.source.fetchPage && policy.allowed && failures < SITE_FAILURES_BEFORE_GIVING_UP) {
            if (requested) await sleep(PER_SITE_GAP_MS);
            requested = true;
            const page = await fetchText(e.url, 'text/html,application/xhtml+xml');
            if (page && page.status === 200) {
              const found = extractArticle(page.body, e.source.bodySelector);
              text = found.text;
              published ??= found.publishedAt;
              description = found.description;
              title ||= found.title;
              failures = 0;
            } else if (++failures === SITE_FAILURES_BEFORE_GIVING_UP) {
              console.warn(`[pages] ${host}: ${failures} failed requests in a row (last: ${page ? page.status : 'no response'}); using feed text for the rest`);
            }
          }
          if (!title) continue; // a sitemap page we couldn't read
          const publishedAt = published ?? new Date();
          if (Date.now() - publishedAt.getTime() > FRESH_MS) continue;
          const teaser = e.teaser || description;
          docs.push({
            url: e.url,
            source: e.source.name,
            title,
            teaser,
            text: text || trimText(e.content) || teaser,
            publishedAt,
            expiresAt: new Date(publishedAt.getTime() + ITEM_LIFETIME_MS),
          });
        } catch (err) {
          console.warn(`[pages] ${e.url}: ${(err as Error).message.slice(0, 80)}`);
        }
      }
    }),
  );
  if (!docs.length) return 0;
  try {
    const inserted = await Item.insertMany(docs, { ordered: false });
    return inserted.length;
  } catch (err) {
    // Duplicate URLs (another run got there first) are fine; count what went in.
    const inserted = (err as { insertedDocs?: unknown[] }).insertedDocs;
    return Array.isArray(inserted) ? inserted.length : 0;
  }
}

/** Group recent items into stories, keeping story ids stable across updates. */
async function rebuildStories(now: number, counter: { requests: number }, notes: Set<string>): Promise<StoryDoc[]> {
  const items = await Item.find({
    publishedAt: { $gte: new Date(now - WINDOW_MS) },
    'ai.status': { $in: ['pending', 'done', 'failed'] },
  })
    .sort({ publishedAt: -1 })
    .limit(400);
  if (!items.length) return [];

  const { groups, aiNote } = await clusterItems(items, counter);
  if (aiNote) notes.add(aiNote);

  const touched: StoryDoc[] = [];
  for (const group of groups) {
    const members = group.map((i) => items[i]!);
    const storyIds = [...new Set(members.map((m) => m.storyId?.toString()).filter((id): id is string => !!id))];

    let story: StoryDoc | null = null;
    if (storyIds.length) {
      const existing = await Story.find({ _id: { $in: storyIds } }).sort({ createdAt: 1 });
      story = existing[0] ?? null;
      for (const extra of existing.slice(1)) await extra.deleteOne(); // merged into the oldest
    }

    // Include older reports of the same story that have dropped out of the window.
    const all = new Map<string, ItemDoc>(members.map((m) => [m.id as string, m]));
    if (story) {
      for (const older of await Item.find({ storyId: { $in: storyIds } })) {
        if (older.ai.status !== 'skip') all.set(older.id as string, older);
      }
    }
    const reports = [...all.values()].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
    const fields = storyFields(reports);
    if (!story) story = new Story(fields);
    else story.set(fields);
    await story.save();
    await Item.updateMany({ _id: { $in: reports.map((r) => r._id) } }, { storyId: story._id as Types.ObjectId });
    touched.push(story);
  }
  return touched;
}

const regionOf = (name: string) => sources.find((s) => s.name === name)?.region ?? 'nz';

function storyFields(reports: ItemDoc[]) {
  // The best-written report speaks for the story: summarised first, then the one with most text.
  const rep = [...reports].sort(
    (a, b) => Number(b.ai.status === 'done') - Number(a.ai.status === 'done') || b.text.length - a.text.length,
  )[0]!;
  const summarised = rep.ai.status === 'done';
  const sourcesSeen = new Map<string, string>();
  for (const r of reports) if (!sourcesSeen.has(r.source)) sourcesSeen.set(r.source, r.url);
  const first = reports[0]!.publishedAt;
  const last = reports[reports.length - 1]!.publishedAt;
  return {
    itemIds: reports.map((r) => r._id),
    sources: [...sourcesSeen].map(([name, url]) => ({ name, url })),
    headline: summarised ? rep.ai.headline! : headlineOf(rep),
    summary: summarised ? rep.ai.summary! : rep.teaser,
    detail: summarised ? rep.ai.detail ?? '' : '',
    category: summarised ? asCategory(rep.ai.category) : regionOf(rep.source) === 'world' ? 'world' : 'nz',
    summarised,
    wordingFrom: summarised ? '' : rep.source,
    firstPublishedAt: first,
    lastPublishedAt: last,
    expiresAt: new Date(last.getTime() + STORY_LIFETIME_MS),
  };
}
