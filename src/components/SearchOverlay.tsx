import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ChevronRight, Clock3, LocateFixed, MapPin, Search, Trash2, X } from 'lucide-react';
import { findNearbyPlaces, kmBetween, searchPlaces, type NearbyPlaces, type Place, type Units } from '../lib/api';
import {
  clearRecents,
  loadPopular,
  loadRecents,
  removeRecent,
  savePopular,
  saveRecent,
} from '../lib/storage';
import { usePopup } from '../lib/usePopup';
import { tempText } from '../lib/units';

interface SearchOverlayProps {
  open: boolean;
  locating: boolean;
  units: Units;
  onClose: () => void;
  onSelect: (place: Place) => void;
  onUseCurrentLocation: () => Promise<void>;
}

const QUICK_PLACES: Place[] = [
  { id: 'quick-tokyo', name: 'Tokyo', admin1: 'Tokyo', country: 'Japan', countryCode: 'JP', latitude: 35.6762, longitude: 139.6503, source: 'search' },
  { id: 'quick-london', name: 'London', admin1: 'England', country: 'United Kingdom', countryCode: 'GB', latitude: 51.5072, longitude: -0.1276, source: 'search' },
  { id: 'quick-new-york', name: 'New York', admin1: 'New York', country: 'United States', countryCode: 'US', latitude: 40.7128, longitude: -74.006, source: 'search' },
  { id: 'quick-paris', name: 'Paris', admin1: 'Île-de-France', country: 'France', countryCode: 'FR', latitude: 48.8566, longitude: 2.3522, source: 'search' },
  { id: 'quick-cape-town', name: 'Cape Town', admin1: 'Western Cape', country: 'South Africa', countryCode: 'ZA', latitude: -33.9249, longitude: 18.4241, source: 'search' },
  { id: 'quick-sydney', name: 'Sydney', admin1: 'New South Wales', country: 'Australia', countryCode: 'AU', latitude: -33.8688, longitude: 151.2093, source: 'search' },
];

const SWIPE_COMMIT = 64;
const SWIPE_MAX = 150;
const LONG_PRESS_MS = 420;

function storedPopular(): Place[] {
  return loadPopular() ?? QUICK_PLACES;
}

export function placeSubtitle(place: Place): string {
  return [place.admin1, place.country].filter((part, index, array) => part && array.indexOf(part) === index).join(', ');
}

interface PressState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  timer: number | null;
  dragging: boolean;
}

interface SwipeState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  axis: 'x' | 'y' | null;
  dx: number;
}

