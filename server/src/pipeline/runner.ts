import type { Types } from 'mongoose';
import { asCategory } from '../categories.js';
import { Item, ITEM_LIFETIME_MS, type ItemDoc } from '../models/Item.js';
import { Run } from '../models/Run.js';
import { Story, STORY_LIFETIME_MS, type StoryDoc } from '../models/Story.js';
import { sources } from '../sources/index.js';
import { clusterItems, headlineOf } from './cluster.js';
import { extractArticle, trimText } from './extract.js';
import { readFeed, type FeedEntry } from './feeds.js';
import { aiStatus } from './gemini.js';
import { fetchText, robotsAllows, sleep } from './http.js';
import { rateStories, scoreStory } from './rank.js';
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

export async function runPipeline(trigger: Trigger): Promise<void> {
  if (running) {
    console.log('[run] already running; skipped');
    return;
  }
  running = true;
  const run = await Run.create({ trigger, startedAt: new Date() });
  const counter = { requests: 0 };
  const notes = new Set<string>();
  const t0 = Date.now();

  try {
    // 1. Read every feed.
    const lists = await Promise.all(sources.flatMap((s) => s.feeds.map((f) => readFeed(s, f))));
    const now = Date.now();
    const entries = new Map<string, FeedEntry>();
    for (const e of lists.flat()) {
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
    const waiting = await Item.find({ 'ai.status': 'pending', publishedAt: { $gte: new Date(now - WINDOW_MS) } })
      .sort({ publishedAt: -1 })
      .limit(200);
    const summary = waiting.length ? await summariseItems(waiting, counter) : { summarised: 0, skipped: 0 };
    if (summary.aiNote) notes.add(summary.aiNote);

    // 4. Group into stories when anything changed.
    let touched: StoryDoc[] = [];
    if (newItems > 0 || summary.summarised > 0 || summary.skipped > 0) {
      touched = await rebuildStories(now, counter, notes);
    }

    // 5. Rate new stories and refresh every recent story's score.
    const recent = await Story.find({ lastPublishedAt: { $gte: new Date(now - WINDOW_MS) } });
    const rating = await rateStories(recent, counter);
    if (rating.aiNote) notes.add(rating.aiNote);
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
      },
      aiNote: notes.size ? [...notes].join('. ') : undefined,
    });
    await run.save();
    console.log(
      `[run] ${trigger}: ${entries.size} in feeds, ${newItems} new, ${summary.summarised} summarised, ` +
        `${summary.skipped} not news, ${stillWaiting} waiting, ${touched.length} stories updated, ` +
        `${counter.requests} Gemini requests, ${Math.round((Date.now() - t0) / 1000)}s` +
        (notes.size ? ` (${[...notes].join('; ')})` : ''),
    );
  } catch (err) {
    console.error('[run] failed:', err);
    run.set({ status: 'failed', finishedAt: new Date(), error: (err as Error).message });
    await run.save();
  } finally {
    running = false;
  }
}

/** Fetch article pages politely (one site at a time per site, robots.txt respected) and save new items. */
async function storeNewItems(fresh: FeedEntry[]): Promise<number> {
  const bySite = new Map<string, FeedEntry[]>();
  for (const e of fresh) {
    const host = new URL(e.url).host;
    bySite.set(host, [...(bySite.get(host) ?? []), e]);
  }

  const docs: Record<string, unknown>[] = [];
  await Promise.all(
    [...bySite.values()].map(async (list) => {
      for (const [n, e] of list.entries()) {
        let text = '';
        let published = e.publishedAt;
        let description = '';
        if (e.source.fetchPage && (await robotsAllows(e.url))) {
          if (n > 0) await sleep(PER_SITE_GAP_MS);
          const page = await fetchText(e.url, 'text/html,application/xhtml+xml');
          if (page && page.status === 200) {
            const found = extractArticle(page.body, e.source.bodySelector);
            text = found.text;
            published ??= found.publishedAt;
            description = found.description;
          }
        }
        const publishedAt = published ?? new Date();
        if (Date.now() - publishedAt.getTime() > FRESH_MS) continue;
        const teaser = e.teaser || description;
        docs.push({
          url: e.url,
          source: e.source.name,
          title: e.title,
          teaser,
          text: text || trimText(e.content) || teaser,
          publishedAt,
          expiresAt: new Date(publishedAt.getTime() + ITEM_LIFETIME_MS),
        });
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
    .limit(250);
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
    firstPublishedAt: first,
    lastPublishedAt: last,
    expiresAt: new Date(last.getTime() + STORY_LIFETIME_MS),
  };
}
