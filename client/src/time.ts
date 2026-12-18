const TZ = 'Pacific/Auckland';

export function longDate(d = new Date()): string {
  return d.toLocaleDateString('en-NZ', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function clock(iso: string): string {
  return new Date(iso)
    .toLocaleTimeString('en-NZ', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
    .replace(' ', '')
    .toLowerCase();
}

/** "12 min ago", "3 hr ago", or "Tue 4:05pm" for anything older than a day. */
export function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} hr ago`;
  const day = new Date(iso).toLocaleDateString('en-NZ', { timeZone: TZ, weekday: 'short' });
  return `${day} ${clock(iso)}`;
}

/** NZ calendar date of now, as YYYY-MM-DD. */
export function todayNz(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

/** "Today", "Yesterday", or "Tue 16". `date` is YYYY-MM-DD in NZ time. */
export function dayLabel(date: string): string {
  const today = todayNz();
  const noon = new Date(`${date}T12:00:00+12:00`);
  const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() - 86_400_000));
  if (date === today) return 'Today';
  if (date === yesterday) return 'Yesterday';
  return noon.toLocaleDateString('en-NZ', { timeZone: TZ, weekday: 'short', day: 'numeric' });
}

/** "RNZ", "RNZ and Stuff", "RNZ, Stuff and 1News". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