export function SearchOverlay({ open, locating, units, onClose, onSelect, onUseCurrentLocation }: SearchOverlayProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle');
  const [error, setError] = useState('');
  const [nearby, setNearby] = useState<NearbyPlaces | null>(null);
  const [recents, setRecents] = useState<Place[]>(() => loadRecents());
  const [popular, setPopular] = useState<Place[]>(() => storedPopular());
  const [temps, setTemps] = useState<Record<string, number | null>>({});
  const [locatingHere, setLocatingHere] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [deleteHot, setDeleteHot] = useState(false);
  const [swipeId, setSwipeId] = useState<string | null>(null);
  const [swipeDx, setSwipeDx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const popularRef = useRef(popular);
  popularRef.current = popular;
  const pressRef = useRef<PressState | null>(null);
  const swipeRef = useRef<SwipeState | null>(null);
  const deleteHotRef = useRef(false);
  const suppressClickRef = useRef(false);
  const tempCacheRef = useRef<Record<string, number | null>>({});

  // A left swipe on the search sheet closes it (rows and place tiles keep their own gestures).
  usePopup(open, onClose, '.place-row.swipeable, .quick-place, input');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setResults([]);
    setStatus('idle');
    setError('');
    setRecents(loadRecents());
    const nextPopular = storedPopular();
    popularRef.current = nextPopular;
    setPopular(nextPopular);
    setEditMode(false);
    setDragId(null);
    setDeleteHot(false);
    deleteHotRef.current = false;
    setSwipeId(null);
    setSwipeDx(0);
    swipeRef.current = null;
    pressRef.current = null;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 180);
    return () => {
      window.clearTimeout(timer);
      pressRef.current = null;
      swipeRef.current = null;
    };
  }, [open, onClose]);

  // While a held tile is moving, stop the sheet from scrolling under the finger.
  useEffect(() => {
    const blockScroll = (event: TouchEvent) => {
      if (pressRef.current?.dragging && event.cancelable) event.preventDefault();
    };
    document.addEventListener('touchmove', blockScroll, { passive: false });
    return () => document.removeEventListener('touchmove', blockScroll);
  }, []);

  /* ---------------- Temperatures for recent and popular places ---------------- */
  const trackedPlaces = [...recents, ...popular].filter(
    (place, index, list) => list.findIndex((item) => item.id === place.id) === index,
  );
  const tempsKey = trackedPlaces.map((place) => `${place.id}:${place.latitude}:${place.longitude}`).join('|');
  useEffect(() => {
    if (!open) return;
    const missing = trackedPlaces.filter((place) => !(place.id in tempCacheRef.current));
    if (missing.length === 0) {
      setTemps({ ...tempCacheRef.current });
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({
          latitude: missing.map((place) => place.latitude.toFixed(3)).join(','),
          longitude: missing.map((place) => place.longitude.toFixed(3)).join(','),
          current: 'temperature_2m',
          timezone: 'auto',
        });
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const raw = (await response.json()) as
          | { current?: { temperature_2m?: number | null } }
          | Array<{ current?: { temperature_2m?: number | null } }>;
        const list = Array.isArray(raw) ? raw : [raw];
        missing.forEach((place, index) => {
          const value = list[index]?.current?.temperature_2m;
          tempCacheRef.current[place.id] = typeof value === 'number' && Number.isFinite(value) ? value : null;
        });
        if (!controller.signal.aborted) setTemps({ ...tempCacheRef.current });
      } catch {
        // Temperatures are optional; the tiles still work without them.
      }
    })();
    return () => controller.abort();
  }, [open, tempsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setStatus('idle');
      setError('');
      return;
    }
    const controller = new AbortController();
    setStatus('loading');
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchPlaces(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setResults(found);
        setNearby(null);
        setStatus(found.length ? 'ready' : 'empty');
        if (!found.length) {
          try {
            const near = await findNearbyPlaces(trimmed, controller.signal);
            if (!controller.signal.aborted) setNearby(near);
          } catch {
            // The plain "No places found" message stays.
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Search failed. Please try again.');
        setStatus('error');
      }
    }, 280);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, retryKey]);

  const trimmedQuery = query.trim();

  if (!open) return null;

  const choose = (place: Place) => {
    const next = saveRecent(place);
    setRecents(next);
    onSelect(place);
  };

  const clear = () => {
    clearRecents();
    setRecents([]);
  };

  const updatePopular = (next: Place[]) => {
    popularRef.current = next;
    setPopular(next);
    savePopular(next);
  };

  const deletePopular = (id: string) => {
    updatePopular(popularRef.current.filter((place) => place.id !== id));
  };

  const useCurrent = async () => {
    if (locatingHere) return;
    setLocatingHere(true);
    try {
      await onUseCurrentLocation();
      onClose();
    } catch {
      // The app shows the reason as a toast; keep the search sheet open.
    } finally {
      setLocatingHere(false);
    }
  };

  /* ---------------- Recent row swipe: left removes, right promotes ---------------- */
  const onRecentDown = (event: ReactPointerEvent<HTMLButtonElement>, place: Place) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    swipeRef.current = {
      id: place.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      axis: null,
      dx: 0,
    };
    setSwipeId(place.id);
    setSwipeDx(0);
  };

  const onRecentMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const dx = event.clientX - swipe.startX;
    const dy = event.clientY - swipe.startY;
    if (!swipe.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      swipe.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (swipe.axis === 'x') {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Capture is optional; the swipe still tracks while the finger is on the row.
        }
      }
    }
    if (swipe.axis !== 'x') return;
    swipe.dx = Math.max(-SWIPE_MAX, Math.min(SWIPE_MAX, dx));
    setSwipeDx(swipe.dx);
  };

  const finishSwipe = (event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore capture errors.
    }
    setSwipeId(null);
    setSwipeDx(0);
    if (swipe.axis) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 320);
    }
    if (!commit || swipe.axis !== 'x') return;
    if (swipe.dx <= -SWIPE_COMMIT) {
      setRecents(removeRecent(swipe.id));
      return;
    }
    if (swipe.dx >= SWIPE_COMMIT) {
      const place = recents.find((item) => item.id === swipe.id);
      if (!place) return;
      setRecents(removeRecent(place.id));
      updatePopular([place, ...popularRef.current.filter((item) => item.id !== place.id)]);
    }
  };

  /* ---------------- Popular tile press-and-hold: reorder or delete ---------------- */
  const beginPopularDrag = (id: string, element: HTMLDivElement, pointerId: number) => {
    const press = pressRef.current;
    if (!press) return;
    if (press.timer !== null) {
      window.clearTimeout(press.timer);
      press.timer = null;
    }
    press.dragging = true;
    setEditMode(true);
    setDragId(id);
    try {
      element.setPointerCapture(pointerId);
    } catch {
      // Capture is optional.
    }
    if (typeof navigator.vibrate === 'function') navigator.vibrate(12);
  };

  const onPopularDown = (event: ReactPointerEvent<HTMLDivElement>, place: Place) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as HTMLElement).closest('.quick-delete')) return;
    suppressClickRef.current = false;
    const element = event.currentTarget;
    const press: PressState = {
      id: place.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      timer: null,
      dragging: false,
    };
    pressRef.current = press;
    if (editMode) {
      beginPopularDrag(place.id, element, event.pointerId);
      return;
    }
    press.timer = window.setTimeout(() => {
      if (pressRef.current === press) beginPopularDrag(place.id, element, event.pointerId);
    }, LONG_PRESS_MS);
  };

  const onPopularMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    if (!press.dragging) {
      const moved = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (moved > 10) {
        // The finger is scrolling the sheet, not holding the tile.
        if (press.timer !== null) window.clearTimeout(press.timer);
        pressRef.current = null;
      }
      return;
    }
    if (event.cancelable) event.preventDefault();
    const under = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    const hot = Boolean(under?.closest('[data-delete-zone]'));
    if (hot !== deleteHotRef.current) {
      deleteHotRef.current = hot;
      setDeleteHot(hot);
    }
    const tile = under?.closest('[data-popular-id]') as HTMLElement | null;
    const targetId = tile?.dataset.popularId;
    if (!targetId || targetId === press.id) return;
    const current = popularRef.current;
    const from = current.findIndex((place) => place.id === press.id);
    const to = current.findIndex((place) => place.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    updatePopular(next);
  };

  const endPopularPress = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    if (press.timer !== null) window.clearTimeout(press.timer);
    pressRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore capture errors.
    }
    if (!press.dragging) return;
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 320);
    if (commit && deleteHotRef.current) {
      updatePopular(popularRef.current.filter((place) => place.id !== press.id));
    }
    deleteHotRef.current = false;
    setDeleteHot(false);
    setDragId(null);
  };

  const busyLocating = locating || locatingHere;

  return (
    <div className="overlay search-overlay" role="dialog" aria-modal="true" aria-label="Search places">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="search-panel">
        <div className="search-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <div className="search-head-title">
            <span className="eyebrow">Places</span>
            <h2>Search weather</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close search">
            <X size={20} />
          </button>
        </div>

        <div className="search-field">
          <Search size={19} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="City, region or country"
            aria-label="Search for a city, region or country"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && results.length > 0) {
                event.preventDefault();
                choose(results[0]);
              }
            }}
          />
          {status === 'loading' ? (
            <span className="spinner" aria-label="Searching" />
          ) : (
            query.length > 0 && (
              <button className="field-clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={16} />
              </button>
            )
          )}
        </div>

        <div className="search-body">
          {trimmedQuery.length < 2 && (<button className="current-location-card" onClick={useCurrent} disabled={busyLocating}>
            <span className="current-location-icon">
              <LocateFixed size={20} />
            </span>
            <span className="current-location-text">
              <strong>Use my current location</strong>
              <small>Reads your device location and shows the weather there</small>
            </span>
            {busyLocating ? <span className="spinner" aria-label="Finding your location" /> : <ChevronRight size={18} />}
          </button>)}

          {trimmedQuery.length >= 2 ? (
            <>
              {(status === 'ready' || (status === 'loading' && results.length > 0)) && (
                <div className="result-list" role="listbox" aria-label="Search results">
                  {results.map((place) => (
                    <button className="place-row" key={place.id} role="option" aria-selected="false" onClick={() => choose(place)}>
                      <span className="place-icon">
                        <MapPin size={17} />
                      </span>
                      <span className="place-text">
                        <strong>{place.name}</strong>
                        <small>{placeSubtitle(place) || 'Location'}</small>
                      </span>
                      {place.countryCode && <span className="country-badge">{place.countryCode}</span>}
                      <ChevronRight size={17} className="place-chevron" />
                    </button>
                  ))}
                </div>
              )}
              {status === 'loading' && results.length === 0 && (
                <div className="search-state">
                  <span className="spinner large" />
                  <p>Searching for “{trimmedQuery}”…</p>
                </div>
              )}
              {status === 'empty' && nearby && nearby.places.length > 0 ? (
                <div className="nearby-block">
                  <div className="nearby-head">
                    <Search size={26} />
                    <strong>No Forecast at this location</strong>
                    <span>These are the closest options</span>
                  </div>
                  <div className="result-list" role="listbox" aria-label="Closest places">
                    {nearby.places.map((place) => {
                      const km = nearby.target ? kmBetween(nearby.target.latitude, nearby.target.longitude, place.latitude, place.longitude) : null;
                      const dist = km === null ? '' : units === 'imperial' ? `${Math.max(1, Math.round(km * 0.621371))} mi` : `${Math.max(1, Math.round(km))} km`;
                      return (
                        <button className="place-row" key={place.id} role="option" aria-selected="false" onClick={() => choose(place)}>
                          <span className="place-icon">
                            <MapPin size={17} />
                          </span>
                          <span className="place-text">
                            <strong>{place.name}</strong>
                            <small>{placeSubtitle(place) || 'Location'}</small>
                          </span>
                          {dist && <span className="nearby-dist">{dist} away</span>}
                          {place.countryCode && <span className="country-badge">{place.countryCode}</span>}
                          <ChevronRight size={17} className="place-chevron" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : status === 'empty' ? (
                <div className="search-state">
                  <span className="state-icon">
                    <Search size={22} />
                  </span>
                  <strong>No places found</strong>
                  <p>Check the spelling or try a nearby larger town.</p>
                </div>
              ) : null}
              {status === 'error' && (
                <div className="search-state">
                  <strong>Search is unavailable</strong>
                  <p>{error}</p>
                  <button type="button" className="text-btn" onClick={() => setRetryKey((key) => key + 1)}>
                    Try again
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              {recents.length > 0 && (
                <section className="search-section">
                  <div className="search-section-head">
                    <h3>Recent</h3>
                    <button className="text-btn" onClick={clear}>
                      Clear
                    </button>
                  </div>
                  <p className="swipe-hint">Swipe left to remove · swipe right to save to Popular places</p>
                  <div className="result-list">
                    {recents.map((place) => {
                      const swiping = swipeId === place.id;
                      const temp = temps[place.id];
                      const tempLabel = typeof temp === 'number' ? `${tempText(temp, units)}°` : '–';
                      return (
                        <button
                          className={`place-row swipeable ${swiping ? 'is-swiping' : ''}`}
                          key={place.id}
                          aria-label={`${place.name}, ${placeSubtitle(place) || 'Location'}, ${tempLabel}`}
                          style={swiping ? { transform: `translateX(${swipeDx}px)` } : undefined}
                          onPointerDown={(event) => onRecentDown(event, place)}
                          onPointerMove={onRecentMove}
                          onPointerUp={(event) => finishSwipe(event, true)}
                          onPointerCancel={(event) => finishSwipe(event, false)}
                          onClick={() => {
                            if (!suppressClickRef.current) choose(place);
                          }}
                        >
                          <span className="place-icon recent">
                            <Clock3 size={17} />
                          </span>
                          <span className="place-text">
                            <span className="place-name-row">
                              <strong>{place.name}</strong>
                              <span className="place-temp">{tempLabel}</span>
                            </span>
                            <small>{placeSubtitle(place) || 'Location'}</small>
                          </span>
                          {place.countryCode && <span className="country-badge">{place.countryCode}</span>}
                          <ChevronRight size={17} className="place-chevron" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="search-section">
                <div className="search-section-head">
                  <h3>{recents.length ? 'Popular places' : 'Try a place'}</h3>
                  {editMode && (
                    <button className="text-btn" onClick={() => setEditMode(false)}>
                      Done
                    </button>
                  )}
                </div>
                {popular.length > 0 && (
                  <p className="swipe-hint">
                    {editMode
                      ? 'Drag a place to move it. Press X to delete it.'
                      : 'Hold a place to move it or delete it.'}
                  </p>
                )}
                {popular.length === 0 ? (
                  <div className="search-state popular-empty">
                    <strong>No popular places</strong>
                    <p>Swipe a recent place to the right to save it here.</p>
                  </div>
                ) : (
                  <div className={`quick-grid ${editMode ? 'is-editing' : ''}`}>
                    {popular.map((place) => {
                      const temp = temps[place.id];
                      const tempLabel = typeof temp === 'number' ? `${tempText(temp, units)}°` : '–';
                      return (
                        <div
                          role="button"
                          tabIndex={0}
                          className={`quick-place ${editMode ? 'is-editing' : ''} ${dragId === place.id ? 'is-dragging' : ''}`}
                          key={place.id}
                          data-popular-id={place.id}
                          aria-label={`${place.name}, ${place.country ?? 'place'}, ${tempLabel}`}
                          onPointerDown={(event) => onPopularDown(event, place)}
                          onPointerMove={onPopularMove}
                          onPointerUp={(event) => endPopularPress(event, true)}
                          onPointerCancel={(event) => endPopularPress(event, false)}
                          onClick={() => {
                            if (suppressClickRef.current || editMode) return;
                            choose(place);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              if (!editMode) choose(place);
                            }
                          }}
                        >
                          <span className="quick-flag">{place.countryCode}</span>
                          <span className="quick-place-text">
                            <strong>{place.name}</strong>
                            <small>{place.country}</small>
                          </span>
                          <span className="quick-temp">{tempLabel}</span>
                          {editMode && (
                            <button
                              type="button"
                              className="quick-delete"
                              aria-label={`Delete ${place.name} from popular places`}
                              onClick={(event) => {
                                event.stopPropagation();
                                deletePopular(place.id);
                              }}
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {dragId && (
                  <div className={`popular-delete-zone ${deleteHot ? 'is-hot' : ''}`} data-delete-zone>
                    <Trash2 size={15} /> Drag here to delete
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
