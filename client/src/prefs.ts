import { useEffect, useState } from 'react';
import { CATEGORIES, type Category, type Story } from './types';

/** How much a reader wants of each section. Kept in their browser only. */
export type Weight = 'more' | 'normal' | 'less' | 'hide';
export const WEIGHTS: Weight[] = ['less', 'normal', 'more', 'hide'];
const FACTOR: Record<Weight, number> = { more: 1.6, normal: 1, less: 0.5, hide: 0 };

export interface Prefs {
  weights: Record<Category, Weight>;
  hiddenSources: string[];
  mutedWords: string;
}

const KEY = 'nolede.prefs.v2';
export const DEFAULT_PREFS: Prefs = {
  weights: Object.fromEntries(CATEGORIES.map((c) => [c, 'normal'])) as Record<Category, Weight>,
  hiddenSources: [],
  mutedWords: '',
};

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      weights: { ...DEFAULT_PREFS.weights, ...(saved.weights ?? {}) },
      hiddenSources: Array.isArray(saved.hiddenSources) ? saved.hiddenSources : [],
      mutedWords: typeof saved.mutedWords === 'string' ? saved.mutedWords : '',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function usePrefs(): [Prefs, (p: Prefs) => void] {
  const [prefs, setPrefs] = useState<Prefs>(load);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  }, [prefs]);
  return [prefs, setPrefs];
}

export function isTuned(prefs: Prefs): boolean {
  return (
    prefs.hiddenSources.length > 0 ||
    prefs.mutedWords.trim() !== '' ||
    CATEGORIES.some((c) => prefs.weights[c] !== 'normal')
  );
}

function mutedPattern(words: string): RegExp | null {
  const list = words.split(',').map((w) => w.trim()).filter(Boolean);
  if (!list.length) return null;
  const escaped = list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`\\b(${escaped.join('|')})`, 'i');
}

/**
 * Apply a reader's preferences: drop hidden sections, outlets and muted words, then sort by the
 * server's neutral score, weighted by section and nudged towards fresher stories.
 */
export function personalise(stories: Story[], prefs: Prefs, preferFresh: boolean): Story[] {
  const muted = mutedPattern(prefs.mutedWords);
  const hidden = new Set(prefs.hiddenSources);
  const now = Date.now();
  return stories
    .map((s) => ({ ...s, sources: s.sources.filter((src) => !hidden.has(src.name)) }))
    .filter((s) => s.sources.length > 0 && prefs.weights[s.category] !== 'hide')
    .filter((s) => !muted || !muted.test(`${s.headline} ${s.summary}`))
    .map((s) => {
      const ageHours = (now - new Date(s.lastPublishedAt).getTime()) / 3600_000;
      // Importance leads; age only nudges, so a big story from this morning stays above minor new ones.
      const freshness = !preferFresh ? 1 : ageHours < 12 ? 1 : ageHours < 24 ? 0.95 : 0.88;
      return { story: s, rank: (s.score + 10) * FACTOR[prefs.weights[s.category]] * freshness };
    })
    .sort((a, b) => b.rank - a.rank)
    .map((x) => x.story);
}
