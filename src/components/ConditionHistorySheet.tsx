import { usePopup } from '../lib/usePopup';
import { AuroraTips, AuroraView } from './AuroraPanel';
import { createPortal } from 'react-dom';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import type { Place, Units } from '../lib/api';
import type { WeatherAlertsInfo } from '../lib/alerts';
import { ALERT_COLOUR_HEX, ALERT_SYSTEM_LABEL } from '../lib/alerts';
import {
  fetchHistory,
  HISTORY_RANGES,
  sliceFuture,
  sliceSeries,
  type HistoryData,
  type HistoryKey,
  type HistoryPoint,
  type HistoryRange,
  type HistorySeries,
} from '../lib/history';
import type { ModelId } from '../lib/models';
import { precipUnitLabel, pressureUnitLabel, tempUnitLabel, windUnitLabel } from '../lib/units';
import type { TimeFormat } from '../lib/weather';

interface ConditionHistorySheetProps {
  /** Which Conditions tile was opened; null keeps the sheet closed. */
  keyId: HistoryKey | null;
  title: string;
  /** Tile accent colour. */
  tint: string;
  icon: ReactNode;
  place: Place;
  modelId: ModelId;
  units: Units;
  timeFormat: TimeFormat;
  alerts: WeatherAlertsInfo | null;
  onClose: () => void;
}

interface Format {
  unit: string;
  digits: number;
  /** Fixed axis limits where the reading has a natural range. */
  min?: number;
  max?: number;
  /** Show a total rather than an average. */
  total?: boolean;
}

function formatFor(key: HistoryKey, units: Units): Format {
  switch (key) {
    case 'wind':
      return { unit: windUnitLabel(units), digits: 0, min: 0 };
    case 'humidity':
      return { unit: '%', digits: 0, min: 0, max: 100 };
    case 'dew':
      return { unit: tempUnitLabel(units), digits: 0 };
    case 'rainChance':
      return { unit: '%', digits: 0, min: 0, max: 100 };
    case 'precip':
      return { unit: precipUnitLabel(units), digits: units === 'imperial' ? 2 : 1, min: 0, total: true };
    case 'cloud':
    case 'ceiling':
      return { unit: '%', digits: 0, min: 0, max: 100 };
    case 'uv':
      return { unit: '', digits: 1, min: 0 };
    case 'visibility':
      return { unit: units === 'imperial' ? 'mi' : 'km', digits: 1, min: 0 };
    case 'pressure':
      return { unit: pressureUnitLabel(units), digits: units === 'imperial' ? 2 : 1 };
    case 'aqi':
      return { unit: 'AQI', digits: 0, min: 0 };
    case 'pollen':
      return { unit: 'grains/m³', digits: 0, min: 0 };
    case 'snow':
      return { unit: units === 'imperial' ? 'in' : 'cm', digits: 1, min: 0 };
    case 'aurora':
      return { unit: 'Kp', digits: 1, min: 0, max: 9 };
    case 'accuracy':
      return { unit: '%', digits: 0, min: 0, max: 100 };
    default:
      return { unit: '', digits: 0 };
  }
}

const H = 230;
const PAD = { left: 40, right: 12, top: 14, bottom: 30 };

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const nice = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  return nice * pow;
}

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    d += ` C ${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6}, ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6}, ${p2.x} ${p2.y}`;
  }
  return d;
}

