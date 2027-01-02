import { syncWidget } from './lib/widgetBridge';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronRight,
  CloudOff,
  CloudSun,
  LocateFixed,
  MapPin,
  Radar as RadarIcon,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import {
  ApiError,
  DEFAULT_PLACE,
  fetchForecast,
  locateByNetwork,
  placeFromCoords,
  type ForecastData,
  type Place,
  type Units,
} from './lib/api';
import {
  EMPTY_EXTRAS,
  fetchAirQuality,
  fetchAurora,
  fetchForecastAccuracy,
  fetchLastYearForecast,
  fetchRecordTemps,
  lastYearDate,
  type Extras,
} from './lib/extras';
import { fetchWeatherAlerts } from './lib/alerts';
import { fetchCloudCeiling } from './lib/ceiling';
import { getDevicePosition } from './lib/location';
import { getModel, type ModelId } from './lib/models';
import { AUTO_MODEL_INTERVAL_MS, pickMostAccurateModel } from './lib/autoModel';
import { applySensor, type WeatherSensor } from './lib/sensors';
import {
  clearSensor,
  loadCachedForecast,
  loadModel,
  loadAutoModel,
  saveAutoModel,
  loadPlace,
  loadSensor,
  loadTheme,
  loadTimeFormat,
  loadMotionOpacity,
  applyMotionOpacity,
  loadUnits,
  saveCachedForecast,
  saveModel,
  savePlace,
  saveSensor,
  saveTheme,
  saveTimeFormat,
  saveUnits,
  type ThemePreference,
  type UnitPreference,
} from './lib/storage';
import { elevationText } from './lib/units';
import { formatClockTime, formatCoords, type TimeFormat } from './lib/weather';
import { ForecastView } from './components/ForecastView';
import { ModelSheet } from './components/ModelSheet';
import { NowView } from './components/NowView';
import { RadarView } from './components/RadarView';
import { SearchOverlay } from './components/SearchOverlay';
import { SensorSheet } from './components/SensorSheet';
import { SettingsView } from './components/SettingsView';

type Tab = 'now' | 'forecast' | 'radar';
type Phase = 'locating' | 'loading' | 'refreshing' | 'ready' | 'error';

interface Toast {
  message: string;
  tone: 'info' | 'error';
}

const PULL_THRESHOLD = 60;

function sourceLabel(place: Place): string {
  switch (place.source) {
    case 'gps':
      return 'Current location';
    case 'ip':
      return 'Approximate (from network, tap Locate)';
    case 'search':
      return 'Selected location';
    default:
      return 'Default location';
  }
}

function BrandGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <path
        d="M3 8h10a3 3 0 1 0-3-3M2 12h15a3 3 0 1 1-3 3M5 16h7a2.6 2.6 0 1 1-2.6 2.6"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LoadingSkeleton({ place }: { place: Place | null }) {
  return (
    <div className="tab-view loading-view" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading forecast{place ? ` for ${place.name}` : ''}…</span>
      <div className="skeleton skeleton-hero" />
      <div className="skeleton skeleton-row" />
      <div className="skeleton skeleton-panel" />
      <div className="skeleton-grid">
        <div className="skeleton skeleton-stat" />
        <div className="skeleton skeleton-stat" />
      </div>
    </div>
  );
}

function LocatingState() {
  return (
    <div className="state-view locating-view" role="status" aria-live="polite">
      <div className="locator-orb">
        <span className="orb-ring ring-1" />
        <span className="orb-ring ring-2" />
        <span className="orb-core">
          <LocateFixed size={26} />
        </span>
      </div>
      <h2>Finding your weather…</h2>
      <p>Reading your location so the forecast opens where you are.</p>
    </div>
  );
}

