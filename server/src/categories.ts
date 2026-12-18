export const CATEGORIES = [
  'nz', 'politics', 'world', 'business', 'crime',
  'health', 'environment', 'science', 'sport', 'entertainment',
] as const;

export type Category = (typeof CATEGORIES)[number];

export function asCategory(value: unknown): Category {
  const v = String(value ?? '').toLowerCase().trim();
  return (CATEGORIES as readonly string[]).includes(v) ? (v as Category) : 'nz';
}
