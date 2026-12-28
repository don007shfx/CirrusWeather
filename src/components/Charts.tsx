import { useId } from 'react';
import { clamp } from '../lib/weather';

export interface TrendPoint {
  label: string;
  high: number;
  low: number;
}

interface TrendChartProps {
  points: TrendPoint[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}

const W = 360;
const H = 200;
const PAD = { left: 34, right: 14, top: 20, bottom: 28 };

function safeRange(values: number[]): [number, number] {
  const finite = values.filter((value) => Number.isFinite(value));
  if (!finite.length) return [0, 10];
  let min = Math.min(...finite);
  let max = Math.max(...finite);
  if (min === max) {
    min -= 2;
    max += 2;
  }
  const pad = Math.max(1.5, (max - min) * 0.18);
  return [min - pad, max + pad];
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
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/** High / low temperature trend for a run of days. */
export function TrendChart({ points, selectedIndex, onSelect }: TrendChartProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const n = points.length;
  if (!n) return <div className="chart-empty">No daily data is available.</div>;

  const [lo, hi] = safeRange(points.flatMap((p) => [p.high, p.low]));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const plotBottom = H - PAD.bottom;
  const xAt = (index: number) => (n === 1 ? PAD.left + plotW / 2 : PAD.left + (index * plotW) / (n - 1));
  const yAt = (value: number) => PAD.top + ((hi - value) / (hi - lo)) * plotH;
  const highPts = points.map((p, i) => ({ x: xAt(i), y: yAt(p.high) }));
  const lowPts = points.map((p, i) => ({ x: xAt(i), y: yAt(p.low) }));
  const band = plotW / Math.max(n - 1, 1);
  const selected = Math.min(Math.max(selectedIndex, 0), n - 1);
  const selectedLabelX = clamp(xAt(selected), PAD.left + 9, W - PAD.right - 9);

  const lineHigh = smoothPath(highPts);
  const lineLow = smoothPath(lowPts);
  const lineLowBack = smoothPath([...lowPts].reverse());
  const area = `${lineHigh} L ${lowPts[n - 1].x} ${lowPts[n - 1].y} ${lineLowBack.replace(/^M/, 'L')} Z`;

  const tickIndices: number[] =
    n <= 8 ? points.map((_, i) => i) : Array.from(new Set([0, 3, 6, 9, 12, n - 1])).filter((i) => i < n);

  const gridValues = [hi - (hi - lo) * 0.12, (hi + lo) / 2, lo + (hi - lo) * 0.12];

  const handleKey = (event: React.KeyboardEvent, index: number) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(index);
    }
  };

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily high and low temperature trend">
      <defs>
        <linearGradient id={`band-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffc56e" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#7cc4ff" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id={`high-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffd58f" />
          <stop offset="100%" stopColor="#ffb85a" />
        </linearGradient>
      </defs>

      {gridValues.map((value, index) => (
        <g key={index}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yAt(value)}
            y2={yAt(value)}
            stroke="rgba(255,255,255,0.075)"
            strokeDasharray={index === 1 ? '3 5' : undefined}
          />
          <text x={PAD.left - 7} y={yAt(value) + 3.2} textAnchor="end" className="chart-axis-text">
            {Math.round(value)}°
          </text>
        </g>
      ))}

      <path d={area} fill={`url(#band-${uid})`} />
      <path d={lineHigh} fill="none" stroke={`url(#high-${uid})`} strokeWidth="2.8" strokeLinecap="round" />
      <path d={lineLow} fill="none" stroke="#82c8f5" strokeWidth="2.4" strokeLinecap="round" />

      <line
        x1={xAt(selected)}
        x2={xAt(selected)}
        y1={PAD.top - 4}
        y2={plotBottom}
        stroke="rgba(255,255,255,0.28)"
        strokeDasharray="3 4"
      />

