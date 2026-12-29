import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { ForecastData } from '../lib/api';
import { moonInfo } from '../lib/moon';
import { localClockAt, moonAltAz, offsetSecondsForDate } from '../lib/sky';
import { formatClockTime, type TimeFormat } from '../lib/weather';
import { MoonPhase } from './Moon';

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

  const [mode, setMode] = useState<'daily' | 'hourly'>('daily');
  const [offset, setOffset] = useState(0);
  const [hour, setHour] = useState(12);
  const [slide, setSlide] = useState<'next' | 'prev' | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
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

  // Close handling: back button, Escape, scroll lock.
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.history.pushState({ cirrusMoon: true }, '');
    let closedByPop = false;
    const onPop = () => {
      closedByPop = true;
      closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'ArrowLeft') goRef.current(-1);
      if (event.key === 'ArrowRight') goRef.current(1);
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (!closedByPop && window.history.state?.cirrusMoon) window.history.back();
    };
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

  // Sky arc geometry.
  const W = 340;
  const H = 168;
  const base = 138;
  const top = 22;
  const facing = southern ? 0 : 180;
  const xOf = (az: number) => {
    const rel = ((az - facing + 540) % 360) - 180;
    return 20 + (0.5 + Math.max(-1.1, Math.min(1.1, rel / 270))) * (W - 40);
  };
  const altScale = Math.min(90, Math.max(38, (track.peak?.alt ?? 0) + 10));
  const yOf = (alt: number) => base - (Math.max(alt, -12) / altScale) * (base - top);
  const segments: string[] = [];
  let cur: TrackPoint[] = [];
  for (const p of track.points) {
    if (p.alt > HORIZON_ALT) cur.push(p);
    else if (cur.length) {
      segments.push(cur.map((q, i) => `${i ? 'L' : 'M'}${xOf(q.az).toFixed(1)} ${yOf(q.alt).toFixed(1)}`).join(' '));
      cur = [];
    }
  }
  if (cur.length) segments.push(cur.map((q, i) => `${i ? 'L' : 'M'}${xOf(q.az).toFixed(1)} ${yOf(q.alt).toFixed(1)}`).join(' '));

  const marker = (t: number | null) => {
    if (t === null) return null;
    const a = moonAltAz(t, latitude, longitude);
    return { x: xOf(a.azimuth), y: yOf(a.altitude) };
  };
  const riseM = marker(track.rise);
  const setM = marker(track.set);
  const peakM = track.peak ? { x: xOf(track.peak.az), y: yOf(track.peak.alt) } : null;
  const nowM = { x: xOf(pos.az), y: yOf(pos.alt) };

  const dirLabels = southern
    ? [{ t: 'W', az: 270 }, { t: 'N', az: 0 }, { t: 'E', az: 90 }]
    : [{ t: 'E', az: 90 }, { t: 'S', az: 180 }, { t: 'W', az: 270 }];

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
          {(['daily', 'hourly'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'is-active' : ''} onClick={() => setMode(m)}>
              {m === 'daily' ? 'Daily view' : 'Hourly view'}
            </button>
          ))}
        </div>

        <div className="moon-stage" ref={stageRef}>
          <i className="moon-stars" aria-hidden="true" />
          <button type="button" className="moon-nav moon-nav-prev" onClick={() => go(-1)} aria-label={mode === 'daily' ? 'Previous day' : 'Previous hour'}>
            <ChevronLeft size={22} />
          </button>
          <div className={`moon-disc ${slide ? `moon-slide-${slide}` : ''} ${up || mode === 'daily' ? '' : 'is-below'}`} key={`${offset}-${mode === 'hourly' ? hour : 'd'}`}>
            <div style={{ transform: southern ? 'rotate(180deg)' : undefined }}>
              <MoonPhase size={196} illumination={info.illumination} waxing={info.waxing} rich />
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
              <text key={d.t} x={xOf(d.az)} y={base + 17} textAnchor="middle" className="moon-dir">
                {d.t}
              </text>
            ))}
            {segments.map((d, i) => (
              <path key={i} d={d} fill="none" stroke="#bcd6ff" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="1 5.5" opacity="0.9" />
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
              <g transform={`translate(${nowM.x - 11} ${nowM.y - 11}) scale(${22 / 60})`}>
                <circle cx="30" cy="30" r="40" fill="rgba(188,214,255,0.22)" />
                <MoonPhase size={60} illumination={info.illumination} waxing={info.waxing} />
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

        <div className="moon-strip" aria-label="Neighbouring days">
          {strip.map((s) => (
            <button
              key={s.o}
              type="button"
              disabled={!s.ok}
              className={s.k === 0 ? 'is-active' : ''}
              onClick={() => {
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
          Swipe the moon sideways or use the arrows. Range: two months back to six months ahead. Times for {data.place.name}; the moon is shown as seen in the {southern ? 'southern' : 'northern'} sky.
        </p>
      </div>
    </div>,
    document.body,
  );
}
