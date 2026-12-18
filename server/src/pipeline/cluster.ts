import type { ItemDoc } from '../models/Item.js';
import { env } from '../config/env.js';
import { AiUnavailable, GeminiBusy, generateJson } from './gemini.js';

/**
 * Group items that report the same event. Gemini does the matching, because outlets word
 * headlines too differently for word overlap to work. Word overlap is only the fallback.
 * Returns groups of item indices; items already in the same story stay together.
 */

const SYSTEM = `You group news reports that are about the same specific event or development.

Group two reports only if a reader would call them the same story: the same incident, announcement,
decision, result or statement, even if the outlets word it very differently or one adds a new detail.
Outlets often describe one event in quite different words ("record drug haul found in shipping
container" and "781kg seized in country's biggest bust"), so match on the facts (who, what, where, when, the numbers),
not the wording. Check the whole list for each event: one event can have reports from many outlets.
Do not group reports that merely share a topic, a person or a place (two different court cases,
two different storms, two different statements by the same minister).

Return only groups of two or more ids. Every id may appear in at most one group.`;

const SCHEMA = {
  type: 'object',
  properties: { groups: { type: 'array', items: { type: 'array', items: { type: 'integer' } } } },
  required: ['groups'],
};

class UnionFind {
  parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]!]!;
      i = this.parent[i]!;
    }
    return i;
  }
  union(a: number, b: number): void { this.parent[this.find(a)] = this.find(b); }
}

export function headlineOf(item: ItemDoc): string {
  return item.ai?.headline || item.title;
}

const STOP = new Set('a an the and or but in on at to for of with by from as is was are were be been has have had will would could should after over into about up its it this that says said new'.split(' '));
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
}
function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  const total = a.size + b.size - shared;
  return total ? shared / total : 0;
}

export interface ClusterResult { groups: number[][]; usedAi: boolean; aiNote?: string }

export async function clusterItems(items: ItemDoc[], counter: { requests: number }): Promise<ClusterResult> {
  const uf = new UnionFind(items.length);

  // Keep earlier decisions: items already sharing a story stay together.
  const byStory = new Map<string, number>();
  items.forEach((item, i) => {
    const key = item.storyId?.toString();
    if (!key) return;
    const first = byStory.get(key);
    if (first === undefined) byStory.set(key, i);
    else uf.union(i, first);
  });

  let usedAi = false;
  let aiNote: string | undefined;
  if (items.length >= 2) {
    const prompt = items
      .map((item, i) => {
        const about = item.ai?.summary || item.teaser;
        return `${i}. [${item.source}] ${headlineOf(item)}${about ? ' — ' + about : ''}`.replace(/\s+/g, ' ');
      })
      .join('\n');
    try {
      const reply = await generateJson<{ groups: number[][] }>(
        { label: 'cluster', model: env.GEMINI_JUDGE_MODEL, system: SYSTEM, prompt, schema: SCHEMA, maxOutputTokens: 24000 },
        counter,
      );
      for (const group of reply.groups ?? []) {
        const valid = group.filter((i) => Number.isInteger(i) && i >= 0 && i < items.length);
        for (const i of valid.slice(1)) uf.union(i, valid[0]!);
      }
      usedAi = true;
    } catch (err) {
      if (err instanceof AiUnavailable || err instanceof GeminiBusy) aiNote = err.message;
      else console.error(`[cluster] ${(err as Error).message}; grouping by headline words instead`);
      // Fallback: obvious matches by headline wording only.
      const sets = items.map((item) => words(headlineOf(item)));
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (jaccard(sets[i]!, sets[j]!) >= 0.5) uf.union(i, j);
        }
      }
    }
  }

  const groups = new Map<number, number[]>();
  items.forEach((_, i) => {
    const root = uf.find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });
  return { groups: [...groups.values()], usedAi, aiNote };
}