      {points.map((point, index) => {
        const isSelected = index === selected;
        return (
          <g key={`${point.label}-${index}`}>
            <circle
              cx={xAt(index)}
              cy={yAt(point.low)}
              r={isSelected ? 4.6 : 3}
              fill="#0d1b2e"
              stroke="#82c8f5"
              strokeWidth={isSelected ? 2.8 : 2}
            />
            <circle
              cx={xAt(index)}
              cy={yAt(point.high)}
              r={isSelected ? 5 : 3.2}
              fill={isSelected ? '#fff3dc' : '#ffc56e'}
              stroke="#0d1b2e"
              strokeWidth={isSelected ? 2.4 : 1.4}
            />
            {isSelected && (
              <text x={selectedLabelX} y={yAt(point.high) - 11} textAnchor="middle" className="chart-value-text">
                {Math.round(point.high)}°
              </text>
            )}
          </g>
        );
      })}

      {tickIndices.map((index) => (
        <text
          key={index}
          x={xAt(index)}
          y={H - 7}
          textAnchor={index === 0 && n > 8 ? 'start' : index === n - 1 && n > 8 ? 'end' : 'middle'}
          className={`chart-axis-text ${index === selected ? 'is-selected' : ''}`}
        >
          {points[index].label}
        </text>
      ))}

