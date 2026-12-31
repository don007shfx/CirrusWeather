import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { ForecastData } from '../lib/api';
import { moonInfo } from '../lib/moon';
import { moonEvents, type MoonEvent } from '../lib/moonEvents';
import { localClockAt, moonAltAz, offsetSecondsForDate } from '../lib/sky';
import { formatClockTime, type TimeFormat } from '../lib/weather';
import { MoonPhase } from './Moon';
import { usePopup } from '../lib/usePopup';

interface MoonSheetProps {
  open: boolean;
  data: ForecastData;
  timeFormat: TimeFormat;
  onClose: () => void;
}

const MIN_OFFSET = -61; // about two months back
const MAX_OFFSET = 183; // about six months ahead
const HORIZON_ALT = 0.125;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

function dateLabel(date: string, offset: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  const base = `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  if (offset === 0) return `Today · ${base}`;
  if (offset === 1) return `Tomorrow · ${base}`;
  if (offset === -1) return `Yesterday · ${base}`;
  return `${base}${d.getUTCFullYear() !== new Date().getFullYear() ? `, ${d.getUTCFullYear()}` : ''}`;
}

interface TrackPoint {
  t: number;
  alt: number;
  az: number;
}

interface DayTrack {
  dayStart: number;
  offsetSec: number;
  points: TrackPoint[];
  rise: number | null;
  set: number | null;
  peak: TrackPoint | null;
}

/** Moon position every 10 minutes across one local day, with rise, set and peak. */
function computeDay(date: string, tz: string, fallbackOffset: number, lat: number, lon: number): DayTrack {
  const offsetSec = offsetSecondsForDate(date, tz, fallbackOffset);
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000 - offsetSec;
  const points: TrackPoint[] = [];
  let rise: number | null = null;
  let set: number | null = null;
  let peak: TrackPoint | null = null;
  let prev: TrackPoint | null = null;
  for (let i = 0; i <= 144; i += 1) {
    const t = dayStart + i * 600;
    const { altitude, azimuth } = moonAltAz(t, lat, lon);
    const p = { t, alt: altitude, az: azimuth };
    points.push(p);
    if (altitude > HORIZON_ALT && (!peak || altitude > peak.alt)) peak = p;
    if (prev) {
      const a = prev.alt - HORIZON_ALT;
      const b = p.alt - HORIZON_ALT;
      if (a < 0 && b >= 0 && rise === null) rise = prev.t + (-a / (b - a)) * 600;
      if (a >= 0 && b < 0 && set === null) set = prev.t + (a / (a - b)) * 600;
    }
    prev = p;
  }
  return { dayStart, offsetSec, points, rise, set, peak };
}

export function MoonSheet({ open, data, timeFormat, onClose }: MoonSheetProps) {
  const { latitude, longitude } = data.place;
  const tz = data.timezone;
  const todayDate = data.daily.time[data.todayIndex] ?? new Date().toISOString().slice(0, 10);

  const [mode, setMode] = useState<'daily' | 'hourly' | 'events'>('daily');
  const [evYear, setEvYear] = useState<'all' | 2026 | 2027 | 2028>('all');
  const nextEvRef = useRef<HTMLLIElement>(null);
  const evScrollRef = useRef<HTMLDivElement>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hour, setHour] = useState(12);
  const [slide, setSlide] = useState<'next' | 'prev' | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const stripSwiped = useRef(false);
  const goRef = useRef<(d: 1 | -1) => void>(() => undefined);

  const localHourNow = () => {
    const clock = localClockAt(Date.now() / 1000, tz, data.utcOffsetSeconds);
    return Number(clock.slice(0, 2));
  };

  useEffect(() => {
    if (open) {
      setMode('daily');
      setOffset(0);
      setHour(localHourNow());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const go = useCallback(
    (dir: 1 | -1) => {
      setSlide(dir === 1 ? 'next' : 'prev');
      if (mode === 'daily') {
        setOffset((o) => Math.min(MAX_OFFSET, Math.max(MIN_OFFSET, o + dir)));
      } else {
        setHour((h) => {
          const nh = h + dir;
          if (nh > 23) {
            setOffset((o) => Math.min(MAX_OFFSET, o + 1));
            return 0;
          }
          if (nh < 0) {
            setOffset((o) => Math.max(MIN_OFFSET, o - 1));
            return 23;
          }
          return nh;
        });
      }
    },
    [mode],
  );

  goRef.current = go;

  // Back arrow, X, Escape, phone back button and a left swipe outside the moon all close the sheet.
  usePopup(open, onClose, '.moon-stage, .moon-strip, .moon-hour');

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') goRef.current(-1);
      if (event.key === 'ArrowRight') goRef.current(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Swipe sideways on the moon or the sky to change the day or hour.
  useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el) return;
    let start: { x: number; y: number; id: number } | null = null;
    const onDown = (e: PointerEvent) => {
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    };
    const onUp = (e: PointerEvent) => {
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.3) go(dx < 0 ? 1 : -1);
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, [open, go, mode]);

  // Swipe the seven small moons to page through the days a week at a time.
  useEffect(() => {
    if (!open) return;
    const el = stripRef.current;
    if (!el) return;
    let start: { x: number; y: number; id: number } | null = null;
    const onDown = (e: PointerEvent) => {
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      stripSwiped.current = false;
    };
    const onUp = (e: PointerEvent) => {
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        stripSwiped.current = true;
        const dir = dx < 0 ? 1 : -1;
        setSlide(dir === 1 ? 'next' : 'prev');
        setOffset((o) => Math.min(MAX_OFFSET, Math.max(MIN_OFFSET, o + dir * 7)));
        window.setTimeout(() => {
          stripSwiped.current = false;
        }, 80);
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, [open, mode]);

  const events = useMemo(() => moonEvents(tz), [tz]);
  const nowMs = Date.now();
  const nextEventT = events.find((e) => e.t >= nowMs)?.t ?? null;
  const yearOf = (t: number) => Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric' }).format(new Date(t)));
  const shownEvents = events.filter((e) => evYear === 'all' || yearOf(e.t) === evYear);

  useEffect(() => {
    if (!open || mode !== 'events') return;
    const id = window.requestAnimationFrame(() => {
      const box = evScrollRef.current;
      const el = nextEvRef.current;
      if (!box || !el) return;
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 4;
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, mode, evYear, focusTick]);

  const evDate = (t: number) =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(t));
  const evClock = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t));
    return formatClockTime(parts, timeFormat);
  };
  const evVisibility = (e: MoonEvent): string | null => {
    if (e.kind === 'full' && e.eclipse && e.eclipseT) {
      const alt = moonAltAz(e.eclipseT / 1000, latitude, longitude).altitude;
      return alt > 0
        ? `Eclipse peak ${evClock(e.eclipseT)}: the moon is up at ${data.place.name}, so you can see it.`
        : `Eclipse peak ${evClock(e.eclipseT)}: the moon is below the horizon at ${data.place.name}, so you can't see it from there.`;
    }
    return null;
  };
  const dayDiff = (e: MoonEvent) => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(e.t));
    return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${todayDate}T12:00:00Z`)) / 86400000);
  };
  const showEventDay = (e: MoonEvent) => {
    const diff = dayDiff(e);
    if (diff < MIN_OFFSET || diff > MAX_OFFSET) return;
    setSlide(null);
    setOffset(diff);
    setMode('daily');
  };

  const date = addDays(todayDate, offset);
  const track = useMemo(
    () => computeDay(date, tz, data.utcOffsetSeconds, latitude, longitude),
    [date, tz, data.utcOffsetSeconds, latitude, longitude],
  );

  const southern = latitude < 0;

  // The instant shown by the big moon.
  const instant = useMemo(() => {
    if (mode === 'hourly') return track.dayStart + hour * 3600;
    if (offset === 0) return Date.now() / 1000;
    return track.peak ? track.peak.t : track.dayStart + 21 * 3600;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, hour, track, offset]);

  const info = moonInfo(new Date(instant * 1000));
  const raw = moonAltAz(instant, latitude, longitude);
  const pos = { alt: raw.altitude, az: raw.azimuth };
  const up = pos.alt > HORIZON_ALT;

  const fmtClock = (t: number | null) =>
    t === null ? '—' : formatClockTime(localClockAt(t, tz, track.offsetSec), timeFormat);

  // Jump targets: next full and new moon.
  const jump = (kind: 'full' | 'new') => {
    const target = kind === 'full' ? 0.5 : 0;
    for (let d = Math.max(offset + 1, MIN_OFFSET); d <= MAX_OFFSET; d += 1) {
      const t = Date.parse(`${addDays(todayDate, d)}T12:00:00Z`) / 1000;
      const ph = moonInfo(new Date(t * 1000)).phase;
      let diff = Math.abs(ph - target);
      if (kind === 'new') diff = Math.min(ph, 1 - ph);
      if (diff < 0.0170) {
        setSlide('next');
        setOffset(d);
        return;
      }
    }
  };

  // Phase strip: seven days centred on the selection.
  const strip = [-3, -2, -1, 0, 1, 2, 3].map((k) => {
    const o = offset + k;
    const d = addDays(todayDate, o);
    const noon = Date.parse(`${d}T12:00:00Z`) / 1000;
    return { o, d, k, info: moonInfo(new Date(noon * 1000)), ok: o >= MIN_OFFSET && o <= MAX_OFFSET };
  });

  // Sky arc geometry. The whole day is one continuous curve: bright while the moon is up,
  // faint and dashed below the horizon, so the line never breaks into pieces.
  const W = 340;
  const H = 168;
  const base = 138;
  const top = 22;
  const facing = southern ? 0 : 180;
  // Unwrap the bearing so a moon crossing the far side of the sky does not jump across the chart.
  const rels: number[] = [];
  track.points.forEach((p, i) => {
    const wrapped = ((p.az - facing + 540) % 360) - 180;
    if (i === 0) rels.push(wrapped);
    else {
      let r = wrapped;
      const prevRel = rels[i - 1];
      while (r - prevRel > 180) r -= 360;
      while (r - prevRel < -180) r += 360;
      rels.push(r);
    }
  });
  let half = 135;
  track.points.forEach((p, i) => {
    if (p.alt > HORIZON_ALT) half = Math.max(half, Math.abs(rels[i]) + 12);
  });
  const xOfRel = (rel: number) => 20 + (0.5 + rel / (2 * half)) * (W - 40);
  const altScale = Math.min(90, Math.max(38, (track.peak?.alt ?? 0) + 10));
  const yOf = (alt: number) =>
    alt >= 0 ? base - (alt / altScale) * (base - top) : base + (Math.min(-alt, 40) / 40) * 9;
  const sample = (t: number) => {
    const n = track.points.length - 1;
    const f = Math.min(n, Math.max(0, (t - track.dayStart) / 600));
    const i = Math.min(n - 1, Math.floor(f));
    const u = f - i;
    const p0 = track.points[i];
    const p1 = track.points[i + 1];
    return { rel: rels[i] + (rels[i + 1] - rels[i]) * u, alt: p0.alt + (p1.alt - p0.alt) * u };
  };
  // Build up/down pieces that share their end points, so they join without gaps.
  const upPaths: string[] = [];
  const downPaths: string[] = [];
  {
    let curUp: boolean | null = null;
    let cur: string[] = [];
    const flush = () => {
      if (cur.length > 1) (curUp ? upPaths : downPaths).push(cur.join(' '));
      cur = [];
    };
    const pt = (rel: number, alt: number, first: boolean) =>
      `${first ? 'M' : 'L'}${xOfRel(rel).toFixed(1)} ${yOf(alt).toFixed(1)}`;
    track.points.forEach((p, i) => {
      const isUp = p.alt > HORIZON_ALT;
      if (curUp === null) curUp = isUp;
      if (isUp !== curUp) {
        const q = track.points[i - 1];
        const u = (HORIZON_ALT - q.alt) / (p.alt - q.alt);
        const relX = rels[i - 1] + (rels[i] - rels[i - 1]) * u;
        cur.push(pt(relX, HORIZON_ALT, cur.length === 0));
        flush();
        curUp = isUp;
        cur.push(pt(relX, HORIZON_ALT, true));
      }
      cur.push(pt(rels[i], p.alt, cur.length === 0));
    });
    flush();
  }
  const marker = (t: number | null) => {
    if (t === null) return null;
    const s2 = sample(t);
    return { x: xOfRel(s2.rel), y: yOf(Math.max(0, s2.alt)) };
  };
  const riseM = marker(track.rise);
  const setM = marker(track.set);
  const peakM = track.peak ? { x: xOfRel(sample(track.peak.t).rel), y: yOf(track.peak.alt) } : null;
  const nowS = sample(instant);
  const nowM = { x: xOfRel(nowS.rel), y: yOf(pos.alt) };
  const compass = southern
    ? [{ t: 'E', az: 90 }, { t: 'N', az: 0 }, { t: 'W', az: 270 }, { t: 'S', az: 180 }]
    : [{ t: 'E', az: 90 }, { t: 'S', az: 180 }, { t: 'W', az: 270 }, { t: 'N', az: 0 }];
  const dirLabels = compass
    .map((c) => {
      let rel = ((c.az - facing + 540) % 360) - 180;
      // Put a bearing on whichever side the day's curve actually uses.
      const mid = rels.length ? rels[Math.floor(rels.length / 2)] : 0;
      while (rel - mid > 180) rel -= 360;
      while (rel - mid < -180) rel += 360;
      return { t: c.t, x: xOfRel(rel), inside: Math.abs(rel) <= half };
    })
    .filter((c) => c.inside);

  if (!open) return null;

  return createPortal(
    <div className="overlay model-overlay history-overlay moon-overlay" role="dialog" aria-modal="true" aria-label="Moon phases">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet history-sheet moon-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="history-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back to Now">
            <ArrowLeft size={20} />
          </button>
          <div className="history-title">
            <div>
              <span className="eyebrow">Moon</span>
              <h2>Phases</h2>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close moon view">
            <X size={20} />
          </button>
        </div>

        <div className="hist-range moon-mode" role="tablist" aria-label="Moon view">
          {(['daily', 'hourly', 'events'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'is-active' : ''} onClick={() => {
                setMode(m);
                if (m === 'events') setFocusTick((n) => n + 1);
              }}>
              {m === 'daily' ? 'Daily view' : m === 'hourly' ? 'Hourly view' : 'Events'}
            </button>
          ))}
        </div>

        {mode === 'events' && (
          <div className="moon-events">
            <div className="moon-ev-bar">
              <button type="button" className="moon-ev-back" onClick={() => setMode('daily')}>
                <ArrowLeft size={16} /> Moon phases
              </button>
              <div className="moon-ev-years" role="tablist" aria-label="Year">
                {(['all', 2026, 2027, 2028] as const).map((y) => (
                  <button key={y} type="button" role="tab" aria-selected={evYear === y} className={evYear === y ? 'is-active' : ''} onClick={() => {
                      setEvYear(y);
                      setFocusTick((n) => n + 1);
                    }}>
                    {y === 'all' ? 'All' : y}
                  </button>
                ))}
              </div>
            </div>
            <div className="moon-ev-scroll" ref={evScrollRef}>
              <ul className="moon-ev-list">
                {shownEvents.map((e) => {
                  const vis = evVisibility(e);
                  const past = e.t < nowMs;
                  const isNext = e.t === nextEventT;
                  const d = dayDiff(e);
                  const canShow = d >= MIN_OFFSET && d <= MAX_OFFSET;
                  return (
                    <li key={e.t + e.title} ref={isNext ? nextEvRef : undefined} className={`moon-ev ${past ? 'is-past' : ''} ${isNext ? 'is-next' : ''}`}>
                      <div className="moon-ev-icon" aria-hidden="true">
                        {e.kind === 'solar' ? (
                          <span className="moon-ev-sun" />
                        ) : (
                          <MoonPhase size={38} illumination={1} waxing rich />
                        )}
                      </div>
                      <div className="moon-ev-body">
                        <div className="moon-ev-date">
                          {evDate(e.t)} · {evClock(e.t)}
                          {isNext && <b>Next</b>}
                        </div>
                        <strong>{e.title}</strong>
                        {e.tags.length > 0 && (
                          <div className="moon-ev-tags">
                            {e.tags.map((t) => (
                              <span key={t} className={`moon-tag moon-tag-${t.toLowerCase().replace(/[^a-z]+/g, '-')}`}>{t}</span>
                            ))}
                          </div>
                        )}
                        <p>{e.detail}</p>
                        {e.reasons.map((r) => (
                          <p key={r} className="moon-ev-why">{r}</p>
                        ))}
                        {vis && <p className="moon-ev-vis">{vis}</p>}
                        {canShow && (
                          <button type="button" className="moon-ev-show" onClick={() => showEventDay(e)}>
                            Show on moon phases
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="history-place moon-hint">
                Times are for {data.place.name} ({tz}). Full moons are calculated; eclipse moments are from the NASA catalogue. Supermoon means the full moon is within 90% of its closest distance; micromoon means it is near its farthest. A Blue Moon is the second full moon in a calendar month. Solar eclipses need eye protection.
              </p>
            </div>
          </div>
        )}

        {mode !== 'events' && (<>
        <div className="moon-stage" ref={stageRef}>
          <i className="moon-stars" aria-hidden="true" />
          <button type="button" className="moon-nav moon-nav-prev" onClick={() => go(-1)} aria-label={mode === 'daily' ? 'Previous day' : 'Previous hour'}>
            <ChevronLeft size={22} />
          </button>
          <div className={`moon-disc ${slide ? `moon-slide-${slide}` : ''} ${up || mode === 'daily' ? '' : 'is-below'}`} key={`${offset}-${mode === 'hourly' ? hour : 'd'}`}>
            <div style={{ transform: southern ? 'rotate(180deg)' : undefined }}>
              <MoonPhase
                size={196}
                illumination={info.illumination}
                waxing={info.waxing}
                rich
                view={{ epoch: instant, latitude, longitude }}
              />
            </div>
          </div>
          <button type="button" className="moon-nav moon-nav-next" onClick={() => go(1)} aria-label={mode === 'daily' ? 'Next day' : 'Next hour'}>
            <ChevronRight size={22} />
          </button>
          <div className="moon-caption">
            <strong>{info.name}</strong>
            <span>
              {info.percentLit}% lit · {info.age.toFixed(1)} days old
            </span>
          </div>
        </div>

        <div className="moon-date">
          <strong>{dateLabel(date, offset)}</strong>
          {mode === 'hourly' && <span>{formatClockTime(`${String(hour).padStart(2, '0')}:00`, timeFormat)}</span>}
        </div>

        {mode === 'hourly' && (
          <div className="moon-hour">
            <input
              type="range"
              min={0}
              max={23}
              value={hour}
              onChange={(e) => {
                setSlide(null);
                setHour(Number(e.target.value));
              }}
              aria-label="Hour of the day"
            />
            <div className="moon-hour-scale">
              <span>{formatClockTime('00:00', timeFormat)}</span>
              <span>{formatClockTime('12:00', timeFormat)}</span>
              <span>{formatClockTime('23:00', timeFormat)}</span>
            </div>
          </div>
        )}

        <div className="moon-sky">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Path of the moon across the sky">
            <defs>
              <linearGradient id="moonSkyG" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#1c2f55" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#0b1426" stopOpacity="0.1" />
              </linearGradient>
            </defs>
            <rect x="8" y="10" width={W - 16} height={base - 10} rx="16" fill="url(#moonSkyG)" />
            <line x1="8" x2={W - 8} y1={base} y2={base} stroke="rgba(255,255,255,0.28)" />
            <rect x="8" y={base} width={W - 16} height={H - base - 6} rx="8" fill="rgba(0,0,0,0.22)" />
            {dirLabels.map((d) => (
              <text key={d.t} x={d.x} y={base + 17} textAnchor="middle" className="moon-dir">
                {d.t}
              </text>
            ))}
            {downPaths.map((d, i) => (
              <path key={`d${i}`} d={d} fill="none" stroke="#8aa4d6" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="2 4" opacity="0.4" />
            ))}
            {upPaths.map((d, i) => (
              <path key={`u${i}`} d={d} fill="none" stroke="#bcd6ff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" />
            ))}
            {riseM && (
              <g>
                <circle cx={riseM.x} cy={riseM.y} r="4.5" fill="#ffc56e" />
                <text x={riseM.x} y={riseM.y - 9} textAnchor="middle" className="moon-pt">↑ {fmtClock(track.rise)}</text>
              </g>
            )}
            {setM && (
              <g>
                <circle cx={setM.x} cy={setM.y} r="4.5" fill="#ff9f7a" />
                <text x={setM.x} y={setM.y - 9} textAnchor="middle" className="moon-pt">↓ {fmtClock(track.set)}</text>
              </g>
            )}
            {peakM && track.peak && (
              <g>
                <circle cx={peakM.x} cy={peakM.y} r="3.5" fill="#8fd8ff" />
                <text x={peakM.x} y={peakM.y - 8} textAnchor="middle" className="moon-pt">
                  {Math.round(track.peak.alt)}° · {fmtClock(track.peak.t)}
                </text>
              </g>
            )}
            {(mode === 'hourly' || offset === 0) && up && (
              <g>
                <circle cx={nowM.x} cy={nowM.y} r="14" fill="rgba(188,214,255,0.22)" />
                <foreignObject x={nowM.x - 11} y={nowM.y - 11} width="22" height="22">
                  <div style={{ width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <MoonPhase
                      size={24}
                      illumination={info.illumination}
                      waxing={info.waxing}
                      view={{ epoch: instant, latitude, longitude }}
                    />
                  </div>
                </foreignObject>
              </g>
            )}
          </svg>
        </div>

        <div className="hist-stats moon-stats">
          <div className="hist-stat"><span>Moonrise</span><strong>{fmtClock(track.rise)}</strong></div>
          <div className="hist-stat"><span>Highest</span><strong>{track.peak ? fmtClock(track.peak.t) : '—'}</strong></div>
          <div className="hist-stat"><span>Moonset</span><strong>{fmtClock(track.set)}</strong></div>
          {mode === 'hourly' && (
            <div className="hist-stat">
              <span>Now</span>
              <strong>{up ? `${Math.round(pos.alt)}° up` : 'Below horizon'}</strong>
            </div>
          )}
        </div>

        <div className="moon-strip" aria-label="Neighbouring days" ref={stripRef}>
          {strip.map((s) => (
            <button
              key={s.o}
              type="button"
              disabled={!s.ok}
              className={s.k === 0 ? 'is-active' : ''}
              onClick={() => {
                if (stripSwiped.current) return;
                setSlide(s.k > 0 ? 'next' : 'prev');
                setOffset(s.o);
              }}
              aria-label={`${s.d}: ${s.info.name}`}
            >
              <MoonPhase size={30} illumination={s.info.illumination} waxing={s.info.waxing} />
              <span>{Number(s.d.slice(8))}</span>
            </button>
          ))}
        </div>

        <div className="moon-jumps">
          <button type="button" onClick={() => { setSlide(offset > 0 ? 'prev' : 'next'); setOffset(0); }}>Today</button>
          <button type="button" onClick={() => jump('full')}>Next full moon</button>
          <button type="button" onClick={() => jump('new')}>Next new moon</button>
        </div>
        <p className="history-place moon-hint">
          Swipe the moon sideways or use the arrows; swipe the small moons to move a week. Swipe left anywhere else, or use the back arrow, X or your phone's back button, to close. Range: two months back to six months ahead. Times for {data.place.name}; the moon is shown as seen in the {southern ? 'southern' : 'northern'} sky.
        </p>
        </>)}
      </div>
    </div>,
    document.body,
  );
}
