import type { StoryDoc } from '../models/Story.js';
import { env } from '../config/env.js';
import { AiUnavailable, GeminiBusy, generateJson } from './gemini.js';
import { IMPORTANCE_GUIDE, clampRating } from './importance.js';

export { scoreStory } from './importance.js';

/**
 * Importance is rated once per update, over every recent story in a single request, so Gemini has
 * the whole day's news as its baseline (rating stories one batch at a time gave it nothing to
 * compare with). The fixed anchors keep the numbers steady from one day to the next.
 */

const SYSTEM = `You rank the news for Nolede, a news digest for readers in New Zealand. You are given every
story from roughly the last day and a half, newest first. Rate each one.

${IMPORTANCE_GUIDE}

Read the whole list before rating. Rate the stories against each other as well as against the anchors,
so the day's most important story gets the highest rating and stories of similar weight get similar
numbers. Return a rating for every id.`;

const SCHEMA = {
  type: 'object',
  properties: {
    ratings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'integer' }, nz: { type: 'integer' }, world: { type: 'integer' } },
        required: ['id', 'nz', 'world'],
      },
    },
  },
  required: ['ratings'],
};

/** More than this and the oldest keep the ratings they already have. */
const MAX_STORIES = 500;

export async function rankStories(stories: StoryDoc[], counter: { requests: number }): Promise<{ rated: number; aiNote?: string }> {
  const list = stories
    .filter((s) => s.headline)
    .sort((a, b) => b.lastPublishedAt.getTime() - a.lastPublishedAt.getTime())
    .slice(0, MAX_STORIES);
  if (!list.length) return { rated: 0 };

  const prompt = list
    .map((s, id) => `${id}. ${s.headline}${s.summary ? ` — ${s.summary}` : ''}`.replace(/\s+/g, ' '))
    .join('\n');
  try {
    const reply = await generateJson<{ ratings: { id: number; nz: number; world: number }[] }>(
      { label: 'rank', model: env.GEMINI_JUDGE_MODEL, system: SYSTEM, prompt, schema: SCHEMA, maxOutputTokens: 32000 },
      counter,
    );
    let rated = 0;
    for (const r of reply.ratings) {
      const story = list[r.id];
      const nz = clampRating(r.nz);
      if (!story || nz == null) continue;
      story.nz = nz;
      story.impact = clampRating(r.world) ?? nz;
      rated++;
    }
    if (rated < list.length) console.warn(`[rank] Gemini rated ${rated} of ${list.length} stories`);
    return { rated };
  } catch (err) {
    if (err instanceof AiUnavailable || err instanceof GeminiBusy) return { rated: 0, aiNote: err.message };
    console.error(`[rank] ${(err as Error).message}; keeping earlier ratings`);
    return { rated: 0 };
  }
}
