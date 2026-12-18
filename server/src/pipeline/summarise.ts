import { CATEGORIES, asCategory } from '../categories.js';
import type { ItemDoc } from '../models/Item.js';
import { AiUnavailable, GeminiBusy, generateJson, requestsLeftToday } from './gemini.js';

/** Articles per Gemini request. Bigger batches use fewer of the free tier's daily requests. */
const BATCH = 20;
const MAX_ATTEMPTS = 3;
const RESERVED_FOR_GROUPING_AND_RANKING = 4;

const SYSTEM = `You write the short versions of news articles for Nolede, a news digest for readers in
New Zealand. Tell readers what happened as fairly and neutrally as a news agency would.

First decide whether each article is news: a report of something that happened or was announced.
Not news: opinion, columns, editorials, analysis or commentary, reviews, newsletters and roundups of
other stories, paywall or login stubs, live blogs with no content yet, recipes, quizzes, puzzles,
horoscopes, shopping or deal roundups, competitions, and sponsored or promotional pieces.

For news, write:
- headline: 6 to 12 words, sentence case (capitalise only the first word and proper nouns), no full
  stop. Say what happened, plainly and specifically. No clickbait, no questions, no "here's why".
- summary: one sentence of 20 to 35 words: who did what, where, and why it matters.
- detail: 60 to 110 words with the most useful further facts and context from the article.
- category: one of ${CATEGORIES.join(', ')}. Use "nz" for general New Zealand news that fits nowhere else.

Neutrality:
- Use only facts in the article. Add no background, opinion or prediction of your own.
- Attribute claims, accusations, estimates and descriptions to whoever made them ("police said",
  "the union says", "according to the ministry"). Only established facts go unattributed.
- Use neutral words. No loaded or emotive verbs and adjectives ("slammed", "blasted", "shocking",
  "controversial", "radical") except inside an attributed quote.
- Don't take on the outlet's angle or tone. Where the article gives more than one side, include each
  fairly, and include the response of anyone accused if the article has it.
- Describe people and groups by their roles and the names they use for themselves; use official titles.
- Report what happened rather than reactions to it, unless the reaction is the news.
- Keep names, numbers and quotes exact. Past tense for events. New Zealand English spelling.

Return one entry per article, using the article's id.`;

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
    // Grouping and ranking matter more than any one batch of summaries: keep requests for them.
    if (requestsLeftToday() <= RESERVED_FOR_GROUPING_AND_RANKING) {
      result.aiNote = 'Saving the last of today’s Gemini requests for grouping and ranking';
      break;
    }
    const batch = items.slice(i, i + BATCH);
    const prompt = batch
      .map((item, id) => `<article id="${id}" source="${item.source}">\nTitle: ${item.title}\n\n${item.text || item.teaser}\n</article>`)
      .join('\n\n');

    let reply: Reply;
    try {
      reply = await generateJson<Reply>({ label: 'summarise', system: SYSTEM, prompt, schema: SCHEMA, maxOutputTokens: 20000, tries: 2 }, counter);
    } catch (err) {
      if (err instanceof AiUnavailable || err instanceof GeminiBusy) {
        // Not the articles' fault: they wait for the next update without a strike against them.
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
