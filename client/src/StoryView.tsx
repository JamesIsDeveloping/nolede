import { useId, useState } from 'react';
import { ago } from './time';
import { CATEGORY_NAMES, type Story } from './types';

interface Props {
  story: Story;
  variant: 'lead' | 'top' | 'list';
  showSection?: boolean;
}

export function StoryView({ story, variant, showSection }: Props) {
  // The lead story shows its longer paragraph straight away; the rest open on request.
  const [open, setOpen] = useState(variant === 'lead');
  const detailId = useId();
  const names = story.sources.map((s) => s.name);
  const hasDetail = story.detail.trim().length > 0;
  const Heading = variant === 'list' ? 'h3' : 'h2';

  return (
    <article className={`story story--${variant}`}>
      {showSection && <p className="story__section">{CATEGORY_NAMES[story.category]}</p>}
      <Heading className="story__headline">
        {hasDetail ? (
          <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((o) => !o)}>
            {story.headline}
          </button>
        ) : (
          <a href={story.sources[0]?.url} target="_blank" rel="noopener noreferrer">
            {story.headline}
          </a>
        )}
      </Heading>
      {story.summary && <p className="story__summary">{story.summary}</p>}
      {hasDetail && open && (
        <p className="story__detail" id={detailId}>
          {story.detail}
        </p>
      )}
      <p className="story__meta">
        <span className="story__sources">
          {story.sources.map((s, i) => (
            <span key={s.name}>
              {i > 0 && (i === story.sources.length - 1 ? ' and ' : ', ')}
              <a href={s.url} target="_blank" rel="noopener noreferrer">
                {s.name}
              </a>
            </span>
          ))}
        </span>
        <span className="story__dot" aria-hidden="true">
          ·
        </span>
        <time dateTime={story.lastPublishedAt}>{ago(story.lastPublishedAt)}</time>
        {!story.summarised && (
          <>
            <span className="story__dot" aria-hidden="true">
              ·
            </span>
            <span className="story__flag" title="Not summarised yet: this is the outlet's own headline and blurb. It will be summarised at the next update.">
              {story.wordingFrom || names[0]}'s headline, not yet summarised
            </span>
          </>
        )}
      </p>
    </article>
  );
}
