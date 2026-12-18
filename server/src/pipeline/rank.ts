import type { StoryDoc } from '../models/Story.js';
import { AiUnavailable, generateJson } from './gemini.js';

/**
 * Importance is personal, so the server only gives a neutral starting point:
 *   - impact (1-10): how many people it affects, how seriously and for how long, from Gemini
 *   - nz (1-10): how much it matters to someone living in New Zealand, from Gemini
 *   - coverage: how many outlets reported it, which needs no AI at all
 * Readers then tune sections and sources on the page itself (stored in their browser).
 */

const SYSTEM = `You rate news stories for a New Zealand news digest. Rate each story on two scales.

impact, 1 to 10: how many people it affects, how seriously, and for how long. Anchors:
10 war breaking out, a major natural disaster, a national election result, a pandemic declaration
8 a major national policy or law change, a large economic shock, mass-casualty event abroad
6 a significant national or international development most people would hear about
4 a notable regional event, a court case of public interest, a mid-size business decision
2 a minor local incident, a routine sports result, a small human-interest story
1 celebrity gossip, trivia, pure entertainment

nz, 1 to 10: how much it matters to someone living in New Zealand (10 directly affects most New
Zealanders; 5 affects some New Zealanders or our region; 1 no connection to New Zealand).

Be consistent: use the anchors, not the other stories in the list, to decide each number.`;

const SCHEMA = {
  type: 'object',
  properties: {
    ratings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'integer' }, impact: { type: 'integer' }, nz: { type: 'integer' } },
        required: ['id', 'impact', 'nz'],
      },
    },
  },
  required: ['ratings'],
};

const BATCH = 60;
const clamp = (n: number) => Math.min(10, Math.max(1, Math.round(n)));

/** 0-100. Unrated stories sit in the middle until Gemini rates them. */
export function scoreStory(story: Pick<StoryDoc, 'impact' | 'nz' | 'sources'>): number {
  const outlets = new Set(story.sources.map((s) => s.name)).size;
  const coverage = Math.min(outlets - 1, 4) * 5; // up to 20 for 5+ outlets
  if (story.impact == null || story.nz == null) return 30 + coverage;
  return Math.round(((story.impact - 1) / 9) * 60 + ((story.nz - 1) / 9) * 20 + coverage);
}

export async function rateStories(stories: StoryDoc[], counter: { requests: number }): Promise<{ rated: number; aiNote?: string }> {
  const todo = stories.filter((s) => s.summarised && (s.impact == null || s.nz == null));
  let rated = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const prompt = batch.map((s, id) => `${id}. ${s.headline} — ${s.summary}`).join('\n');
    try {
      const reply = await generateJson<{ ratings: { id: number; impact: number; nz: number }[] }>(
        { label: 'rank', system: SYSTEM, prompt, schema: SCHEMA, maxOutputTokens: 3000 },
        counter,
      );
      for (const r of reply.ratings ?? []) {
        const story = batch[r.id];
        if (!story) continue;
        story.impact = clamp(r.impact);
        story.nz = clamp(r.nz);
        rated++;
      }
    } catch (err) {
      if (err instanceof AiUnavailable) return { rated, aiNote: err.message };
      console.error(`[rank] ${(err as Error).message}`);
    }
  }
  return { rated };
}
