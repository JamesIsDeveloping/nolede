import { useEffect, useMemo, useState } from 'react';
import { fetchStatus, fetchStories } from './api';
import { isTuned, personalise, usePrefs, type Weight } from './prefs';
import { Settings } from './Settings';
import { StoryView } from './StoryView';
import { clock, dayLabel, listNames, longDate, todayNz } from './time';
import { CATEGORIES, CATEGORY_NAMES, type Category, type Status, type Story } from './types';

type Section = 'top' | Category;
const PER_SECTION = 4;
const ORDER: Weight[] = ['more', 'normal', 'less'];

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [stories, setStories] = useState<Story[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('top');
  const [error, setError] = useState<string | null>(null);
  const [tuning, setTuning] = useState(false);
  const [prefs, setPrefs] = usePrefs();

  // Status every five minutes; stories again whenever an update has finished.
  useEffect(() => {
    const load = () => fetchStatus().then(setStatus).catch(() => {});
    void load();
    const id = setInterval(load, 5 * 60_000);
    return () => clearInterval(id);
  }, []);

  const lastUpdateAt = status?.lastUpdate?.at ?? '';
  useEffect(() => {
    let current = true;
    fetchStories(day)
      .then((s) => current && (setStories(s), setError(null)))
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [day, lastUpdateAt]);

  const ranked = useMemo(() => personalise(stories ?? [], prefs, day === null), [stories, prefs, day]);
  const waitingCount = ranked.filter((s) => !s.summarised).length;

  function choose(next: Section) {
    setSection(next);
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="page">
      <header className="masthead">
        <div className="masthead__dateline">
          <span>{longDate()}</span>
          <span>{status?.updating ? 'Updating now…' : updatedLabel(lastUpdateAt)}</span>
        </div>
        <h1 className="masthead__title">
          <a href="/" onClick={(e) => (e.preventDefault(), setDay(null), choose('top'))}>
            Nolede
          </a>
        </h1>
        <p className="masthead__tagline">The news from New Zealand and the world, in brief</p>
      </header>

      <nav className="sections" aria-label="Sections">
        <button type="button" aria-current={section === 'top' ? 'page' : undefined} onClick={() => choose('top')}>
          Front page
        </button>
        {CATEGORIES.filter((c) => prefs.weights[c] !== 'hide').map((c) => (
          <button key={c} type="button" aria-current={section === c ? 'page' : undefined} onClick={() => choose(c)}>
            {CATEGORY_NAMES[c]}
          </button>
        ))}
      </nav>

      <div className="toolbar">
        <div className="days" role="group" aria-label="Day">
          <button type="button" aria-pressed={day === null} onClick={() => setDay(null)}>
            Last 24 hours
          </button>
          {(status?.days ?? [])
            .filter((d) => d.date <= todayNz())
            .map((d) => (
              <button key={d.date} type="button" aria-pressed={day === d.date} onClick={() => setDay(d.date)}>
                {dayLabel(d.date)}
              </button>
            ))}
        </div>
        <button type="button" className="text-button tune" onClick={() => setTuning(true)}>
          Personalise{isTuned(prefs) ? ' (on)' : ''}
        </button>
      </div>

      {waitingCount > 0 && !status?.updating && (
        <p className="notice">
          {waitingCount === 1 ? 'One story isn’t' : `${waitingCount} stories aren’t`} summarised yet, so{' '}
          {waitingCount === 1 ? 'it shows' : 'they show'} the outlet’s own headline. They’ll be summarised at the next update.
        </p>
      )}
      {error && <p className="notice">Couldn't load the news ({error}). Try again shortly.</p>}

      <main>
        {stories === null && !error ? (
          <p className="empty">Loading…</p>
        ) : ranked.length === 0 ? (
          <p className="empty">
            {stories?.length
              ? 'Nothing left after your changes. Open “Personalise” to show more.'
              : 'No stories yet. The first update runs a minute after start-up; check back soon.'}
          </p>
        ) : section === 'top' ? (
          <FrontPage ranked={ranked} weights={prefs.weights} onSection={choose} />
        ) : (
          <SectionPage section={section} ranked={ranked} />
        )}
      </main>

      <footer className="colophon">
        <p>
          Nolede reads the public news feeds of {status ? listNames(status.sources) : 'New Zealand and world news outlets'}{' '}
          a few times a day. Reports of the same event are grouped, and Google’s Gemini writes neutral short versions
          from the outlets’ own reporting, ordered by how much each story matters to New Zealand. It can get things
          wrong: follow the links for the full story, and support the outlets that do the reporting.
        </p>
        <p>
          <a href="https://james.satherley.org" target="_blank" rel="noopener noreferrer">
            Made by James
          </a>
        </p>
      </footer>

      {status && (
        <Settings open={tuning} onClose={() => setTuning(false)} prefs={prefs} onChange={setPrefs} sources={status.sources} />
      )}
    </div>
  );
}

/** "Updated 12:31pm", or "Updated Yesterday 9:30pm" when the last update wasn't today. */
function updatedLabel(iso: string): string {
  if (!iso) return '';
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(iso));
  return `Updated ${date === todayNz() ? '' : dayLabel(date) + ' '}${clock(iso)}`;
}

function FrontPage({ ranked, weights, onSection }: { ranked: Story[]; weights: Record<Category, Weight>; onSection: (s: Section) => void }) {
  const [lead, ...rest] = ranked;
  const top = rest.slice(0, 4);
  const shown = new Set([lead, ...top].map((s) => s?.id));
  const remaining = ranked.filter((s) => !shown.has(s.id));
  const sections = ORDER.flatMap((w) => CATEGORIES.filter((c) => weights[c] === w))
    .map((c) => ({ c, list: remaining.filter((s) => s.category === c) }))
    .filter((x) => x.list.length > 0);

  return (
    <>
      {lead && (
        <section className="front" aria-label="Top stories">
          <StoryView story={lead} variant="lead" showSection />
          {top.length > 0 && (
            <div className="front__grid">
              {top.map((s) => (
                <StoryView key={s.id} story={s} variant="top" showSection />
              ))}
            </div>
          )}
        </section>
      )}
      {sections.map(({ c, list }) => (
        <section className="desk" key={c} aria-labelledby={`desk-${c}`}>
          <h2 className="desk__title" id={`desk-${c}`}>
            <button type="button" onClick={() => onSection(c)}>
              {CATEGORY_NAMES[c]}
            </button>
          </h2>
          <div className="desk__list">
            {list.slice(0, PER_SECTION).map((s) => (
              <StoryView key={s.id} story={s} variant="list" />
            ))}
          </div>
          {list.length > PER_SECTION && (
            <button type="button" className="text-button desk__more" onClick={() => onSection(c)}>
              All {list.length} in {CATEGORY_NAMES[c]}
            </button>
          )}
        </section>
      ))}
    </>
  );
}

function SectionPage({ section, ranked }: { section: Category; ranked: Story[] }) {
  const list = ranked.filter((s) => s.category === section);
  return (
    <section className="desk desk--page" aria-labelledby="section-title">
      <h2 className="desk__title" id="section-title">
        {CATEGORY_NAMES[section]}
      </h2>
      {list.length === 0 ? (
        <p className="empty">Nothing in {CATEGORY_NAMES[section]} for this period.</p>
      ) : (
        <div className="desk__list">
          {list.map((s) => (
            <StoryView key={s.id} story={s} variant="list" />
          ))}
        </div>
      )}
    </section>
  );
}
