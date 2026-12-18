export const CATEGORIES = [
  'nz', 'politics', 'world', 'business', 'crime',
  'health', 'environment', 'science', 'sport', 'entertainment',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
  nz: 'New Zealand',
  politics: 'Politics',
  world: 'World',
  business: 'Business',
  crime: 'Crime & justice',
  health: 'Health',
  environment: 'Environment',
  science: 'Science & tech',
  sport: 'Sport',
  entertainment: 'Entertainment',
};

export interface Story {
  id: string;
  headline: string;
  summary: string;
  detail: string;
  category: Category;
  sources: { name: string; url: string }[];
  summarised: boolean;
  /** Until summarised: the outlet whose own headline and blurb are shown. */
  wordingFrom?: string;
  firstPublishedAt: string;
  lastPublishedAt: string;
  score: number;
  impact: number | null;
  nz: number | null;
}

export interface Status {
  updating: boolean;
  lastUpdate: { at: string; ok: boolean; aiNote: string | null } | null;
  days: { date: string; stories: number }[];
  sources: string[];
  timezone: string;
}