      {points.map((point, index) => {
        const left = Math.max(PAD.left - 6, xAt(index) - band / 2);
        const right = Math.min(W - PAD.right + 6, xAt(index) + band / 2);
        return (
          <rect
            key={`hit-${index}`}
            x={n === 1 ? PAD.left : left}
            y={PAD.top - 10}
            width={n === 1 ? plotW : right - left}
            height={plotH + 26}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${point.label}: high ${Math.round(point.high)} degrees, low ${Math.round(point.low)} degrees`}
            onClick={() => onSelect(index)}
            onKeyDown={(event) => handleKey(event, index)}
            className="chart-hit"
          />
        );
      })}
    </svg>
  );
}

export interface HourlyPoint {
  label: string;
  temp: number;
  precip: number;
}

interface HourlyChartProps {
  points: HourlyPoint[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}

/** 24-hour temperature curve with a rain-chance strip underneath. */
export function HourlyChart({ points, selectedIndex, onSelect }: HourlyChartProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const n = points.length;
  if (!n) return <div className="chart-empty">No hourly data is available for this day.</div>;

  const stripHeight = 24;
  const stripGap = 10;
  const topPad = 24;
  const baseBottom = H - PAD.bottom - stripHeight - stripGap;
  const stripBottom = H - PAD.bottom;
  const plotW = W - PAD.left - PAD.right;
  const plotH = baseBottom - topPad;

  const [lo, hi] = safeRange(points.map((p) => p.temp));
  const xAt = (index: number) => (n === 1 ? PAD.left + plotW / 2 : PAD.left + (index * plotW) / (n - 1));
  const yAt = (value: number) => topPad + ((hi - value) / (hi - lo)) * plotH;
  const pts = points.map((p, i) => ({ x: xAt(i), y: yAt(p.temp) }));
  const line = smoothPath(pts);
  const area = `${line} L ${pts[n - 1].x} ${baseBottom} L ${pts[0].x} ${baseBottom} Z`;
  const band = plotW / Math.max(n - 1, 1);
  const selected = Math.min(Math.max(selectedIndex, 0), n - 1);
  const bubbleX = Math.min(Math.max(pts[selected].x, PAD.left + 19), W - PAD.right - 19);
  const bubbleY = Math.max(10, pts[selected].y - 23);

  // For a 24-hour curve, label 03:00 … 21:00. Starting at 03:00 keeps the first
  // label clear of the y-axis and guarantees even spacing (about 40 px) between labels.
  const tickIndices =
    n <= 8
      ? points.map((_, i) => i)
      : Array.from({ length: Math.floor((n - 1) / 3) }, (_, i) => (i + 1) * 3).filter((i) => i < n);
  const gridValues = [hi - (hi - lo) * 0.14, (hi + lo) / 2, lo + (hi - lo) * 0.14];

  const handleKey = (event: React.KeyboardEvent, index: number) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(index);
    }
  };

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Hourly temperature and rain chance">
      <defs>
        <linearGradient id={`hourArea-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffc56e" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#ffc56e" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`hourLine-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffd58f" />
          <stop offset="100%" stopColor="#ffb85a" />
        </linearGradient>
      </defs>

      {gridValues.map((value, index) => (
        <g key={index}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yAt(value)}
            y2={yAt(value)}
            stroke="rgba(255,255,255,0.075)"
            strokeDasharray={index === 1 ? '3 5' : undefined}
          />
          <text x={PAD.left - 7} y={yAt(value) + 3.2} textAnchor="end" className="chart-axis-text">
            {Math.round(value)}°
          </text>
        </g>
      ))}

      <path d={area} fill={`url(#hourArea-${uid})`} />

      {/* Rain chance strip */}
      <line x1={PAD.left} x2={W - PAD.right} y1={stripBottom + 0.5} y2={stripBottom + 0.5} stroke="rgba(255,255,255,0.09)" />
      {points.map((point, index) => {
        const chance = Math.min(100, Math.max(0, Number.isFinite(point.precip) ? point.precip : 0));
        if (chance <= 0) return null;
        const barW = Math.max(3.5, Math.min(7, band * 0.42));
        const barH = Math.max(2, (chance / 100) * stripHeight);
        return (
          <rect
            key={`p-${index}`}
            x={xAt(index) - barW / 2}
            y={stripBottom - barH}
            width={barW}
            height={barH}
            rx={barW / 2.4}
            fill={index === selected ? '#a9e3ff' : 'rgba(134, 215, 247, 0.5)'}
          />
        );
      })}

      <line
        x1={pts[selected].x}
        x2={pts[selected].x}
        y1={topPad - 4}
        y2={stripBottom}
        stroke="rgba(255,255,255,0.24)"
        strokeDasharray="3 4"
      />
      <path d={line} fill="none" stroke={`url(#hourLine-${uid})`} strokeWidth="2.8" strokeLinecap="round" />

      {points.map((point, index) =>
        index % 2 === 0 || index === selected || index === n - 1 ? (
          <circle
            key={`dot-${index}`}
            cx={xAt(index)}
            cy={yAt(point.temp)}
            r={index === selected ? 4.8 : 2.5}
            fill={index === selected ? '#fff3dc' : '#0d1b2e'}
            stroke="#ffc56e"
            strokeWidth={index === selected ? 2.4 : 1.8}
          />
        ) : null,
      )}

      <g className="chart-bubble">
        <rect x={bubbleX - 18} y={bubbleY - 12} width="36" height="20" rx="10" fill="#fff3dc" />
        <text x={bubbleX} y={bubbleY + 2} textAnchor="middle" className="chart-bubble-text">
          {Math.round(points[selected].temp)}°
        </text>
      </g>

      {tickIndices.map((index) => (
        <text
          key={index}
          x={xAt(index)}
          y={H - 6}
          textAnchor={index === 0 ? 'start' : index === n - 1 ? 'end' : 'middle'}
          className={`chart-axis-text ${index === selected ? 'is-selected' : ''}`}
        >
          {points[index].label}
        </text>
      ))}

      {points.map((point, index) => {
        const left = Math.max(PAD.left - 4, xAt(index) - band / 2);
        const right = Math.min(W - PAD.right + 4, xAt(index) + band / 2);
        return (
          <rect
            key={`hit-${index}`}
            x={n === 1 ? PAD.left : left}
            y={0}
            width={n === 1 ? plotW : right - left}
            height={H - 14}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${point.label}: ${Math.round(point.temp)} degrees, ${Math.round(point.precip)} percent chance of rain`}
            onClick={() => onSelect(index)}
            onKeyDown={(event) => handleKey(event, index)}
            className="chart-hit"
          />
        );
      })}
    </svg>
  );
}