export default function App() {
  const [place, setPlace] = useState<Place | null>(() => loadPlace());
  const [modelId, setModelId] = useState<ModelId>(() => loadModel());
  const [autoPick, setAutoPick] = useState<ModelId>(() => loadAutoModel());
  /** The model actually requested: the user's choice, or the current pick of the Most Accurate Model. */
  const effectiveModelId: ModelId = modelId === 'current_accurate' ? autoPick : modelId;
  const [unitsPref, setUnitsPref] = useState<UnitPreference>(() => loadUnits());
  const [theme, setTheme] = useState<ThemePreference>(() => loadTheme());
  const [timeFormat, setTimeFormat] = useState<TimeFormat>(() => loadTimeFormat());
  const [data, setData] = useState<ForecastData | null>(() => {
    const saved = loadPlace();
    return saved ? loadCachedForecast(saved.id) : null;
  });
  const [extras, setExtras] = useState<Extras>(EMPTY_EXTRAS);
  const [phase, setPhase] = useState<Phase>(() => {
    const saved = loadPlace();
    if (!saved) return 'locating';
    return loadCachedForecast(saved.id) ? 'ready' : 'loading';
  });
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<Tab>('now');
  const [nowSimple, setNowSimple] = useState(false);
  useEffect(() => {
    applyMotionOpacity(loadMotionOpacity());
  }, []);
  const [forecastLongRange, setForecastLongRange] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [sensorOpen, setSensorOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sensor, setSensor] = useState<WeatherSensor | null>(() => {
    const saved = loadPlace();
    return saved ? loadSensor(saved.id) : null;
  });
  const [locating, setLocating] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const dataRef = useRef<ForecastData | null>(data);
  dataRef.current = data;
  const manualPlaceRef = useRef(false);
  const autoLocateStartedRef = useRef(false);
  const extrasPlaceRef = useRef('');
  const extrasModelRef = useRef<ModelId | null>(null);
  const pullDistanceRef = useRef(0);
  pullDistanceRef.current = pullDistance;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = searchOpen || modelOpen || sensorOpen || settingsOpen;

  // Auto units: imperial in the United States (and the two other non-metric countries), metric elsewhere.
  const units: Units =
    unitsPref === 'auto'
      ? ['US', 'LR', 'MM'].includes((place?.countryCode ?? '').toUpperCase())
        ? 'imperial'
        : 'metric'
      : unitsPref;

  /* ---------------- Toast auto-dismiss ---------------- */
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* ---------------- Automatic location on first launch ---------------- */
  useEffect(() => {
    if (autoLocateStartedRef.current) return;
    autoLocateStartedRef.current = true;
    if (place) return;

    let cancelled = false;
    (async () => {
      let resolved: Place;
      try {
        const coords = await getDevicePosition();
        resolved = await placeFromCoords(coords.latitude, coords.longitude, 'gps');
      } catch {
        const networkPlace = await locateByNetwork();
        resolved = networkPlace ?? DEFAULT_PLACE;
      }
      if (cancelled || manualPlaceRef.current) return;
      setPlace(resolved);
    })();

    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- Refresh a saved GPS place in the background ---------------- */
  useEffect(() => {
    const initial = place;
    if (!initial || (initial.source !== 'gps' && initial.source !== 'ip' && initial.source !== 'default')) return;
    // A place found from the IP address (or the default) is only a stand-in:
    // switch to the real position as soon as location permission has been given,
    // without asking for it again.
    const approximate = initial.source !== 'gps';
    let cancelled = false;
    (async () => {
      try {
        const coords = await getDevicePosition(!approximate);
        if (cancelled || manualPlaceRef.current) return;
        const moved =
          approximate ||
          Math.abs(coords.latitude - initial.latitude) > 0.005 ||
          Math.abs(coords.longitude - initial.longitude) > 0.005;
        if (!moved) return;
        const resolved = await placeFromCoords(coords.latitude, coords.longitude, 'gps');
        if (cancelled || manualPlaceRef.current) return;
        setData(null);
        setPhase('loading');
        setPlace(resolved);
      } catch {
        // Keep the saved place; the Locate button can retry on demand.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- Persist preferences ---------------- */
  useEffect(() => {
    if (place) savePlace(place);
  }, [place]);

  useEffect(() => {
    syncWidget(place, units);
  }, [place, units]);

  useEffect(() => {
    saveModel(modelId);
  }, [modelId]);

  useEffect(() => {
    saveUnits(unitsPref);
  }, [unitsPref]);

  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  // Apply Light, Auto (device setting) or Dark to the whole page.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const resolved = theme === 'auto' ? (media.matches ? 'light' : 'dark') : theme;
      document.documentElement.dataset.theme = resolved;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', resolved === 'light' ? '#eef3fa' : '#070d18');
    };
    apply();
    if (theme !== 'auto') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    saveTimeFormat(timeFormat);
  }, [timeFormat]);

  /* ---------------- Fetch forecast ---------------- */
  /* Most Accurate Model: re-score every model now and every 15 minutes. */
  useEffect(() => {
    if (modelId !== 'current_accurate' || !place) return;
    let controller = new AbortController();
    const run = () => {
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      pickMostAccurateModel(place.latitude, place.longitude, signal).then((best) => {
        if (signal.aborted || !best) return;
        saveAutoModel(best);
        setAutoPick(best);
      });
    };
    run();
    const timer = window.setInterval(run, AUTO_MODEL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [modelId, place?.latitude, place?.longitude]);

  useEffect(() => {
    if (!place) return;
    const controller = new AbortController();
    const hasDataForPlace = dataRef.current?.place.id === place.id;
    setPhase(hasDataForPlace ? 'refreshing' : 'loading');
    setError('');

    fetchForecast(place, effectiveModelId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        dataRef.current = result;
        setData(result);
        saveCachedForecast(result);
        setPhase('ready');
        setPullRefreshing(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setPullRefreshing(false);
        if (effectiveModelId !== 'best_match' && err instanceof ApiError && err.status === 400) {
          setToast({
            message: `${getModel(effectiveModelId).name} is not available for this place. Switched to Best match.`,
            tone: 'info',
          });
          if (modelId === 'current_accurate') setAutoPick('best_match');
          else setModelId('best_match');
          return;
        }
        const message = err instanceof Error ? err.message : 'The forecast could not be loaded.';
        const current = dataRef.current;
        if (current && current.place.id === place.id) {
          // Never replace a good forecast with an error screen: keep the last data.
          setPhase('ready');
          // A busy or rate-limited service is not worth a warning: just keep showing the last data.
          if (!(err instanceof ApiError && err.status === 429)) {
            setToast({ message: `Could not refresh. Showing the last update. ${message}`, tone: 'error' });
          }
        } else {
          setError(message);
          setPhase('error');
        }
      });

    return () => controller.abort();
  }, [place, effectiveModelId, reloadKey]);

  /* ---------------- Air quality, aurora, last year, accuracy ---------------- */
  const dataPlaceId = data?.place.id ?? '';
  const dataFetchedDate = data?.localDate ?? '';
  const dataUtcOffset = data?.utcOffsetSeconds ?? 0;
  // The place's own calendar date, kept live: data.localDate is fixed when the forecast was
  // fetched, so without this the record and last-year values never moved on at local midnight.
  const [liveDate, setLiveDate] = useState('');
  useEffect(() => {
    if (!dataFetchedDate) {
      setLiveDate('');
      return;
    }
    const tick = () => {
      const date = new Date(Date.now() + dataUtcOffset * 1000).toISOString().slice(0, 10);
      setLiveDate((prev) => (prev === date ? prev : date));
    };
    tick();
    const timer = window.setInterval(tick, 20000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [dataPlaceId, dataFetchedDate, dataUtcOffset]);
  const dataLocalDate = liveDate || dataFetchedDate;
  // Bumped to try the record and last-year lookups again after a failure (busy service, no signal).
  const [extrasRetry, setExtrasRetry] = useState(0);
  useEffect(() => {
    const latest = dataRef.current;
    if (!latest || !place || latest.place.id !== place.id) return;
    const placeId = place.id;
    const controller = new AbortController();
    const samePlace = extrasPlaceRef.current === placeId;
    const sameModel = extrasModelRef.current === effectiveModelId;
    extrasPlaceRef.current = placeId;
    extrasModelRef.current = effectiveModelId;
    if (!samePlace) {
      setExtras(EMPTY_EXTRAS);
    } else if (!sameModel) {
      // Accuracy depends on the selected model; clear it while the new value loads.
      setExtras((prev) => ({ ...prev, accuracy: null }));
    }
    const localDate = dataLocalDate || latest.localDate;
    const date = lastYearDate(localDate);

    // Record high and low load separately: the full archive series is large
    // and must not hold back the other extras.
    let retryTimer: number | undefined;
    const scheduleRetry = () => {
      if (retryTimer === undefined) retryTimer = window.setTimeout(() => setExtrasRetry((n) => n + 1), 5 * 60 * 1000);
    };
    void fetchRecordTemps(place.latitude, place.longitude, localDate, controller.signal).then((records) => {
      if (controller.signal.aborted) return;
      if (!records) {
        scheduleRetry();
        return;
      }
      setExtras((prev) => ({ ...prev, records }));
    });

    void (async () => {
      const [air, aurora, lastYear, accuracy, alerts, ceiling] = await Promise.all([
        fetchAirQuality(place.latitude, place.longitude, controller.signal),
        fetchAurora(place.latitude, controller.signal),
        fetchLastYearForecast(place.latitude, place.longitude, date, controller.signal),
        fetchForecastAccuracy(place.latitude, place.longitude, effectiveModelId, controller.signal),
        fetchWeatherAlerts(place.latitude, place.longitude, place.countryCode, controller.signal),
        fetchCloudCeiling(place.latitude, place.longitude, place.countryCode, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      if (!lastYear) scheduleRetry();
      setExtras((prev) => ({
        air: air ?? prev.air,
        aurora: aurora ?? prev.aurora,
        lastYear: lastYear ?? prev.lastYear,
        records: prev.records,
        accuracy: accuracy ?? prev.accuracy,
        alerts: alerts ?? prev.alerts,
        ceiling: ceiling ?? prev.ceiling,
      }));
    })();

    return () => {
      controller.abort();
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [place, dataPlaceId, dataLocalDate, reloadKey, effectiveModelId, extrasRetry]);

  /* ---------------- Pull to refresh ---------------- */
  const triggerRefresh = useCallback(() => {
    setPullRefreshing(true);
    setReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    if (!pullRefreshing) return;
    const timer = window.setTimeout(() => setPullRefreshing(false), 12000);
    return () => window.clearTimeout(timer);
  }, [pullRefreshing]);

  useEffect(() => {
    const maxPull = 88;
    let startY: number | null = null;

    const onStart = (event: TouchEvent) => {
      // Never pull-to-refresh from inside any popup (Moon, 14-day schedule, golden hour, history...):
      // those scroll on their own and the page behind them is locked.
      const inPopup = Boolean((event.target as Element | null)?.closest?.('.overlay, [role="dialog"]'));
      if (overlayOpenRef.current || inPopup || document.body.style.overflow === 'hidden' || event.touches.length !== 1) {
        startY = null;
        return;
      }
      startY = window.scrollY <= 0 ? event.touches[0].clientY : null;
    };
    const onMove = (event: TouchEvent) => {
      if (startY === null) return;
      const dy = event.touches[0].clientY - startY;
      if (dy <= 0) {
        if (pullDistanceRef.current !== 0) setPullDistance(0);
        if (window.scrollY > 0) startY = null;
        return;
      }
      if (window.scrollY > 0) {
        startY = null;
        setPullDistance(0);
        return;
      }
      if (event.cancelable) event.preventDefault();
      setPullDistance(Math.min(maxPull, dy * 0.55));
    };
    const onEnd = () => {
      if (startY === null) return;
      startY = null;
      const distance = pullDistanceRef.current;
      setPullDistance(0);
      if (distance >= PULL_THRESHOLD) triggerRefresh();
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, [triggerRefresh]);

  /* ---------------- Saved sensor for the active place ---------------- */
  const activePlaceId = place?.id ?? '';
  useEffect(() => {
    setSensor(activePlaceId ? loadSensor(activePlaceId) : null);
    setSensorOpen(false);
  }, [activePlaceId]);

  const displayData = useMemo(
    () => (data && sensor ? applySensor(data, sensor) : data),
    [data, sensor],
  );

  const modelTempC = useMemo(() => {
    if (!data) return null;
    const index = Math.min(Math.max(data.currentHourIndex, 0), data.hourly.time.length - 1);
    const value = data.hourly.temperature_2m[index];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }, [data]);

  /* ---------------- Handlers ---------------- */
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const openModel = useCallback(() => setModelOpen(true), []);
  const closeModel = useCallback(() => setModelOpen(false), []);
  const closeSensor = useCallback(() => setSensorOpen(false), []);

  const handleSensorSelect = useCallback(
    (next: WeatherSensor) => {
      if (place) saveSensor(place.id, next);
      setSensor(next);
      setSensorOpen(false);
    },
    [place],
  );

  const handleSensorModel = useCallback(() => {
    if (place) clearSensor(place.id);
    setSensor(null);
    setSensorOpen(false);
  }, [place]);

  const selectPlace = useCallback((next: Place) => {
    manualPlaceRef.current = true;
    setData(null);
    setPhase('loading');
    setPlace(next);
    setTab('now');
    setSearchOpen(false);
    setModelOpen(false);
  }, []);

  const useMyLocation = useCallback(async (stayOnTab = false): Promise<void> => {
    setLocating(true);
    try {
      const coords = await getDevicePosition(true, true);
      const resolved = await placeFromCoords(coords.latitude, coords.longitude, 'gps');
      manualPlaceRef.current = true;
      setData(null);
      setPhase('loading');
      setPlace(resolved);
      setSearchOpen(false);
      if (!stayOnTab) setTab('now');
    } catch (err) {
      const reason = err instanceof Error && err.message ? err.message : 'Your location could not be read.';
      setToast({ message: `${reason} You can also search for a place.`, tone: 'error' });
      throw err;
    } finally {
      setLocating(false);
    }
  }, []);

  const handleLocateClick = useCallback(() => {
    if (locating) return;
    void useMyLocation().catch(() => undefined);
  }, [locating, useMyLocation]);

  const handleLocateHere = useCallback(() => {
    if (locating) return;
    void useMyLocation(true).catch(() => undefined);
  }, [locating, useMyLocation]);

  const handleModelSelect = useCallback((next: ModelId) => {
    setModelOpen(false);
    setModelId(next);
  }, []);

  const toggleTimeFormat = useCallback(() => {
    setTimeFormat((current) => (current === '24' ? '12' : '24'));
  }, []);

  const retry = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  const pickedModel = getModel(effectiveModelId);
  const model =
    modelId === 'current_accurate' ? { ...pickedModel, name: `Most accurate · ${pickedModel.name}` } : pickedModel;
  const hasContent = (phase === 'ready' || phase === 'refreshing') && data !== null && place !== null;
  const showLocationBar = place !== null && phase !== 'locating';
  const showPullIndicator = pullDistance > 0 || pullRefreshing;
  const pullLabel = pullRefreshing
    ? 'Refreshing…'
    : pullDistance >= PULL_THRESHOLD
      ? 'Release to refresh'
      : 'Pull to refresh';
  const elevation =
    data && place && data.place.id === place.id ? elevationText(data.elevation, units) : null;

  return (
    <div className="app-shell">
      <div
        className={`pull-indicator ${showPullIndicator ? 'is-visible' : ''}`}
        style={{ transform: `translate(-50%, ${pullRefreshing ? 10 : Math.min(pullDistance, 64)}px)` }}
        role="status"
        aria-live="polite"
      >
        {pullRefreshing ? (
          <span className="spinner small" />
        ) : (
          <RefreshCw size={15} style={{ transform: `rotate(${Math.round(pullDistance * 4)}deg)` }} />
        )}
        <span>{pullLabel}</span>
      </div>

      <header className="topbar">
        <button
          type="button"
          className="brand"
          onClick={() => setSettingsOpen(true)}
          aria-haspopup="dialog"
          aria-label="Cirrus weather. Open settings"
        >
          <span className="brand-mark">
            <BrandGlyph />
          </span>
          <span className="brand-name">
            Cirrus<span>.</span>
          </span>
        </button>
        <div className="top-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            aria-haspopup="dialog"
            aria-label="Open settings"
          >
            <Settings size={19} />
          </button>
          <div className="unit-toggle" role="group" aria-label="Temperature units">
            <button
              type="button"
              className={units === 'metric' ? 'is-active' : ''}
              aria-pressed={units === 'metric'}
              onClick={() => setUnitsPref('metric')}
            >
              °C
            </button>
            <button
              type="button"
              className={units === 'imperial' ? 'is-active' : ''}
              aria-pressed={units === 'imperial'}
              onClick={() => setUnitsPref('imperial')}
            >
              °F
            </button>
          </div>
        </div>
      </header>

      <button type="button" className="search-bar" onClick={openSearch} aria-label="Search for another location">
        <Search size={17} />
        <span className="search-bar-text">Search city or place</span>
        <span className="search-bar-hint">Worldwide</span>
      </button>

      {showLocationBar && place && tab === 'now' && (
        <div className="location-bar">
          <div className="location-copy">
            <span className="eyebrow location-eyebrow">
              <MapPin size={11} />
              {sourceLabel(place)}
            </span>
            <h2>
              <button
                type="button"
                className="location-name-btn"
                onClick={() => setSensorOpen(true)}
                aria-haspopup="dialog"
                aria-label={
                  sensor
                    ? `Choose a weather sensor for ${place.name}. Current sensor ${sensor.id}`
                    : `Choose a weather sensor for ${place.name}`
                }
              >
                {(() => {
                  const sub = place.admin1 && place.admin1 !== place.name ? place.admin1 : place.country;
                  return (
                    <>
                      {/* The comma sits in the same text as the city so it never wraps onto the next line. */}
                      <span className="location-city">{sub ? `${place.name},` : place.name}</span>
                      {sub && <span className="location-sub">{sub}</span>}
                    </>
                  );
                })()}
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </h2>
            <span className="location-geo">
              {formatCoords(place.latitude, place.longitude)}
              {elevation ? ` · Elevation ${elevation}` : ''}
              {sensor ? ` · Sensor ${sensor.id}` : ''}
            </span>
            {displayData && (
              <span className="location-geo location-updated">
                Updated{' '}
                {formatClockTime(
                  new Date(displayData.fetchedAt + displayData.utcOffsetSeconds * 1000).toISOString().slice(11, 16),
                  timeFormat,
                )}{' '}
                · {displayData.timezoneAbbr}
              </span>
            )}
          </div>
          <button type="button" className="locate-btn" onClick={handleLocateClick} disabled={locating}>
            {locating ? <span className="spinner small" /> : <LocateFixed size={15} />}
            <span>{locating ? 'Locating' : 'Locate'}</span>
          </button>
        </div>
      )}

      <main className="app-main">
        {phase === 'locating' && <LocatingState />}

        {phase === 'loading' && (
          <>
            {tab === 'now' && place && (
              <div className="location-bar location-bar-skeleton" aria-hidden="true">
                <div>
                  <div className="skeleton skeleton-line short" />
                  <div className="skeleton skeleton-line" />
                </div>
              </div>
            )}
            <LoadingSkeleton place={place} />
          </>
        )}

        {phase === 'error' && (
          <div className="state-view error-view" role="alert">
            <div className="error-orb">
              <CloudOff size={28} />
            </div>
            <h2>Couldn’t load the forecast</h2>
            <p>{error || 'The weather service did not answer. Check your connection and try again.'}</p>
            <div className="error-actions">
              <button type="button" className="primary-btn" onClick={retry}>
                <RefreshCw size={16} /> Try again
              </button>
              <button type="button" className="ghost-btn" onClick={openSearch}>
                <Search size={16} /> Choose a place
              </button>
            </div>
          </div>
        )}

        {hasContent && data && place && displayData && (
          <>
            {tab === 'now' && (
              <NowView
                data={displayData}
                model={model}
                units={units}
                extras={extras}
                onOpenModel={openModel}
                refreshing={phase === 'refreshing'}
                timeFormat={timeFormat}
                onToggleTimeFormat={toggleTimeFormat}
                simple={nowSimple}
                onSearch={() => setSearchOpen(true)}
                onLocate={handleLocateHere}
                locating={locating}
              />
            )}
            {tab === 'forecast' && (
              <ForecastView
                data={displayData}
                model={model}
                units={units}
                accuracy={extras.accuracy}
                onOpenModel={openModel}
                timeFormat={timeFormat}
                longRange={forecastLongRange}
                onLocate={handleLocateHere}
                locating={locating}
              />
            )}
            {tab === 'radar' && (
              <RadarView data={displayData} model={model} units={units} refreshKey={reloadKey} timeFormat={timeFormat} onLocate={handleLocateHere} locating={locating} />
            )}
          </>
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main navigation">
        <div className="bottom-nav-inner">
          <button
            type="button"
            className={tab === 'now' ? 'is-active' : ''}
            aria-current={tab === 'now' ? 'page' : undefined}
            aria-label={
              tab === 'now'
                ? `Now. Press to show ${nowSimple ? 'detailed' : 'simple'} view`
                : 'Now'
            }
            onClick={() => {
              if (tab === 'now') setNowSimple((value) => !value);
              else {
                setTab('now');
                setForecastLongRange(false);
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <CloudSun size={21} />
            <span>Now</span>
          </button>
          <button
            type="button"
            className={tab === 'forecast' ? 'is-active' : ''}
            aria-current={tab === 'forecast' ? 'page' : undefined}
            aria-label={
              tab === 'forecast'
                ? `Forecast. Press to show ${forecastLongRange ? 'the 7 and 16-day outlook' : 'the Long-Range Outlook'}`
                : 'Forecast'
            }
            onClick={() => {
              if (tab === 'forecast') setForecastLongRange((value) => !value);
              else setTab('forecast');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <CalendarDays size={20} />
            <span>Forecast</span>
          </button>
          <button
            type="button"
            className={tab === 'radar' ? 'is-active' : ''}
            aria-current={tab === 'radar' ? 'page' : undefined}
            onClick={() => {
              setTab('radar');
              setForecastLongRange(false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <RadarIcon size={21} />
            <span>Radar</span>
          </button>
        </div>
      </nav>

      <SearchOverlay
        open={searchOpen}
        locating={locating}
        units={units}
        onClose={closeSearch}
        onSelect={selectPlace}
        onUseCurrentLocation={useMyLocation}
      />

      <ModelSheet
        open={modelOpen}
        modelId={modelId}
        autoPick={autoPick}
        placeName={place?.name ?? 'this place'}
        latitude={place?.latitude ?? DEFAULT_PLACE.latitude}
        longitude={place?.longitude ?? DEFAULT_PLACE.longitude}
        onClose={closeModel}
        onSelect={handleModelSelect}
      />

      <SensorSheet
        open={sensorOpen}
        placeName={place?.name ?? 'this city'}
        countryCode={place?.countryCode}
        latitude={place?.latitude ?? DEFAULT_PLACE.latitude}
        longitude={place?.longitude ?? DEFAULT_PLACE.longitude}
        selected={sensor}
        modelName={model.name}
        modelTempC={modelTempC}
        units={units}
        onClose={closeSensor}
        onSelect={handleSensorSelect}
        onSelectModel={handleSensorModel}
      />

      {toast && (
        <div className={`toast ${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss message">
            <X size={16} />
          </button>
        </div>
      )}

      {settingsOpen && (
        <SettingsView
          theme={theme}
          onThemeChange={setTheme}
          units={unitsPref}
          onUnitsChange={setUnitsPref}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
