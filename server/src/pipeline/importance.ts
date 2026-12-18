import type { StoryDoc } from '../models/Story.js';

/**
 * How Gemini rates importance. Nolede is for readers in New Zealand, so the main scale is
 * "how much does this matter to someone living here", with world-changing events still at the top.
 * Fixed anchors keep ratings consistent between batches and days.
 */
export const IMPORTANCE_GUIDE = `Importance, rated for a reader living in New Zealand on two scales of 1 to 10.

nz: how much the story matters to a person living in New Zealand. This decides the order of the page.
10  affects nearly every New Zealander now (a general election result, a national emergency or
    pandemic, a major disaster here), or a world-changing event (a major war breaking out, a global
    financial crash)
8   major New Zealand news (a big law or policy change, the Budget, a major court ruling, deaths in a
    major incident here), anything that directly affects a large share of New Zealanders' money,
    safety, personal data or everyday services (a data breach at a major retailer or bank, a nationwide
    outage, an interest rate decision), or a major world event most New Zealanders will follow (a large disaster in
    Australia or the Pacific, a major turn in a war, an election in Australia, the US or China)
6   significant New Zealand news most people would hear about (government decisions, important economic
    figures, a notable crime or court case, big business news), or overseas news with a clear effect on
    New Zealand
4   regional New Zealand news, routine politics, mid-size business news, or notable overseas news with
    no New Zealand link
2   minor local incidents, routine sports results, small overseas stories
1   celebrity news, gossip, trivia

world: how significant the story is globally, regardless of New Zealand (10 world-changing,
6 significant within one country, 2 minor, 1 trivia).

Rate how much a story matters, not how dramatic, emotional or surprising it is: weigh how directly it
affects New Zealanders, and how many of them, above how unusual or striking it is. Judge every person,
party, group and country by the same standard, whatever the tone of the article.`;

/**
 * 0-100. Importance to a New Zealand reader counts most (75), global significance a little (10),
 * and up to 15 more for stories several outlets covered. Stories Gemini hasn't rated yet sit in the
 * lower middle until it does. Readers then adjust the order on the page (sections, outlets, words).
 */
export function scoreStory(story: Pick<StoryDoc, 'impact' | 'nz' | 'sources'>): number {
  const outlets = new Set(story.sources.map((s) => s.name)).size;
  const coverage = Math.min(outlets - 1, 3) * 5;
  if (story.nz == null) return 35 + coverage;
  const world = story.impact ?? story.nz;
  return Math.round(((story.nz - 1) / 9) * 75 + ((world - 1) / 9) * 10 + coverage);
}

export const clampRating = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(10, Math.max(1, Math.round(n))) : null;
