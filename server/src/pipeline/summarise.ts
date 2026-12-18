import { CATEGORIES, asCategory } from '../categories.js';
import type { ItemDoc } from '../models/Item.js';
import { AiUnavailable, generateJson } from './gemini.js';

/** Articles per Gemini request. Batching keeps a day's work to a few dozen requests. */
const BATCH = 8;
const MAX_ATTEMPTS = 3;

const SYSTEM = `You write the short versions of news articles for Nolede, a daily news digest read in New Zealand.

For each article decide whether it is news: a report of something that happened or was announced.
Not news: paywall or login stubs, live blogs with no content yet, opinion columns, reviews, recipes,
quizzes, puzzles, horoscopes, shopping or deal roundups, competitions, and promotional pieces.

For news, write:
- headline: 6 to 12 words, sentence case (capitalise only the first word and proper nouns), no full stop,
  plain and specific like a good newspaper. No clickbait, no questions, no "here's why".
- summary: one sentence of 20 to 35 words saying who did what, where, and why it matters.
- detail: 60 to 110 words adding the most useful context and facts from the article.
- category: one of ${CATEGORIES.join(', ')}. Use "nz" for general New Zealand news that fits nowhere else.

Rules: use only facts in the article; keep names, numbers and quotes exact; neutral tone, past tense;
New Zealand English spelling. Return one entry per article, using the article's id.`;

const SCHEMA = {
  type: 'object',
  properties: {
    articles: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          news: { type: 'boolean' },
          headline: { type: 'string' },
          summary: { type: 'string' },
          detail: { type: 'string' },
          category: { type: 'string', enum: [...CATEGORIES] },
        },
        required: ['id', 'news'],
      },
    },
  },
  required: ['articles'],
};

interface Reply {
  articles: { id: number; news: boolean; headline?: string; summary?: string; detail?: string; category?: string }[];
}

export interface SummariseResult { summarised: number; skipped: number; aiNote?: string }

/** Summarise items that are waiting, newest first, until done or Gemini is unavailable. */
export async function summariseItems(items: ItemDoc[], counter: { requests: number }): Promise<SummariseResult> {
  const result: SummariseResult = { summarised: 0, skipped: 0 };

  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    const prompt = batch
      .map((item, id) => `<article id="${id}" source="${item.source}">\nTitle: ${item.title}\n\n${item.text || item.teaser}\n</article>`)
      .join('\n\n');

    let reply: Reply;
    try {
      reply = await generateJson<Reply>({ label: 'summarise', system: SYSTEM, prompt, schema: SCHEMA, maxOutputTokens: 6000 }, counter);
    } catch (err) {
      if (err instanceof AiUnavailable) {
        result.aiNote = err.message;
        break;
      }
      console.error(`[summarise] ${(err as Error).message}`);
      for (const item of batch) await countFailure(item);
      continue;
    }

    const byId = new Map(reply.articles.map((a) => [a.id, a]));
    for (const [id, item] of batch.entries()) {
      const a = byId.get(id);
      if (a && a.news === false) {
        item.ai.status = 'skip';
        result.skipped++;
      } else if (a && a.headline?.trim() && a.summary?.trim()) {
        item.ai.status = 'done';
        item.ai.headline = a.headline.trim().replace(/\.$/, '');
        item.ai.summary = a.summary.trim();
        item.ai.detail = (a.detail ?? '').trim();
        item.ai.category = asCategory(a.category);
        result.summarised++;
      } else {
        await countFailure(item);
        continue;
      }
      await item.save();
    }
  }
  return result;
}

async function countFailure(item: ItemDoc): Promise<void> {
  item.ai.attempts = (item.ai.attempts ?? 0) + 1;
  if (item.ai.attempts >= MAX_ATTEMPTS) item.ai.status = 'failed';
  await item.save();
}
