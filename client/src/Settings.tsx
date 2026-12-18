import { useEffect, useRef } from 'react';
import { DEFAULT_PREFS, WEIGHTS, type Prefs, type Weight } from './prefs';
import { CATEGORIES, CATEGORY_NAMES } from './types';

interface Props {
  open: boolean;
  onClose: () => void;
  prefs: Prefs;
  onChange: (p: Prefs) => void;
  sources: string[];
}

const WEIGHT_NAMES: Record<Weight, string> = { less: 'Less', normal: 'Normal', more: 'More', hide: 'Hide' };

export function Settings({ open, onClose, prefs, onChange, sources }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="settings" onClose={onClose} aria-labelledby="settings-title">
      <header className="settings__head">
        <h2 id="settings-title">Personalise your front page</h2>
        <button type="button" className="text-button" onClick={onClose}>
          Done
        </button>
      </header>
      <p className="settings__intro">
        What matters is personal, so the order is yours to adjust. These choices stay in this browser.
      </p>

      <fieldset className="settings__group">
        <legend>Sections</legend>
        {CATEGORIES.map((c) => (
          <div className="weight-row" key={c} role="radiogroup" aria-label={CATEGORY_NAMES[c]}>
            <span className="weight-row__name">{CATEGORY_NAMES[c]}</span>
            <span className="weight-row__options">
              {WEIGHTS.map((w) => (
                <label key={w} className={prefs.weights[c] === w ? 'is-on' : ''}>
                  <input
                    type="radio"
                    name={`w-${c}`}
                    checked={prefs.weights[c] === w}
                    onChange={() => onChange({ ...prefs, weights: { ...prefs.weights, [c]: w } })}
                  />
                  {WEIGHT_NAMES[w]}
                </label>
              ))}
            </span>
          </div>
        ))}
      </fieldset>

      <fieldset className="settings__group">
        <legend>Outlets</legend>
        <div className="outlets">
          {sources.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                checked={!prefs.hiddenSources.includes(name)}
                onChange={(e) =>
                  onChange({
                    ...prefs,
                    hiddenSources: e.target.checked
                      ? prefs.hiddenSources.filter((s) => s !== name)
                      : [...prefs.hiddenSources, name],
                  })
                }
              />
              {name}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="settings__group">
        <legend>
          <label htmlFor="muted">Hide stories mentioning</label>
        </legend>
        <input
          id="muted"
          className="settings__input"
          type="text"
          placeholder="Words or names, separated by commas"
          value={prefs.mutedWords}
          onChange={(e) => onChange({ ...prefs, mutedWords: e.target.value })}
        />
      </fieldset>

      <footer className="settings__foot">
        <button type="button" className="text-button" onClick={() => onChange(DEFAULT_PREFS)}>
          Reset to normal
        </button>
      </footer>
    </dialog>
  );
}