function localParts(t: number, offsetSeconds: number) {
  const d = new Date(t + offsetSeconds * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), dow: d.getUTCDay() };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function hourText(h: number, timeFormat: TimeFormat): string {
  if (timeFormat === '24') return `${String(h).padStart(2, '0')}:00`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${h >= 12 ? 'PM' : 'AM'}`;
}

function fullStamp(t: number, offset: number, timeFormat: TimeFormat): string {
  const p = localParts(t, offset);
  const base = `${DOW[p.dow]} ${MONTHS[p.m]} ${p.day}`;
  return `${base} · ${hourText(p.h, timeFormat)}`;
}

function formatValue(value: number, digits: number): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

type ChartSeries = HistorySeries & { sliced: HistoryPoint[]; future: HistoryPoint[] };

interface ChartProps {
  series: ChartSeries[];
  hours: number;
  futureHours: number;
  showHours: number;
  now: number;
  offset: number;
  format: Format;
  tint: string;
  timeFormat: TimeFormat;
  label: string;
}

const LPAD = 6;

function HistoryChart({ series, hours, futureHours, showHours, now, offset, format, tint, timeFormat, label }: ChartProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const [sw, setSw] = useState(300);
  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const measure = () => setSw(el.clientWidth || 300);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasFuture = series.some((s) => s.future.length > 0);
  const fut = hasFuture ? futureHours : 0;
  const show = hasFuture ? Math.min(showHours, futureHours) : 0;
  const from = now - hours * 3600000;
  const to = now + fut * 3600000;
  const plotH = H - PAD.top - PAD.bottom;
  const pph = Math.max(1, (sw - PAD.right - LPAD) / (hours + show));
  const contentW = Math.ceil(LPAD + pph * (hours + fut) + PAD.right);
  const xAt = (t: number) => LPAD + ((t - from) / 3600000) * pph;

  const values = series.flatMap((s) => [...s.sliced, ...s.future].map((p) => p.v as number));
  if (!values.length) return <div className="hist-empty">No readings are available for this range.</div>;

  let lo = format.min ?? Math.min(...values);
  let hi = format.max ?? Math.max(...values);
  if (format.min === undefined || format.max === undefined) {
    const span = hi - lo || Math.max(1, Math.abs(hi) * 0.2);
    if (format.min === undefined) lo -= span * 0.12;
    if (format.max === undefined) hi += span * 0.12;
  }
  if (hi - lo < 1e-6) hi = lo + 1;
  const step = niceStep(hi - lo, 4);
  const niceLo = format.min !== undefined ? lo : Math.floor(lo / step) * step;
  const niceHi = format.max !== undefined ? hi : Math.ceil(hi / step) * step;
  const yAt = (v: number) => PAD.top + ((niceHi - v) / (niceHi - niceLo)) * plotH;
  const ticks: number[] = [];
  for (let v = Math.ceil(niceLo / step) * step; v <= niceHi + 1e-9; v += step) ticks.push(v);
  const tickDigits = step < 1 ? 1 : 0;

  const xTicks: Array<{ t: number; label: string; major: boolean }> = [];
  if (hours <= 72) {
    const stepH = 12;
    const startLocal = from + offset * 1000;
    const firstBoundary = Math.ceil(startLocal / (stepH * 3600000)) * stepH * 3600000 - offset * 1000;
    for (let t = firstBoundary; t <= to; t += stepH * 3600000) {
      const p = localParts(t, offset);
      xTicks.push({ t, label: p.h === 0 ? `${DOW[p.dow]} ${p.day}` : hourText(p.h, timeFormat), major: p.h === 0 });
    }
  } else {
    const dayStep = hours <= 168 ? 1 : hours <= 336 ? 2 : 5;
    const startLocal = from + offset * 1000;
    const firstDay = Math.ceil(startLocal / 86400000) * 86400000 - offset * 1000;
    let i = 0;
    for (let t = firstDay; t <= to; t += 86400000, i += 1) {
      if (i % dayStep !== 0) continue;
      const p = localParts(t, offset);
      xTicks.push({ t, label: hours <= 168 ? `${DOW[p.dow]} ${p.day}` : `${MONTHS[p.m]} ${p.day}`, major: true });
    }
  }

  const bottom = PAD.top + plotH;
  const isBar = series[0]?.kind === 'bar';
  const barW = (() => {
    const pts = series[0]?.sliced ?? [];
    if (pts.length < 2) return 6;
    const dt = (pts[1].t - pts[0].t) || 1;
    return Math.max(1.5, Math.min(14, (dt / 3600000) * pph * 0.78));
  })();

  const primary = [...(series[0]?.sliced ?? []), ...(series[0]?.future ?? [])];
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg || !primary.length) return;
    const rect = svg.getBoundingClientRect();
    const t = from + ((event.clientX - rect.left - LPAD) / pph) * 3600000;
    let best = 0;
    let bestD = Infinity;
    primary.forEach((p, i) => {
      const d = Math.abs(p.t - t);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setHover(best);
  };

  const hoverPoint = hover !== null ? primary[hover] : null;
  const hoverTime = hoverPoint ? hoverPoint.t : null;
  const readout = hoverTime !== null
    ? series.map((s) => {
        let near: HistoryPoint | null = null;
        let nd = Infinity;
        for (const p of [...s.sliced, ...s.future]) {
          const d = Math.abs(p.t - hoverTime);
          if (d < nd) {
            nd = d;
            near = p;
          }
        }
        return { s, p: near };
      })
    : [];

  const nowX = xAt(now);

  return (
    <div className="hist-chart-wrap">
      <div className="hist-readout" aria-live="polite">
        {hoverTime !== null ? (
          <>
            <span className="hist-readout-time">
              {fullStamp(hoverTime, offset, timeFormat)}
              {hoverTime > now ? ' · forecast' : ''}
            </span>
            {readout.map(({ s, p }) => (
              <span key={s.id} className="hist-readout-val" style={{ color: s.color }}>
                {series.length > 1 ? `${s.label} ` : ''}
                <b>{p && p.v !== null ? formatValue(p.v, format.digits) : '–'}</b> {format.unit}
              </span>
            ))}
          </>
        ) : (
          <span className="hist-readout-hint">
            {hasFuture ? 'Touch the chart to read a value · swipe left for more forecast' : 'Touch or slide across the chart to read a value'}
          </span>
        )}
      </div>
      <div className="hist-plot">
        <svg className="hist-axis" width={PAD.left} height={H} viewBox={`0 0 ${PAD.left} ${H}`} aria-hidden="true">
          {ticks.map((v) => (
            <text key={v} x={PAD.left - 7} y={yAt(v) + 3.2} textAnchor="end" className="chart-axis-text">
              {formatValue(v, tickDigits)}
            </text>
          ))}
        </svg>
        <div className="hist-scroll" ref={scrollRef}>
          <svg
            ref={svgRef}
            className="hist-chart"
            width={contentW}
            height={H}
            viewBox={`0 0 ${contentW} ${H}`}
            role="img"
            aria-label={label}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
            onPointerUp={(event) => {
              if (event.pointerType !== 'mouse') window.setTimeout(() => setHover(null), 1800);
            }}
          >
            <defs>
              {series.map((s) => (
                <linearGradient id={`g-${uid}-${s.id}`} key={s.id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.38" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
                </linearGradient>
              ))}
              <clipPath id={`c-${uid}`}>
                <rect x={0} y={PAD.top - 4} width={contentW} height={plotH + 8} />
              </clipPath>
            </defs>

            {fut > 0 && (
              <rect x={nowX} y={PAD.top} width={Math.max(0, contentW - nowX)} height={plotH} fill="rgba(255,255,255,0.035)" />
            )}
            {ticks.map((v) => (
              <line key={v} x1={0} x2={contentW} y1={yAt(v)} y2={yAt(v)} stroke="rgba(255,255,255,0.075)" />
            ))}
            {xTicks.map((tick) => (
              <g key={tick.t}>
                <line x1={xAt(tick.t)} x2={xAt(tick.t)} y1={PAD.top} y2={bottom} stroke="rgba(255,255,255,0.045)" />
                <text x={xAt(tick.t)} y={H - 9} textAnchor="middle" className="chart-axis-text">
                  {tick.label}
                </text>
              </g>
            ))}
            {fut > 0 && (
              <g>
                <line x1={nowX} x2={nowX} y1={PAD.top} y2={bottom} stroke="rgba(255,196,110,0.75)" strokeDasharray="4 4" />
                <text x={nowX + 5} y={PAD.top + 9} className="chart-axis-text hist-forecast-tag">
                  Forecast →
                </text>
              </g>
            )}

            <g clipPath={`url(#c-${uid})`}>
              {series.map((s, si) => {
                const pts = s.sliced.map((p) => ({ x: xAt(p.t), y: yAt(p.v as number) }));
                const fpts = s.future.map((p) => ({ x: xAt(p.t), y: yAt(p.v as number) }));
                if (!pts.length && !fpts.length) return null;
                if (s.kind === 'bar') {
                  return (
                    <g key={s.id} className="hist-bars">
                      {pts.map((p, i) => (
                        <rect
                          key={i}
                          x={p.x - barW / 2}
                          y={p.y}
                          width={barW}
                          height={Math.max(0, bottom - p.y)}
                          rx={Math.min(2.5, barW / 2)}
                          fill={s.color}
                          opacity={0.88}
                          style={{ animationDelay: `${Math.min(0.6, i * 0.006)}s` }}
                        />
                      ))}
                      {fpts.map((p, i) => (
                        <rect
                          key={`f${i}`}
                          x={p.x - barW / 2}
                          y={p.y}
                          width={barW}
                          height={Math.max(0, bottom - p.y)}
                          rx={Math.min(2.5, barW / 2)}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={1.4}
                          strokeDasharray="3 2.5"
                          opacity={0.9}
                        />
                      ))}
                    </g>
                  );
                }
                const line = smoothPath(pts);
                const area = pts.length ? `${line} L ${pts[pts.length - 1].x} ${bottom} L ${pts[0].x} ${bottom} Z` : '';
                const futLine = fpts.length ? smoothPath(pts.length ? [pts[pts.length - 1], ...fpts] : fpts) : '';
                return (
                  <g key={s.id}>
                    {si === 0 && series.length < 3 && area && <path d={area} fill={`url(#g-${uid}-${s.id})`} className="hist-area" />}
                    {line && <path d={line} fill="none" stroke={s.color} strokeWidth={si === 0 ? 2.5 : 2} strokeLinecap="round" strokeLinejoin="round" className="hist-line" pathLength={1} />}
                    {futLine && (
                      <path d={futLine} fill="none" stroke={s.color} strokeWidth={si === 0 ? 2.5 : 2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 5" opacity={0.9} className="hist-future" />
                    )}
                  </g>
                );
              })}
            </g>

            {hoverPoint && (
              <g>
                <line x1={xAt(hoverPoint.t)} x2={xAt(hoverPoint.t)} y1={PAD.top} y2={bottom} stroke="rgba(255,255,255,0.32)" strokeDasharray="3 4" />
                {readout.map(({ s, p }) =>
                  p && p.v !== null ? (
                    <circle key={s.id} cx={xAt(p.t)} cy={yAt(p.v)} r="4.4" fill="#0d1b2e" stroke={s.color} strokeWidth="2.4" />
                  ) : null,
                )}
              </g>
            )}
            {!isBar && hover === null && series[0]?.sliced.length > 0 && (
              <circle
                cx={xAt(series[0].sliced[series[0].sliced.length - 1].t)}
                cy={yAt(series[0].sliced[series[0].sliced.length - 1].v as number)}
                r="4"
                fill={tint}
                className="hist-dot"
              />
            )}
          </svg>
        </div>
      </div>
    </div>
  );
}

export function ConditionHistorySheet({
  keyId,
  title,
  tint,
  icon,
  place,
  modelId,
  units,
  timeFormat,
  alerts,
  onClose,
}: ConditionHistorySheetProps) {
  const [range, setRange] = useState<HistoryRange>('72h');
  const [data, setData] = useState<HistoryData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const open = keyId !== null;

  // Load the history when a tile opens (and when the place, model or units change).
  useEffect(() => {
    if (!keyId || keyId === 'alerts') return;
    const controller = new AbortController();
    let cancelled = false;
    setData(null);
    setError('');
    setLoading(true);
    fetchHistory({ key: keyId, place, modelId, units, signal: controller.signal })
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setError(reason instanceof Error && reason.message ? reason.message : 'Could not load the history.');
        setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [keyId, place, modelId, units]);

  // Back arrow, X, Escape, the phone's back button and a swipe all return to the tiles.
  usePopup(open, onClose, '.hist-chart, .hist-scroll, .au-panel');

  useEffect(() => {
    if (open) setRange('72h');
  }, [keyId, open]);

  const format = keyId ? formatFor(keyId, units) : { unit: '', digits: 0 };
  const rangeInfo = HISTORY_RANGES.find((r) => r.id === range) ?? HISTORY_RANGES[0];
  const now = useMemo(() => Date.now(), [keyId, range, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const sliced = useMemo(() => {
    if (!data) return [];
    return data.series
      .map((s) => ({
        ...s,
        sliced: sliceSeries(s, rangeInfo.hours, rangeInfo.bucketHours, now),
        future: sliceFuture(s, rangeInfo.futureHours, rangeInfo.bucketHours, now),
      }))
      .filter((s) => s.sliced.length > 0);
  }, [data, rangeInfo, now]);

  const auroraPoints = useMemo(() => {
    if (keyId !== 'aurora' || !data || !data.series[0]) return [] as Array<{ t: number; v: number }>;
    const ser = data.series[0];
    const t0 = Date.now();
    const pts = [...sliceSeries(ser, 720, 3, t0), ...sliceFuture(ser, 720, 3, t0)];
    return pts.filter((p): p is { t: number; v: number } => typeof p.v === 'number');
  }, [keyId, data]);

  if (!open) return null;

  const main = sliced[0];
  const mainValues = main ? main.sliced.map((p) => p.v as number) : [];
  const latest = mainValues.length ? mainValues[mainValues.length - 1] : null;
  const low = mainValues.length ? Math.min(...mainValues) : null;
  const high = mainValues.length ? Math.max(...mainValues) : null;
  const sum = mainValues.reduce((a, b) => a + b, 0);
  const avg = mainValues.length ? sum / mainValues.length : null;
  const snowSeries = sliced.find((s) => s.id === 'snow' && keyId === 'precip');
  const snowTotal = snowSeries ? snowSeries.sliced.reduce((a, p) => a + (p.v as number), 0) : null;

  const stats: Array<{ label: string; value: string }> = [];
  if (main && keyId !== 'alerts') {
    if (format.total) {
      stats.push({ label: 'Total', value: formatValue(sum, format.digits) });
      if (snowTotal !== null && snowTotal > 0) stats.push({ label: 'Snow total', value: formatValue(snowTotal, format.digits) });
      stats.push({ label: 'Peak slot', value: formatValue(high as number, format.digits) });
    } else {
      stats.push({ label: 'Latest', value: formatValue(latest as number, format.digits) });
      stats.push({ label: 'Low', value: formatValue(low as number, format.digits) });
      stats.push({ label: 'Average', value: formatValue(avg as number, format.digits) });
      stats.push({ label: 'High', value: formatValue(high as number, format.digits) });
    }
  }

  return createPortal(
    <div className="overlay model-overlay history-overlay" role="dialog" aria-modal="true" aria-label={`${title} history`}>
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet history-sheet" style={{ ['--hist-tint' as string]: tint }}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="history-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back to Conditions">
            <ArrowLeft size={20} />
          </button>
          <div className="history-title">
            <span className="history-icon" style={{ color: tint, background: `${tint}1c` }}>
              {icon}
            </span>
            <div>
              <span className="eyebrow">History</span>
              <h2>{title}</h2>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close history">
            <X size={20} />
          </button>
        </div>
        <p className="history-place">
          {place.name}
          {place.admin1 ? `, ${place.admin1}` : ''}
          {format.unit ? ` · ${format.unit}` : ''}
        </p>

        {keyId === 'alerts' ? (
          <div className="history-body">
            <div className="hist-alerts">
              {alerts && alerts.system && alerts.alerts.length > 0 ? (
                alerts.alerts.map((alert, index) => (
                  <div key={`${alert.title}-${index}`} className="hist-alert" style={{ borderColor: ALERT_COLOUR_HEX[alert.colour] }}>
                    <strong style={{ color: ALERT_COLOUR_HEX[alert.colour] }}>{alert.levelLabel}</strong>
                    <span>{alert.title}</span>
                    {alert.impact && <small>{alert.impact} impact</small>}
                  </div>
                ))
              ) : (
                <p className="hist-empty">
                  {alerts && alerts.system
                    ? `No active alerts from ${ALERT_SYSTEM_LABEL[alerts.system]} for this place.`
                    : 'Weather alerts cover Canada and the United States.'}
                </p>
              )}
            </div>
            <p className="history-note">
              Weather services do not publish a history of past alerts, so there is no 72 hour to 30 day graph. Active alerts are listed here.
            </p>
          </div>
        ) : (
          <>
            <div className="hist-range" role="tablist" aria-label="History range">
              {HISTORY_RANGES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={range === item.id}
                  className={range === item.id ? 'is-active' : ''}
                  onClick={() => setRange(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="history-body">
              {loading && (
                <p className="sensor-state">
                  <span className="spinner small" /> Loading the last 30 days…
                </p>
              )}
              {error && <p className="hist-empty">{error}</p>}
              {data && !error && (
                <>
                  {stats.length > 0 && (
                    <div className="hist-stats">
                      {stats.map((item) => (
                        <div key={item.label}>
                          <small>{item.label}</small>
                          <strong>
                            {item.value}
                            {format.unit && format.unit.length <= 4 && <i>{format.unit}</i>}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                  {keyId === 'aurora' && (
                    <AuroraView points={auroraPoints} latitude={place.latitude} />
                  )}
                  <HistoryChart
                    key={`${keyId}-${range}`}
                    series={sliced}
                    hours={rangeInfo.hours}
                    futureHours={rangeInfo.futureHours}
                    showHours={rangeInfo.showHours}
                    now={now}
                    offset={data.utcOffsetSeconds}
                    format={format}
                    tint={tint}
                    timeFormat={timeFormat}
                    label={`${title} over the last ${rangeInfo.label}`}
                  />
                  {sliced.length > 1 && (
                    <div className="hist-legend">
                      {sliced.map((s) => (
                        <span key={s.id}>
                          <i style={{ background: s.color }} /> {s.label}
                        </span>
                      ))}
                    </div>
                  )}
                  {data.note && <p className="history-note">{data.note}</p>}
                  {keyId === 'aurora' && <AuroraTips />}
                </>
              )}
            </div>
          </>
        )}
        <p className="sheet-foot">Swipe sideways, tap the arrow or tap × to go back to Conditions</p>
      </div>
    </div>,
    document.body,
  );
}
