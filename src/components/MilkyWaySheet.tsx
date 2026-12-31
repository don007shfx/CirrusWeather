import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, LocateFixed, MapPin, Minus, Search, TriangleAlert, X } from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import {
  SENSORS, bandTilt, bandWord, cameraSettings, clock, coreAltAz, directionWord,
  maxCoreAltitude, nightFor, rateNight, viewMoment, visibilityOfPlace, yearPlan,
  addDays, type Gear, type Night, type Sensor,
} from '../lib/milkyWay';
import { cloudForNight, dayMonthLabel, MONTH_NAMES, placeCtx, tonightDate } from '../lib/milkyWaySummary';
import { cachedGlow, findDarkPlaces, glowBand, loadGlow, type DarkPlace } from '../lib/lightPollution';
import { moonAltAz, formatDuration } from '../lib/sky';
import { MilkyWaySky } from './MilkyWaySky';
import { loadMilkyWayGear, saveMilkyWayGear } from '../lib/storage';
import { usePopup } from '../lib/usePopup';
import { formatClockTime, type TimeFormat } from '../lib/weather';
import findCore from '../assets/milkyway/find-the-core.webp';
import lowArch from '../assets/milkyway/low-arch.webp';
import diagonal from '../assets/milkyway/diagonal.webp';
import upright from '../assets/milkyway/upright.webp';

interface Props {
  open: boolean;
  data: ForecastData;
  timeFormat: TimeFormat;
  units: Units;
  onClose: () => void;
  /** Open the place search without leaving this page. */
  onSearch?: () => void;
  /** Go back to the phone's own location. */
  onLocate?: () => void;
  locating?: boolean;
}

/** The world's best place for the Milky Way core: dry, high, dark, and the core passes almost overhead. */
const BEST_SPOT = {
  name: 'Atacama Desert, Chile',
  lat: -24.63,
  lon: -70.4,
  tz: 'America/Santiago',
  fallbackOffset: -4 * 3600,
};

type Mode = 'tonight' | 'plan' | 'camera';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RATING_CLASS = ['excellent', 'good', 'fair', 'poor'];

