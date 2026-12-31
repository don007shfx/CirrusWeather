import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import { convertPrecip, convertTemp, convertWind, precipUnitLabel, tempUnitLabel, windUnitLabel } from '../lib/units';
import { formatHour, formatHourLabel, formatShortDate, weekdayShort, type TimeFormat } from '../lib/weather';

type Metric = 'temp' | 'precip' | 'wind';

const W = 360;
const H = 190;
const PAD = { left: 34, right: 12, top: 16, bottom: 24 };
const WINDOW = 24;
const STEP = 12;

interface Row {
  time: string;
  a: number; // temp / precip / wind
  b: number; // feels-like / snow / gust
}

function fmt(value: number, digits = 0): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '–';
}

interface Props {
  data: ForecastData;
  units: Units;
  timeFormat: TimeFormat;
}

/** Scrollable hourly charts: temperature with feels-like, rain and snow, wind and gusts. */
export function HourlyExplorer({ data, units, timeFormat }: Props) {
  const [metric, setMetric] = useState<Metric>('temp');
  const total = data.hourly.time.length;
  const nowIdx = Math.min(Math.max(data.currentHourIndex, 0), Math.max(total - 1, 0));
  const maxStart = Math.max(0, total - WINDOW);
  const homeStart = Math.min(Math.max(nowIdx - 2, 0), maxStart);
  const [start, setStart] = useState<number | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const s = Math.min(Math.max(start ?? homeStart, 0), maxStart);
  const atHome = s === homeStart;

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (let i = s; i < Math.min(total, s + WINDOW); i += 1) {
      const h = data.hourly;
      if (metric === 'temp') {
        out.push({
          time: h.time[i],
          a: convertTemp(h.temperature_2m[i] ?? NaN, units),
          b: convertTemp(h.apparent_temperature[i] ?? NaN, units),
        });
      } else if (metric === 'precip') {
        const snowCm = h.snowfall[i] ?? 0;
        out.push({
          time: h.time[i],
          a: convertPrecip(h.precipitation[i] ?? 0, units),
          b: units === 'imperial' ? snowCm / 2.54 : snowCm,
        });
      } else {
        out.push({
          time: h.time[i],
          a: convertWind(h.wind_speed_10m[i] ?? NaN, units),
          b: convertWind(h.wind_gusts_10m[i] ?? NaN, units),
        });
      }
    }
    return out;
  }, [data, units, metric, s, total]);

  const n = rows.length;
  if (!n) return null;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const xAt = (i: number) => PAD.left + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));

  const vals = rows.flatMap((r) => (metric === 'precip' ? [r.a + r.b] : [r.a, r.b])).filter(Number.isFinite);
  let lo = vals.length ? Math.min(...vals) : 0;
  let hi = vals.length ? Math.max(...vals) : 1;
  if (metric !== 'temp') {
    lo = 0;
    hi = Math.max(hi, metric === 'wind' ? (units === 'imperial' ? 15 : 25) : units === 'imperial' ? 0.04 : 1);
  } else {
    const pad = Math.max(1.5, (hi - lo) * 0.15);
    lo -= pad;
    hi += pad;
  }
  const yAt = (v: number) => PAD.top + ((hi - v) / (hi - lo || 1)) * plotH;
  const line = (key: 'a' | 'b') =>
    rows
      .map((r, i) => (Number.isFinite(r[key]) ? `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(r[key]).toFixed(1)}` : ''))
      .join(' ');

  // "Now" marker if it falls inside the window.
  const nowInWin = nowIdx - s;
  const sel = scrub !== null ? Math.min(Math.max(scrub, 0), n - 1) : null;
  const shown = sel !== null ? rows[sel] : null;

  const onPointer = (clientX: number) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((x - PAD.left) / plotW) * (n - 1));
    setScrub(Math.min(Math.max(idx, 0), n - 1));
  };

  const first = rows[0].time;
  const last = rows[n - 1].time;
  const rangeLabel = `${weekdayShort(first.slice(0, 10))} ${formatShortDate(first.slice(0, 10))} ${formatHourLabel(first, timeFormat)} – ${weekdayShort(last.slice(0, 10))} ${formatShortDate(last.slice(0, 10))} ${formatHourLabel(last, timeFormat)}`;

  const unitA = metric === 'temp' ? tempUnitLabel(units) : metric === 'wind' ? windUnitLabel(units) : precipUnitLabel(units);
  const unitB = metric === 'precip' ? (units === 'imperial' ? 'in' : 'cm') : unitA;
  const nameA = metric === 'temp' ? 'Temperature' : metric === 'precip' ? 'Rain' : 'Wind';
  const nameB = metric === 'temp' ? 'Feels like' : metric === 'precip' ? 'Snow' : 'Gusts';
  const dp = metric === 'precip' ? (units === 'imperial' ? 2 : 1) : 0;

  const ticks = [0, 6, 12, 18, 23].filter((i) => i < n);
  const grid = [0, 0.5, 1].map((f) => lo + (hi - lo) * f);

  return (
    <section className="panel hx-panel">
      <div className="panel-head">
        <div>
          <h2>Hourly charts</h2>
          <p>{rangeLabel}</p>
        </div>
      </div>

      <div className="hx-tabs" role="tablist">
        {(
          [
            ['temp', 'Temperature'],
            ['precip', 'Rain & snow'],
            ['wind', 'Wind'],
          ] as Array<[Metric, string]>
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={metric === id} className={metric === id ? 'is-active' : ''} onClick={() => { setMetric(id); setScrub(null); }}>
            {label}
          </button>
        ))}
      </div>

      <div className="hx-nav">
        <button type="button" className="day-nav-btn" disabled={s <= 0} onClick={() => { setStart(Math.max(0, s - STEP)); setScrub(null); }} aria-label="Back 12 hours">
          <ChevronLeft size={18} />
        </button>
        <button type="button" className="hx-now" disabled={atHome} onClick={() => { setStart(null); setScrub(null); }}>
          Back to Now
        </button>
        <button type="button" className="day-nav-btn" disabled={s >= maxStart} onClick={() => { setStart(Math.min(maxStart, s + STEP)); setScrub(null); }} aria-label="Forward 12 hours">
          <ChevronRight size={18} />
        </button>
      </div>

      <svg
        ref={svgRef}
        className="chart hx-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${nameA} and ${nameB.toLowerCase()} by hour`}
        onPointerDown={(e) => onPointer(e.clientX)}
        onPointerMove={(e) => (e.pointerType === 'mouse' || e.buttons) && onPointer(e.clientX)}
        style={{ touchAction: 'pan-y' }}
      >
        {grid.map((g, i) => (
          <g key={i}>
            <line x1={PAD.left} x2={W - PAD.right} y1={yAt(g)} y2={yAt(g)} stroke="rgba(255,255,255,0.075)" strokeDasharray={i === 1 ? '3 5' : undefined} />
            <text x={PAD.left - 6} y={yAt(g) + 3.2} textAnchor="end" className="chart-axis-text">
              {fmt(g, metric === 'precip' ? dp : 0)}
            </text>
          </g>
        ))}

        {nowInWin >= 0 && nowInWin < n && (
          <g>
            <line x1={xAt(nowInWin)} x2={xAt(nowInWin)} y1={PAD.top - 4} y2={H - PAD.bottom} stroke="rgba(255,197,110,0.55)" strokeDasharray="2 3" />
            <text x={xAt(nowInWin)} y={PAD.top - 5} textAnchor="middle" className="chart-axis-text is-selected">Now</text>
          </g>
        )}

        {metric === 'precip' ? (
          rows.map((r, i) => {
            const bw = Math.max(4, (plotW / n) * 0.6);
            const rainH = Math.max(0, yAt(0) - yAt(r.a));
            const snowH = Math.max(0, yAt(0) - yAt(r.b));
            return (
              <g key={i}>
                {rainH > 0 && <rect x={xAt(i) - bw / 2} y={yAt(0) - rainH} width={bw} height={rainH} rx="2" fill="#6cc3f5" opacity={sel === i ? 1 : 0.8} />}
                {snowH > 0 && <rect x={xAt(i) - bw / 2} y={yAt(0) - rainH - snowH} width={bw} height={snowH} rx="2" fill="#e9f3ff" opacity={sel === i ? 1 : 0.85} />}
              </g>
            );
          })
        ) : (
          <>
            <path d={line('b')} fill="none" stroke="#82c8f5" strokeWidth="2" strokeLinecap="round" strokeDasharray={metric === 'temp' ? '4 3' : undefined} />
            <path d={line('a')} fill="none" stroke="#ffc56e" strokeWidth="2.8" strokeLinecap="round" />
          </>
        )}

        {sel !== null && (
          <g>
            <line x1={xAt(sel)} x2={xAt(sel)} y1={PAD.top - 4} y2={H - PAD.bottom} stroke="rgba(255,255,255,0.35)" strokeDasharray="3 4" />
            {metric !== 'precip' && Number.isFinite(rows[sel].a) && <circle cx={xAt(sel)} cy={yAt(rows[sel].a)} r="4.5" fill="#fff3dc" stroke="#0d1b2e" strokeWidth="2" />}
          </g>
        )}

        {ticks.map((i) => (
          <text key={i} x={xAt(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} className="chart-axis-text">
            {formatHourLabel(rows[i].time, timeFormat)}
          </text>
        ))}
      </svg>

      <div className="chart-readout">
        <div className="readout-main">
          <strong>{shown ? `${weekdayShort(shown.time.slice(0, 10))} ${formatShortDate(shown.time.slice(0, 10))} · ${formatHour(shown.time, timeFormat)}` : 'Touch or hover the chart'}</strong>
          <span>{shown ? `${nameA} · ${nameB}` : 'for exact values for any hour'}</span>
        </div>
        {shown && (
          <div className="readout-side">
            <span className="hi">{fmt(shown.a, dp)}{unitA === '°C' || unitA === '°F' ? '°' : ` ${unitA}`}</span>
            <span className="lo">{fmt(shown.b, dp)}{unitB === '°C' || unitB === '°F' ? '°' : ` ${unitB}`}</span>
          </div>
        )}
      </div>
      <div className="chart-legend hx-legend">
        <span><i className={`dot ${metric === 'precip' ? 'rain' : 'high'}`} /> {nameA}</span>
        <span><i className="dot low" /> {nameB}</span>
      </div>
    </section>
  );
}
