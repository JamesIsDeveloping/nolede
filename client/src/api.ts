import type { Status, Story } from './types';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`);
  if (!res.ok) throw new Error(`The server said ${res.status}`);
  return (await res.json()) as T;
}

export const fetchStatus = () => get<Status>('/status');
export const fetchStories = (day: string | null) => get<Story[]>(day ? `/stories?day=${day}` : '/stories');