const PHOTOS = [
  { id: 'find', src: findCore, title: 'Find the core', credit: 'Giuseppe Donatiello, CC0', alt: 'Labelled map of the Milky Way with the galactic core marked' },
  { id: 'arch', src: lowArch, title: 'Low arch', credit: 'BLM Oregon & Washington, public domain', alt: 'The Milky Way core low over the horizon at the right' },
  { id: 'diag', src: diagonal, title: 'Diagonal', credit: 'Astroclubkosova, CC0', alt: 'The Milky Way band leaning diagonally over mountains' },
  { id: 'up', src: upright, title: 'Upright', credit: 'BLM California, public domain', alt: 'The Milky Way standing upright above the horizon' },
];

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Tonight';
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()].slice(0, 3)}`;
}

export function MilkyWaySheet({ open, data, timeFormat, units, onClose, onSearch, onLocate, locating }: Props) {
  usePopup(open, onClose, '.mw-stage, .mw-slider, .mw-photos, .mw-gear, .mw-chart, .mw-dates-scroll');
  const baseCtx = useMemo(() => placeCtx(data), [data]);
  const [spot, setSpot] = useState(false);
  const ctx = useMemo(() => (spot ? { lat: BEST_SPOT.lat, lon: BEST_SPOT.lon, tz: BEST_SPOT.tz, fallbackOffset: BEST_SPOT.fallbackOffset } : baseCtx), [spot, baseCtx]);
  const placeName = spot ? BEST_SPOT.name : data.place.name;
  const [mode, setMode] = useState<Mode>('tonight');
  const [gear, setGear] = useState<Gear>(() => loadMilkyWayGear());
  const today = useMemo(() => (open ? tonightDate(data) : ''), [open, data]);
  const [date, setDate] = useState(today);
  const [glow, setGlow] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error'; score: number | null }>({ status: 'idle', score: null });
  const [places, setPlaces] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error' | 'timeout'; list: DarkPlace[] }>({ status: 'idle', list: [] });
  const [retry, setRetry] = useState(0);
  const [placeRetry, setPlaceRetry] = useState(0);
  const [t, setT] = useState<number | null>(null);
  const [planSel, setPlanSel] = useState<string | null>(null);
  const photoRef = useRef<HTMLDivElement>(null);

  const placeKey = `${ctx.lat.toFixed(3)},${ctx.lon.toFixed(3)}`;
  const basePlaceKey = `${baseCtx.lat.toFixed(3)},${baseCtx.lon.toFixed(3)}`;
  const vis = useMemo(() => (open ? visibilityOfPlace(ctx, data.localDate) : 'never'), [open, ctx, data.localDate]);
  const twilight = vis === 'twilight';

  // Reset when the sheet opens or the place changes.
  useEffect(() => {
    if (open) {
      setDate(today);
      setMode('tonight');
      setPlanSel(null);
      setSpot(false);
    }
  }, [open, today, basePlaceKey]);

  const night: Night = useMemo(() => (open && date ? nightFor(date, ctx, twilight) : nightFor(data.localDate, ctx, false)), [open, date, ctx, twilight, data.localDate]);

  // Sky darkness for this place: starts when the sheet opens and ignores late answers for an old place.
  useEffect(() => {
    if (!open || vis === 'never') return undefined;
    let live = true;
    const cached = cachedGlow(ctx.lat, ctx.lon);
    if (cached !== null) {
      setGlow({ status: 'ok', score: cached });
      return undefined;
    }
    setGlow({ status: 'loading', score: null });
    loadGlow(ctx.lat, ctx.lon)
      .then((score) => live && setGlow({ status: 'ok', score }))
      .catch(() => live && setGlow({ status: 'error', score: null }));
    return () => {
      live = false;
    };
  }, [open, placeKey, vis, retry, ctx.lat, ctx.lon]);

  const band = glow.score !== null ? glowBand(glow.score) : null;
  const cloud = useMemo(() => (spot ? null : cloudForNight(data, night)), [data, night, spot]);
  const rating = useMemo(() => rateNight(night, cloud, band), [night, cloud, band]);

  // Slider starts at the best time.
  const noon = night.start !== null ? night.start - 5400 : Date.parse(`${night.date}T12:00:00Z`) / 1000 - ctx.fallbackOffset + 9 * 3600;
  const sliderStart = noon;
  const sliderEnd = night.end !== null ? night.end + 5400 : noon + 7 * 3600;
  useEffect(() => {
    setT(night.best ?? Math.round((sliderStart + sliderEnd) / 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [night.date, night.best, placeKey]);
  const now = t ?? night.best ?? sliderStart;

  const nights = useMemo(() => {
    if (!open || !today || spot) return [];
    const last = data.hourly.time[data.hourly.time.length - 1]?.slice(0, 10) ?? today;
    const out: Array<{ n: Night; cloud: number | null; r: ReturnType<typeof rateNight> }> = [];
    for (let i = 0; i < 16; i += 1) {
      const d = addDays(today, i);
      if (d >= last) break;
      const n = nightFor(d, ctx, twilight);
      const c = cloudForNight(data, n);
      out.push({ n, cloud: c, r: rateNight(n, c, band) });
    }
    return out;
  }, [open, today, data, ctx, twilight, band, spot]);

  const plan = useMemo(() => (open && mode === 'plan' && vis !== 'never' ? yearPlan(ctx, data.localDate, vis) : null), [open, mode, ctx, data.localDate, vis]);

  // Darker places, only on the Plan tab and once the sky darkness is known.
  useEffect(() => {
    if (!open || mode !== 'plan' || glow.score === null) return undefined;
    let live = true;
    setPlaces({ status: 'loading', list: [] });
    findDarkPlaces(ctx.lat, ctx.lon, glow.score, night.bestAz)
      .then((list) => live && setPlaces({ status: 'ok', list }))
      .catch((e: Error) => live && setPlaces({ status: e.message === 'timeout' ? 'timeout' : 'error', list: [] }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, placeKey, glow.score, placeRetry]);

  const fmt = (e: number | null) => (e === null ? '–' : formatClockTime(clock(e, ctx), timeFormat));
  const dist = (km: number) => (units === 'imperial' ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`);
  const tilt = night.best !== null ? bandTilt(night.best, ctx.lat, ctx.lon) : 0;

  const saveGear = (next: Gear) => {
    setGear(next);
    saveMilkyWayGear(next);
  };

  // ---- sky view: always faces where the core is highest tonight ----
  const stage = useMemo(() => {
    const pos = coreAltAz(now, ctx.lat, ctx.lon);
    const ref = night.best !== null ? coreAltAz(night.best, ctx.lat, ctx.lon) : pos;
    return { pos, facing: ref.azimuth, refAlt: ref.altitude };
  }, [now, ctx, night.best]);
  const coreUp = stage.pos.altitude > 0;
  const tonightMoon = useMemo(() => {
    const m = moonAltAz(now, ctx.lat, ctx.lon);
    return { altitude: m.altitude, azimuth: m.azimuth, lit: night.moonLit };
  }, [now, ctx, night.moonLit]);

  // ---- Plan: a day of the year, always facing the best direction ----
  const planIdx = useMemo(() => {
    if (!plan) return 0;
    if (planSel) {
      const i = plan.nights.findIndex((n) => n.date === planSel);
      if (i >= 0) return i;
    }
    const bi = plan.bestNight ? plan.nights.findIndex((n) => n.date === plan.bestNight!.date) : 0;
    return Math.max(0, bi);
  }, [plan, planSel]);
  const planNight = plan ? plan.nights[planIdx] ?? null : null;
  const planView = useMemo(() => {
    if (!planNight) return null;
    const t = viewMoment(planNight, ctx);
    const pos = coreAltAz(t, ctx.lat, ctx.lon);
    const m = moonAltAz(t, ctx.lat, ctx.lon);
    return { t, pos, moon: { altitude: m.altitude, azimuth: m.azimuth, lit: planNight.moonLit }, rate: rateNight(planNight, null, band) };
  }, [planNight, ctx, band]);

  const viewRef = useRef<HTMLDivElement>(null);
  const toViewTop = () => document.querySelector('.mw-sheet')?.scrollTo({ top: 0, behavior: 'smooth' });
  const focusPlan = (date: string | null) => {
    setPlanSel(date);
    window.setTimeout(() => toViewTop(), 30);
  };
  const bestMonthNight = useMemo(() => {
    if (!plan || plan.bestMonth < 0) return null;
    let b: Night | null = null;
    plan.nights.forEach((n) => {
      if (n.start !== null && Number(n.date.slice(5, 7)) - 1 === plan.bestMonth && (!b || n.freeMin > b.freeMin)) b = n;
    });
    return b as Night | null;
  }, [plan]);
  // Every night from the first month with moon-free core hours to the last one.
  const seasonNights = useMemo(() => {
    if (!plan) return [];
    const mh = plan.monthHours;
    const nz = mh.map((m, i) => (m.hours > 0 ? i : -1)).filter((i) => i >= 0);
    if (!nz.length) return [];
    const from = mh[nz[0]].first;
    const next = mh[nz[nz.length - 1] + 1];
    const to = next ? next.first : '9999-99-99';
    return plan.nights.filter((n) => n.date >= from && n.date < to).map((n) => ({ n, r: rateNight(n, null, band) }));
  }, [plan, band]);

  const settings = cameraSettings(gear, band, night.moonMin > 0 && night.moonLit >= 40);
  const nearPhoto = Math.abs(tilt) >= 62 ? 'arch' : Math.abs(tilt) >= 25 ? 'diag' : 'up';

  if (!open) return null;

  const southern = ctx.lat < 0;
  const never = vis === 'never';
  const best = plan?.bestNight ?? null;
  const maxMonth = Math.max(1, ...(plan?.monthHours.map((m) => m.hours) ?? [1]));
  const nowMonth = Number(data.localDate.slice(5, 7)) - 1;
  const hereBand = band ?? (glow.status === 'loading' ? 'loading' : 'unknown');

  const shortDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTH_NAMES[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${d.slice(0, 4)}`;
  const Mark = ({ kind }: { kind: 'ok' | 'warn' | 'bad' | 'none' }) =>
    kind === 'ok' ? <Check size={14} aria-label="Good" /> : kind === 'warn' ? <TriangleAlert size={14} aria-label="Caution" /> : kind === 'bad' ? <X size={14} aria-label="Poor" /> : <Minus size={14} aria-label="Unknown" />;

  const spotButton = (
    <button
      type="button"
      className="mw-spot"
      onClick={() => { if (spot) { setSpot(false); setPlanSel(null); } else { setSpot(true); setPlanSel(null); } window.setTimeout(() => toViewTop(), 30); }}
      aria-label={spot ? `Back to ${data.place.name}` : `Best place in the world for the Milky Way: ${BEST_SPOT.name}, June to August. Show it`}
    >
      <span>
        <em>{spot ? 'Best place shown' : 'Best place in the world'}</em>
        <strong>{spot ? `Back to ${data.place.name}` : BEST_SPOT.name}</strong>
        {!spot && <small>June to August</small>}
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );

  const spotRow = (
    <div className="mw-spotrow">
      {spotButton}
      <div className="mw-locbox">
        <span><MapPin size={11} aria-hidden="true" /> Location</span>
        <button type="button" className="mw-loc-name" onClick={onSearch} aria-label={`Location ${data.place.name}. Search for another place`}>{data.place.name}</button>
        <div className="mw-loc-btns">
          <button type="button" onClick={onLocate} disabled={locating} aria-label="Use my current location">
            {locating ? <span className="spinner small" /> : <LocateFixed size={16} />}
          </button>
          <button type="button" onClick={onSearch} aria-label="Search for a city">
            <Search size={16} />
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(
    <div className="overlay model-overlay history-overlay moon-overlay mw-overlay" role="dialog" aria-modal="true" aria-label="Milky Way core planner">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet history-sheet moon-sheet mw-sheet">
        <div className="sheet-grabber" />
        <div className="history-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <div className="history-title">
            <span className="eyebrow">Milky Way</span>
            <h2>Galactic core</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Milky Way view">
            <X size={20} />
          </button>
        </div>

        <div className="hist-range moon-mode" role="tablist" aria-label="Milky Way view">
          {(['tonight', 'plan', 'camera'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'is-active' : ''} onClick={() => { if (m !== 'plan') setSpot(false); setMode(m); }}>
              {m === 'tonight' ? 'Tonight' : m === 'plan' ? 'Plan' : 'Camera'}
            </button>
          ))}
        </div>

        <div className="mw-scroll">
          {mode === 'tonight' && (
            <>
              {never ? (
                <p className="mw-note">
                  The galactic core, the bright centre of our galaxy, never climbs high enough to see from {placeName}. It peaks at about {Math.max(0, Math.round(maxCoreAltitude(ctx.lat)))}° above the horizon. It is a good one to shoot when you travel south: the Camera tab still shows how.
                </p>
              ) : (
                <>
                  <p className="mw-note">
                    The galactic core is the bright centre of our galaxy.{' '}
                    {night.start === null ? 'There is no dark window with the core up on this night.' : night.twilight ? 'Twilight sky, reduced contrast.' : `${dayLabel(night.date, today)} it is up in a dark sky from ${fmt(night.start)} to ${fmt(night.end)}.`}
                  </p>
                  <MilkyWaySky
                    epoch={now}
                    lat={ctx.lat}
                    lon={ctx.lon}
                    facing={stage.facing}
                    coreAlt={stage.pos.altitude}
                    coreAz={stage.pos.azimuth}
                    glow={band}
                    moon={tonightMoon}
                    gear={gear}
                    label={`Simulated sky facing ${directionWord(stage.facing)} with the Milky Way band and galactic core ${coreUp ? `${Math.round(stage.pos.altitude)} degrees above the horizon` : 'below the horizon'}`}
                  />
                  {!coreUp && <p className="mw-note mw-below-note">The core is below the horizon at this time.</p>}
                  <div className="mw-slider">
                    <input
                      type="range"
                      min={Math.round(sliderStart)}
                      max={Math.round(sliderEnd)}
                      step={300}
                      value={Math.round(now)}
                      onChange={(e) => setT(Number(e.target.value))}
                      aria-label="Time of night"
                    />
                    <div className="mw-slider-row">
                      <span>{fmt(sliderStart)}</span>
                      <button type="button" onClick={() => setT(night.best)} disabled={night.best === null}>Best time {fmt(night.best)}</button>
                      <span>{fmt(sliderEnd)}</span>
                    </div>
                    <p className="mw-time"><strong>{fmt(now)}</strong> · core {coreUp ? `${Math.round(stage.pos.altitude)}° up` : 'below the horizon'}</p>
                  </div>
                  <div className="hist-stats moon-stats mw-stats4">
                    <div className="hist-stat"><span>Direction</span><strong>{directionWord(stage.pos.azimuth)} · {Math.round(stage.pos.azimuth)}°</strong></div>
                    <div className="hist-stat"><span>Height</span><strong>{coreUp ? `${Math.round(stage.pos.altitude)}° up` : 'Below horizon'}</strong></div>
                    <div className="hist-stat"><span>Band</span><strong>{night.best !== null ? bandWord(bandTilt(now, ctx.lat, ctx.lon)) : '–'}</strong></div>
                    <div className="hist-stat mw-loc">
                      <span>Location</span>
                      <button type="button" className="mw-loc-name" onClick={onSearch} aria-label={`Location ${data.place.name}. Search for another place`}>{data.place.name}</button>
                      <div className="mw-loc-btns">
                        <button type="button" onClick={onLocate} disabled={locating} aria-label="Use my current location">
                          {locating ? <span className="spinner small" /> : <LocateFixed size={16} />}
                        </button>
                        <button type="button" onClick={onSearch} aria-label="Search for a city">
                          <Search size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="mw-note">
                    Face {directionWord(stage.facing)}. One fist at arm's length is about 10°, so the core is about {Math.max(0, Math.round(stage.pos.altitude / 10))} fist{Math.round(stage.pos.altitude / 10) === 1 ? '' : 's'} up. Bearings are true north, not magnetic.{southern ? ' From the southern hemisphere the core is much higher and the view is turned over.' : ''}
                  </p>

                  <div className="mw-verdict">
                    <span className={`mw-chip mw-chip-${RATING_CLASS[rating.level]}`}>{rating.rating}</span>
                    <span className="mw-verdict-main">{rating.level === 0 ? 'Dark, clear and moon-free' : rating.main}</span>
                  </div>
                  <ul className="mw-check">
                    <li><Mark kind={night.start === null ? 'bad' : night.windowMin < 45 ? 'warn' : 'ok'} /><span>Darkness window</span><strong>{night.start === null ? 'None' : `${fmt(night.start)} to ${fmt(night.end)} · ${formatDuration(night.windowMin)}`}</strong></li>
                    <li><Mark kind={night.start === null ? 'none' : night.bestAlt < 15 ? 'warn' : 'ok'} /><span>Core height</span><strong>{night.start === null ? '–' : `up to ${Math.round(night.bestAlt)}° at ${fmt(night.best)}`}</strong></li>
                    <li><Mark kind={night.start === null ? 'none' : night.freeMin <= 0 ? 'bad' : night.freeMin < night.windowMin * 0.6 ? 'warn' : 'ok'} /><span>Moon</span><strong>{night.start === null ? '–' : `${night.moonLit}% lit · ${night.freeMin <= 0 ? 'up for the whole window' : night.moonMin === 0 ? 'out of the way' : `moon-free for ${formatDuration(night.freeMin)}`}`}</strong></li>
                    <li><Mark kind={cloud === null ? 'none' : cloud > 50 ? 'bad' : cloud > 20 ? 'warn' : 'ok'} /><span>Cloud in the window</span><strong>{cloud === null ? 'Forecast does not reach this night' : `${Math.round(cloud)}% average`}</strong></li>
                    <li><Mark kind={band === null ? 'none' : band === 'City sky' ? 'bad' : band === 'Bright' ? 'warn' : 'ok'} /><span>Estimated sky darkness here</span><strong>{band ?? (glow.status === 'loading' ? 'Loading…' : 'Unavailable')}{glow.status === 'error' && <button type="button" className="mw-link" onClick={() => setRetry((n) => n + 1)}> Try again</button>}</strong></li>
                  </ul>

                  {nights.length > 0 && <h3 className="mw-h">Next nights</h3>}
                  <ul className="mw-nights">
                    {nights.map(({ n, cloud: c, r }) => (
                      <li key={n.date}>
                        <button type="button" className={n.date === night.date ? 'is-active' : ''} onClick={() => setDate(n.date)} aria-label={`${dayLabel(n.date, today)}, ${r.rating}`}>
                          <span className="mw-n-day">{dayLabel(n.date, today)}</span>
                          <span className="mw-n-win">{n.start === null ? 'No window' : `${fmt(n.start)} to ${fmt(n.end)}`}</span>
                          <span className="mw-n-moon">{n.moonLit}%</span>
                          <span className="mw-n-cloud">{c === null ? '–' : `${Math.round(c)}%`}</span>
                          <span className={`mw-chip mw-chip-${RATING_CLASS[r.level]}`}>{r.rating}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="mw-legend">Columns: night, window, moon lit, cloud, rating.</p>
                </>
              )}
            </>
          )}

          {mode === 'plan' && (
            <>
              {never || !plan ? (
                <>
                  <p className="mw-note">Not visible from {placeName}: the core stays too low at this latitude. Plan a trip somewhere further {southern ? 'north' : 'south'}, then use the Camera tab for settings.</p>
                  {spotRow}
                </>
              ) : (
                <>
                  {planNight && planView && (
                    <>
                      <div className="mw-view" ref={viewRef}>
                        <MilkyWaySky
                          epoch={planView.t}
                          lat={ctx.lat}
                          lon={ctx.lon}
                          facing={planView.pos.azimuth}
                          coreAlt={planView.pos.altitude}
                          coreAz={planView.pos.azimuth}
                          glow={band}
                          moon={planView.moon}
                          label={`Simulated view facing ${directionWord(planView.pos.azimuth)} on ${dayMonthLabel(planNight.date)}, ${planView.pos.altitude > 0 ? `core ${Math.round(planView.pos.altitude)} degrees up` : 'core below the horizon'}`}
                        />
                        <button
                          type="button"
                          className={spot ? 'mw-pin is-spot' : 'mw-pin'}
                          onClick={spot ? () => { setSpot(false); setPlanSel(null); } : onSearch}
                          aria-label={spot ? `Showing ${BEST_SPOT.name}. Go back to ${data.place.name}` : `Location ${data.place.name}. Search for another place`}
                        >
                          <MapPin size={12} aria-hidden="true" /> {placeName}{spot && <X size={11} aria-hidden="true" />}
                        </button>
                      </div>
                      <p className="mw-caption">
                        <span className={`mw-chip mw-chip-${RATING_CLASS[planView.rate.level]}`}>{planView.rate.rating}</span>
                        <span>Face <strong>{directionWord(planView.pos.azimuth)} · {Math.round(planView.pos.azimuth)}°</strong>{planNight.start === null ? ' · no dark window with the core up' : ` · core ${Math.round(planNight.bestAlt)}° up at ${fmt(planNight.best)}`}</span>
                      </p>
                      <div className="mw-slider">
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, plan.nights.length - 1)}
                          step={1}
                          value={planIdx}
                          onChange={(e) => setPlanSel(plan.nights[Number(e.target.value)]?.date ?? null)}
                          aria-label="Day of the year"
                          aria-valuetext={dayMonthLabel(planNight.date)}
                        />
                        <div className="mw-slider-row">
                          <button type="button" onClick={() => setPlanSel(plan.nights[0].date)} aria-label={`Today, ${shortDate(plan.nights[0].date)}`}>Today</button>
                          <button type="button" onClick={() => setPlanSel(best?.date ?? null)} disabled={!best}>Best night</button>
                          <button type="button" onClick={() => setPlanSel(plan.nights[plan.nights.length - 1].date)} aria-label={`One year from today, ${shortDate(plan.nights[plan.nights.length - 1].date)}`}>{shortDate(plan.nights[plan.nights.length - 1].date)}</button>
                        </div>
                        <p className="mw-time"><strong>{dayMonthLabel(planNight.date)} {planNight.date.slice(0, 4)}</strong> · {planNight.start === null ? 'core not up in the dark' : `${fmt(planNight.start)} to ${fmt(planNight.end)} · moon ${planNight.moonLit}%`}</p>
                      </div>
                    </>
                  )}
                  <h3 className="mw-h">Best for {placeName}</h3>
                  <div className="mw-best">
                    <button type="button" disabled={!bestMonthNight} onClick={() => focusPlan(bestMonthNight?.date ?? null)} aria-label="Show the best view for the best month"><span>Best month</span><strong>{plan.bestMonth >= 0 ? MONTH_NAMES[plan.bestMonth] : '–'}</strong><small>Most moon-free core hours</small></button>
                    <button type="button" disabled={!best} onClick={() => focusPlan(best?.date ?? null)} aria-label="Show the best view for the best night"><span>Best night</span><strong>{best ? dayMonthLabel(best.date) : '–'}</strong><small>{best ? `${formatDuration(best.freeMin)} moon-free` : ''}</small></button>
                    <button type="button" disabled={!best} onClick={() => focusPlan(best?.date ?? null)} aria-label="Show the best view at the best time"><span>Best time</span><strong>{best ? fmt(best.best) : '–'}</strong><small>{best ? `Core ${Math.round(best.bestAlt)}° up, ${directionWord(best.bestAz)}` : ''}</small></button>
                  </div>
                  {spotRow}
                  <p className="mw-legend">A simulated view with the sky brightness estimated for {placeName}, always turned to the direction where the core is best placed that night. Cloud is not included.</p>
                  <h3 className="mw-h">Season</h3>
                  <div className="mw-chart" role="img" aria-label="Moon-free core hours for each of the next 12 months">
                    <svg viewBox="0 0 340 130">
                      {plan.monthHours.map((m, i) => {
                        const h = (m.hours / maxMonth) * 82;
                        const isBest = m.month === plan.bestMonth;
                        const x = 10 + i * 27;
                        return (
                          <g key={m.first}>
                            <rect x={x} y={92 - h} width="20" height={Math.max(1.5, h)} rx="4" fill={isBest ? 'var(--accent)' : '#6f7fb5'} opacity={isBest ? 1 : 0.7} />
                            <text x={x + 10} y={88 - h} textAnchor="middle" className="mw-bar-val">{Math.round(m.hours)}</text>
                            <text x={x + 10} y="108" textAnchor="middle" className="mw-bar-lab">{MONTH_NAMES[m.month].slice(0, 1)}</text>
                            {m.month === nowMonth && i === 0 && <rect x={x} y="113" width="20" height="3" rx="1.5" fill="var(--text)" />}
                          </g>
                        );
                      })}
                    </svg>
                    <p className="mw-legend">Hours with the core up, the sky dark and the moon out of the way, over the next 12 months. The bar underlined is this month.</p>
                  </div>
                  <h3 className="mw-h">Best dates</h3>
                  <div className="mw-dates-scroll" tabIndex={0} aria-label="Every night of the season, scrollable">
                    <ul className="mw-dates">
                      {seasonNights.map(({ n, r }) => (
                        <li key={n.date}>
                          <button type="button" className={n.date === planNight?.date ? 'is-active' : ''} onClick={() => focusPlan(n.date)} aria-label={`${dayMonthLabel(n.date)} ${n.date.slice(0, 4)}, ${r.rating}`}>
                            <span className="mw-d-day">{dayMonthLabel(n.date)}{n.date.slice(0, 4) !== plan.nights[0].date.slice(0, 4) ? ` ${n.date.slice(0, 4)}` : ''}</span>
                            <span className="mw-d-win">{n.start === null ? 'No window' : `${fmt(n.start)} to ${fmt(n.end)}`}</span>
                            <span className="mw-d-moon">{n.moonLit}%</span>
                            <span className={`mw-chip mw-chip-${RATING_CLASS[r.level]}`}>{r.rating}</span>
                          </button>
                        </li>
                      ))}
                      {seasonNights.length === 0 && <li><span>No good nights found.</span></li>}
                    </ul>
                  </div>
                  <p className="mw-legend">Every night from the first to the last month with the core up in the dark. Columns: date, window, moon lit, rating. Tap one to see its view. Moon and darkness only; check cloud closer to the date.</p>
                  <h3 className="mw-h">Darker places nearby</h3>
                  <p className="mw-legend">Estimated sky darkness here: {hereBand === 'loading' ? 'loading…' : hereBand === 'unknown' ? 'unavailable' : hereBand}.</p>
                  {glow.status === 'error' && <p className="mw-note">Could not load the night-light map. <button type="button" className="mw-link" onClick={() => setRetry((n) => n + 1)}>Try again</button></p>}
                  {places.status === 'loading' && <p className="mw-note">Looking for darker places…</p>}
                  {(places.status === 'error' || places.status === 'timeout') && (
                    <p className="mw-note">{places.status === 'timeout' ? 'The map service took too long.' : 'Could not load nearby places.'} <button type="button" className="mw-link" onClick={() => setPlaceRetry((n) => n + 1)}>Try again</button></p>
                  )}
                  {places.status === 'ok' && places.list.length === 0 && <p className="mw-note">No named, darker protected areas found within 200 km.</p>}
                  <ul className="mw-places">
                    {places.list.map((p) => (
                      <li key={`${p.name}${p.lat}`}>
                        <div>
                          <strong>{p.name}</strong>
                          <span>{dist(p.km)} {directionWord(p.bearing)} · {p.band}</span>
                          {p.towardGlow && <span className="mw-warn">Strong city glow toward the core from there</span>}
                        </div>
                        <a href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`} target="_blank" rel="noopener noreferrer">Directions</a>
                      </li>
                    ))}
                  </ul>
                  {places.list.length > 0 && <p className="mw-legend">Check opening hours, night access and safety before you go.</p>}
                </>
              )}
            </>
          )}

          {mode === 'camera' && (
            <>
              <h3 className="mw-h">Your gear</h3>
              <div className="mw-gear">
                <div className="mw-sensors" role="radiogroup" aria-label="Sensor size">
                  {SENSORS.map((s) => (
                    <button key={s.id} type="button" role="radio" aria-checked={gear.sensor === s.id} className={gear.sensor === s.id ? 'is-active' : ''} onClick={() => saveGear({ ...gear, sensor: s.id as Sensor, focal: s.id === 'phone' && gear.sensor !== 'phone' ? 24 : gear.focal })}>
                      {s.label}
                    </button>
                  ))}
                </div>
                <label>Focal length (mm{gear.sensor === 'phone' ? ', 35 mm equivalent' : ''})
                  <input type="number" inputMode="decimal" min={4} max={200} step={1} value={gear.focal} onChange={(e) => { const v = Number(e.target.value); if (v >= 4 && v <= 200) saveGear({ ...gear, focal: v }); }} />
                </label>
                <label>Widest aperture (f/)
                  <input type="number" inputMode="decimal" min={0.95} max={8} step={0.1} value={gear.aperture} onChange={(e) => { const v = Number(e.target.value); if (v >= 0.95 && v <= 8) saveGear({ ...gear, aperture: v }); }} />
                </label>
              </div>
              {gear.sensor === 'phone' ? (
                <p className="mw-note"><strong>Night or Astro mode, on a tripod, longest exposure available.</strong> Phones do not report their own settings, so this is a guide only.</p>
              ) : (
                <div className="mw-settings">
                  <div><span>ISO</span><strong>{settings.iso}</strong></div>
                  <div><span>Aperture</span><strong>f/{gear.aperture}</strong><small>If the corners look soft, close it by one stop.</small></div>
                  <div><span>Shutter</span><strong>{settings.shutter} s</strong><small>Longest that keeps stars as dots.</small></div>
                  <div><span>Focus</span><strong>Manual</strong><small>Bright star, maximum magnification.</small></div>
                  <div><span>White balance</span><strong>About 3900 K</strong></div>
                </div>
              )}
              <p className="mw-legend">Take a test shot and adjust ISO first.{band === 'Bright' || band === 'City sky' ? ' ISO is lowered for your bright sky.' : ''}</p>
              <ul className="mw-list">
                <li>Use a sturdy tripod.</li>
                <li>Shoot RAW.</li>
                <li>Focus manually on a bright star at maximum magnification.</li>
                <li>Use a 2 second timer or a remote.</li>
                <li>Turn image stabilisation off.</li>
                <li>Check the histogram, not just the screen.</li>
                <li>Take 10 to 20 frames if you plan to stack them.</li>
                <li>Use a red light so your eyes stay adapted.</li>
              </ul>
              <h3 className="mw-h">What to look for</h3>
              <div className="mw-photos" ref={photoRef}>
                {PHOTOS.map((p) => (
                  <figure key={p.id} className={p.id === nearPhoto ? 'is-near' : ''}>
                    <img src={p.src} alt={p.alt} loading="lazy" decoding="async" />
                    <figcaption>
                      <strong>{p.title}</strong>
                      {p.id === nearPhoto && <em> · closest to tonight's sky</em>}
                      <small>{p.credit}</small>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <p className="mw-legend">Photos show long exposures. Your eyes will see a fainter, greyer band.{southern ? ' From the southern hemisphere the core is much higher and the view is turned over.' : ''}</p>
            </>
          )}
        </div>
        <p className="sheet-foot">Night lights: NASA GIBS / Black Marble · Places: © OpenStreetMap contributors · Times for {placeName}</p>
      </div>
    </div>,
    document.body,
  );
}
