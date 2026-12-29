import { useEffect, useMemo, useRef, useState } from 'react';
import type { CategoryFilter, VibeListItem } from '../categories';
import { GENRE_OPTIONS, VIBE_GROUPS, formatVibeLabel } from '../categories';
import { loadVibesList } from '../vibeCache';

type Props = {
  open: boolean;
  activeCategory: CategoryFilter | null;
  onClose: () => void;
  onSelectGenre: (genreId: number, genreName: string) => void;
  onSelectVibe: (vibeId: string, vibeLabel: string) => void;
};

export function BrowseSheet({
  open,
  activeCategory,
  onClose,
  onSelectGenre,
  onSelectVibe,
}: Props) {
  const [query, setQuery] = useState('');
  const [vibesList, setVibesList] = useState<VibeListItem[]>([]);
  const [vibesError, setVibesError] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    let cancelled = false;
    setVibesError(false);
    loadVibesList()
      .then((list) => {
        if (!cancelled) setVibesList(list);
      })
      .catch(() => {
        if (!cancelled) setVibesError(true);
      });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [open]);

  const vibeById = useMemo(() => {
    const map = new Map<string, VibeListItem>();
    for (const v of vibesList) map.set(v.id, v);
    return map;
  }, [vibesList]);

  const needle = query.trim().toLowerCase();

  const filteredGenres = useMemo(() => {
    if (!needle) return GENRE_OPTIONS;
    return GENRE_OPTIONS.filter((g) => g.name.toLowerCase().includes(needle));
  }, [needle]);

  // Epic is presented as a genre here (it is backed by the epic vibe list),
  // so it merges into the alphabetical genre chips and stays out of vibes.
  const genreDisplay = useMemo(() => {
    const items = filteredGenres.map((g) => ({
      key: `genre-${g.id}`,
      name: g.name,
      active: activeCategory?.genreId === g.id,
      vibeId: null as string | null,
      genreId: g.id as number | null,
    }));
    if (!needle || 'epic'.includes(needle)) {
      items.push({
        key: 'genre-epic',
        name: 'Epic',
        active: activeCategory?.vibeId === 'epic',
        vibeId: 'epic',
        genreId: null,
      });
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    return items;
  }, [filteredGenres, needle, activeCategory]);

  const groupedVibes = useMemo(() => {
    const placed = new Set<string>(['epic']);
    const match = (item: { id: string; label: string; definition?: string }) => {
      if (!needle) return true;
      return (
        item.label.toLowerCase().includes(needle) ||
        item.id.toLowerCase().includes(needle) ||
        (item.definition ? item.definition.toLowerCase().includes(needle) : false)
      );
    };

    const groups: Array<{ title: string; items: Array<{ id: string; label: string; definition?: string }> }> = [];
    for (const g of VIBE_GROUPS) {
      const items: Array<{ id: string; label: string; definition?: string }> = [];
      for (const id of g.ids) {
        placed.add(id);
        const found = vibeById.get(id);
        const item = found ?? { id, label: formatVibeLabel(id) };
        if (match(item)) items.push(item);
      }
      if (items.length > 0) groups.push({ title: g.title, items });
    }

    const extras: Array<{ id: string; label: string; definition?: string }> = [];
    for (const v of vibesList) {
      if (!placed.has(v.id) && match(v)) extras.push(v);
    }
    if (extras.length > 0) groups.push({ title: 'More vibes', items: extras });
    return groups;
  }, [needle, vibeById, vibesList]);

  if (!open) return null;

  const hasMatches = genreDisplay.length > 0 || groupedVibes.length > 0;

  return (
    <div
      className="browse-sheet-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="browse-sheet"
        role="dialog"
        aria-modal="false"
        aria-labelledby="browseSheetTitle"
      >
        <div className="browse-sheet-head">
          <h2 id="browseSheetTitle">Browse</h2>
          <button
            type="button"
            className="close-btn"
            aria-label="Close browse"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <label className="browse-filter-row">
          <span className="sr-only">Filter genres and vibes</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter genres and vibes…"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="reset-btn"
              onClick={() => setQuery('')}
            >
              Clear
            </button>
          )}
        </label>

        <div className="browse-scroll">
          {genreDisplay.length > 0 && (
            <section aria-label="Genres">
              <div className="browse-group-title">Genres</div>
              <div className="chips">
                {genreDisplay.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    className={`chip${g.active ? ' is-active' : ''}`}
                    aria-pressed={g.active}
                    aria-label={`Show ${g.name} titles`}
                    onClick={() => {
                      onClose();
                      if (g.vibeId) onSelectVibe(g.vibeId, g.name);
                      else if (g.genreId != null) onSelectGenre(g.genreId, g.name);
                    }}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            </section>
          )}

          {groupedVibes.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <div className="browse-group-title">{group.title}</div>
              <div className="chips">
                {group.items.map((v) => {
                  const active = activeCategory?.vibeId === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      className={`chip chip-secondary${active ? ' is-active' : ''}`}
                      title={v.definition || undefined}
                      aria-pressed={active}
                      aria-label={`Show ${v.label} titles`}
                      onClick={() => {
                        onClose();
                        onSelectVibe(v.id, v.label);
                      }}
                    >
                      {v.label}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}

          {vibesError && (
            <p className="extra-note">Could not refresh vibe descriptions — showing built-in vibes.</p>
          )}

          {!hasMatches && (
            <p className="browse-empty">No genres or vibes match “{query.trim()}”.</p>
          )}
        </div>
      </div>
    </div>
  );
}
