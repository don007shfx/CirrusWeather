import { useEffect, useState } from 'react';
import { Droplets, Info, RefreshCw, Snowflake } from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import {
  fetchLongRangeOutlook,
  type LongRangeOutlook as LongRangeData,
  type OutlookSummary,
  type OutlookMonth,
  type OutlookWeek,
  type OutlookDay,
} from '../lib/longRange';
import {
  convertPrecip,
  precipUnitLabel,
  tempText,
  tempUnitLabel,
} from '../lib/units';
import { formatShortDate } from '../lib/weather';

type Tone = 'warm' | 'cold' | 'near';

/** Temperature difference: convert the size of the gap, never add 32. */
function deltaValue(celsius: number, units: Units): string {
  const value = units === 'imperial' ? (celsius * 9) / 5 : celsius;
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return '±0.0';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(1)}`;
}

function deltaDeg(celsius: number, units: Units): string {
  return `${deltaValue(celsius, units)}°`;
}

function deltaUnit(celsius: number, units: Units): string {
  return `${deltaValue(celsius, units)}${tempUnitLabel(units)}`;
}

function toneOf(anomaly: number): Tone {
  if (anomaly >= 0.5) return 'warm';
  if (anomaly <= -0.5) return 'cold';
  return 'near';
}

function tempUnit(units: Units): string {
  return tempUnitLabel(units);
}

/** Size of a temperature gap, without a sign or direction word. */
function gapUnit(celsius: number, units: Units): string {
  const value = Math.abs(units === 'imperial' ? (celsius * 9) / 5 : celsius);
  return `${value.toFixed(1)}${tempUnit(units)}`;
}

function tempWithUnit(celsius: number, units: Units): string {
  return `${tempText(celsius, units)}${tempUnit(units)}`;
}

function precipAmount(mm: number, units: Units): string {
  if (!Number.isFinite(mm)) return '–';
  const value = convertPrecip(mm, units);
  if (units === 'imperial') {
    return `${value < 1 ? value.toFixed(2) : value < 10 ? value.toFixed(1) : Math.round(value)} ${precipUnitLabel(units)}`;
  }
  return `${mm < 0.05 ? '0' : mm < 10 ? mm.toFixed(1) : Math.round(mm)} ${precipUnitLabel(units)}`;
}

function snowAmount(cm: number, units: Units): string {
  if (!Number.isFinite(cm) || cm < 0.05) return units === 'imperial' ? '0 in' : '0 cm';
  if (units === 'imperial') {
    const inches = cm / 2.54;
    return `${inches < 1 ? inches.toFixed(2) : inches < 10 ? inches.toFixed(1) : Math.round(inches)} in`;
  }
  return `${cm < 10 ? cm.toFixed(1) : Math.round(cm)} cm`;
}

function dateRange(start: string, end: string): string {
  return `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

function monthLabel(date: string): string {
  return formatShortDate(date).split(' ')[1] ?? '';
}

function signalTitle(anomaly: number): string {
  const size = Math.abs(anomaly);
  const warmer = anomaly >= 0;
  if (size < 0.5) return 'Close to normal';
  if (size < 2) return warmer ? 'A little warmer than normal' : 'A little colder than normal';
  if (size < 4) return warmer ? 'Warmer than normal' : 'Colder than normal';
  return warmer ? 'Much warmer than normal' : 'Much colder than normal';
}

function signalPhrase(anomaly: number): string {
  const size = Math.abs(anomaly);
  const warmer = anomaly >= 0;
  if (size < 0.5) return 'close to normal';
  if (size < 2) return warmer ? 'a little warmer than normal' : 'a little colder than normal';
  if (size < 4) return warmer ? 'warmer than normal' : 'colder than normal';
  return warmer ? 'much warmer than normal' : 'much colder than normal';
}

function memberLine(summary: OutlookSummary): string {
  if (summary.memberCount <= 0) return 'ECMWF seasonal forecast (EC46 and SEAS5)';
  if (summary.warmMembers === summary.coldMembers) return `${summary.memberCount} ensemble members split on temperature`;
  const warmer = summary.warmMembers > summary.coldMembers;
  const count = warmer ? summary.warmMembers : summary.coldMembers;
  return `${count} of ${summary.memberCount} ensemble members lean ${warmer ? 'warmer' : 'colder'}`;
}

/** Two plain-English paragraphs that summarise the next 45 days. */
function summaryParagraphs(summary: OutlookSummary, units: Units): string[] {
  const tone = signalPhrase(summary.tempAnomaly);
  const warmer = summary.tempAnomaly >= 0;
  const temperature = [
    `The next ${summary.days} days look ${tone} overall.`,
    `The average temperature is forecast at ${tempWithUnit(summary.mean, units)}, about ${gapUnit(summary.tempAnomaly, units)} ${warmer ? 'above' : 'below'} the 10-year normal of ${tempWithUnit(summary.normalMean, units)}.`,
    `Highs average near ${tempWithUnit(summary.high, units)} and lows near ${tempWithUnit(summary.low, units)}.`,
  ];
  let precipitation: string;
  if (summary.precipPct !== null) {
    const pct = Math.round(summary.precipPct);
    const word = pct < 75 ? 'drier than normal' : pct > 130 ? 'wetter than normal' : 'close to normal';
    precipitation = `Precipitation looks ${word}: about ${precipAmount(summary.precip, units)} for the ${summary.days} days, ${pct}% of the usual ${precipAmount(summary.normalPrecip, units)}.`;
  } else {
    precipitation = `About ${precipAmount(summary.precip, units)} of precipitation is expected.`;
  }
  if (summary.snow >= 0.5) precipitation += ` Around ${snowAmount(summary.snow, units)} of snow is expected.`;

  const signal: string[] = [];
  if (summary.memberCount > 0) {
    if (summary.warmMembers === summary.coldMembers) {
      signal.push('Ensemble members are split on temperature, so the signal is uncertain.');
    } else {
      const warmerCount = summary.warmMembers > summary.coldMembers;
      const count = warmerCount ? summary.warmMembers : summary.coldMembers;
      const confidence = summary.confidence ? `, which gives ${summary.confidence.toLowerCase()} confidence in the temperature signal` : '';
      signal.push(`${count} of ${summary.memberCount} ensemble members lean ${warmerCount ? 'warmer' : 'colder'} than normal${confidence}.`);
    }
    if (summary.normalPrecip >= 1) {
      if (summary.wetMembers > summary.dryMembers) {
        signal.push(`${summary.wetMembers} of ${summary.memberCount} members lean wetter than normal.`);
      } else if (summary.dryMembers > summary.wetMembers) {
        signal.push(`${summary.dryMembers} of ${summary.memberCount} members lean drier than normal.`);
      }
    }
  }

  const weeks: string[] = [];
  const warmest = summary.warmestWeek;
  const coldest = summary.coldestWeek;
  const wettest = summary.wettestWeek;
  if (warmest && warmest.tempAnomaly >= 0.5) {
    weeks.push(`The warmest week is ${dateRange(warmest.startDate, warmest.endDate)} at ${gapUnit(warmest.tempAnomaly, units)} above normal.`);
  }
  if (coldest && coldest.tempAnomaly <= -0.5 && (!warmest || coldest.startDate !== warmest.startDate)) {
    weeks.push(`The coldest week is ${dateRange(coldest.startDate, coldest.endDate)} at ${gapUnit(coldest.tempAnomaly, units)} below normal.`);
  }
  if (wettest && wettest.precip >= 1) {
    weeks.push(`The wettest week is ${dateRange(wettest.startDate, wettest.endDate)} with about ${precipAmount(wettest.precip, units)}.`);
  }

  const first = [temperature.join(' '), precipitation].join(' ');
  const second = [...signal, ...weeks];
  return second.length ? [first, second.join(' ')] : [first];
}

interface WeeklyChartProps {
  weeks: OutlookWeek[];
  units: Units;
}

function WeeklyAnomalyChart({ weeks, units }: WeeklyChartProps) {
  if (!weeks.length) return null;
  const width = 360;
  const height = 148;
  const pad = { left: 34, right: 10, top: 14, bottom: 24 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const zeroY = pad.top + plotHeight / 2;
  const values = weeks.map((week) => (units === 'imperial' ? (week.tempAnomaly * 9) / 5 : week.tempAnomaly));
  const peak = Math.max(1, ...values.map((value) => Math.abs(value)));
  const step = peak <= 2 ? 1 : peak <= 6 ? 2 : peak <= 12 ? 3 : 4;
  const top = Math.ceil(peak / step) * step;
  const band = plotWidth / weeks.length;
  const barWidth = Math.max(5, Math.min(15, band * 0.58));
  const xAt = (index: number) => pad.left + (index + 0.5) * band;
  const yAt = (value: number) => zeroY - (value / top) * (plotHeight / 2);
  const ticks = [top, 0, -top];
  const labelIndices = Array.from(new Set([0, 4, 8, 12, weeks.length - 1])).filter((index) => index >= 0 && index < weeks.length);
  const rangeStart = weeks[0].startDate;
  const rangeEnd = weeks[weeks.length - 1].endDate;

  return (
    <svg
      className="chart outlook-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Weekly temperature compared with normal, ${dateRange(rangeStart, rangeEnd)}`}
    >
      {ticks.map((tick) => {
        const y = yAt(tick);
        return (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke={tick === 0 ? 'rgba(255, 255, 255, 0.2)' : 'rgba(255, 255, 255, 0.07)'}
              strokeWidth={tick === 0 ? 1 : 1}
              strokeDasharray={tick === 0 ? undefined : '3 4'}
            />
            <text x={pad.left - 7} y={y + 3.5} textAnchor="end" className="chart-axis-text">
              {tick > 0 ? `+${tick}°` : tick < 0 ? `−${Math.abs(tick)}°` : '0°'}
            </text>
          </g>
        );
      })}
      {weeks.map((week, index) => {
        const value = values[index];
        const y = yAt(value);
        const barTop = Math.min(y, zeroY);
        const barHeight = Math.max(1.5, Math.abs(y - zeroY));
        const tone = toneOf(week.tempAnomaly);
        return (
          <rect
            key={week.startDate}
            x={xAt(index) - barWidth / 2}
            y={barTop}
            width={barWidth}
            height={barHeight}
            rx={barWidth / 2.4}
            fill={tone === 'warm' ? '#ffb85a' : tone === 'cold' ? '#82c8f5' : '#96a5ba'}
            opacity={tone === 'near' ? 0.6 : 0.95}
          >
            <title>
              {`${dateRange(week.startDate, week.endDate)}: ${deltaDeg(week.tempAnomaly, units)} vs normal`}
            </title>
          </rect>
        );
      })}
      {labelIndices.map((index) => (
        <text
          key={index}
          x={xAt(index)}
          y={height - 7}
          textAnchor={index === 0 ? 'start' : index === weeks.length - 1 ? 'end' : 'middle'}
          className="chart-axis-text"
        >
          {monthLabel(weeks[index].startDate)}
        </text>
      ))}
    </svg>
  );
}

interface LongRangeOutlookProps {
  data: ForecastData;
  units: Units;
}

export function LongRangeOutlook({ data, units }: LongRangeOutlookProps) {
  const [outlook, setOutlook] = useState<LongRangeData | null>(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const { place, localDate } = data;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setError('');
    setOutlook(null);
    fetchLongRangeOutlook(data, controller.signal)
      .then((value) => {
        if (!cancelled) setOutlook(value);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(
          reason instanceof Error && reason.message
            ? reason.message
            : 'The long-range outlook could not be loaded. Please try again.',
        );
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // The outlook depends on the place and its date, not on the selected model or sensor.
  }, [place.id, place.latitude, place.longitude, localDate, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !outlook) {
    return (
      <section className="panel outlook-panel">
        <div className="outlook-error" role="alert">
          <span>{error}</span>
          <button type="button" className="ghost-btn" onClick={() => setReloadKey((value) => value + 1)}>
            <RefreshCw size={14} /> Try again
          </button>
        </div>
      </section>
    );
  }

  if (!outlook) {
    return (
      <section className="panel outlook-panel">
        <div className="outlook-loading" aria-live="polite">
          <span className="spinner large" aria-hidden="true" />
          <span>Loading the long-range outlook…</span>
          <small>Six months of weekly and monthly data and a 45-day summary</small>
        </div>
      </section>
    );
  }

  const { summary, weeks, months, days } = outlook;
  const tone = toneOf(summary.tempAnomaly);
  const paragraphs = summaryParagraphs(summary, units);

  return (
    <div className="outlook-view">
      <p className="outlook-hint">Press Forecast again to go back to the 7 and 16-day outlook.</p>

      <section className="panel outlook-panel">
        <div className="panel-head">
          <div>
            <h2>45-day summary</h2>
            <p>
              {dateRange(summary.startDate, summary.endDate)} · next {summary.days} days
            </p>
          </div>
          {summary.confidence && (
            <span className={`outlook-confidence is-${summary.confidence.toLowerCase()}`}>
              {summary.confidence} confidence
            </span>
          )}
        </div>

        <div className="outlook-signal">
          <div className="outlook-signal-text">
            <strong>{signalTitle(summary.tempAnomaly)}</strong>
            <small>{memberLine(summary)}</small>
          </div>
          <div className={`outlook-signal-value tone-${tone}`}>
            <strong>{deltaUnit(summary.tempAnomaly, units)}</strong>
            <small>vs normal</small>
          </div>
        </div>

        <div className="outlook-stats">
          <div className="outlook-stat">
            <small>Average high</small>
            <strong>{tempText(summary.high, units)}°</strong>
            <span>Normal {tempText(summary.normalHigh, units)}°</span>
          </div>
          <div className="outlook-stat">
            <small>Average low</small>
            <strong>{tempText(summary.low, units)}°</strong>
            <span>Normal {tempText(summary.normalLow, units)}°</span>
          </div>
          <div className="outlook-stat">
            <small>Precipitation</small>
            <strong>{precipAmount(summary.precip, units)}</strong>
            <span>
              {summary.precipPct !== null ? `${Math.round(summary.precipPct)}% of normal` : 'total for 45 days'}
            </span>
          </div>
          <div className="outlook-stat">
            <small>Snowfall</small>
            <strong>{snowAmount(summary.snow, units)}</strong>
            <span>{summary.snow >= 0.5 ? 'total for 45 days' : 'little or none'}</span>
          </div>
        </div>

        {paragraphs.map((paragraph, index) => (
          <p className="outlook-text" key={index}>
            {paragraph}
          </p>
        ))}

        <p className="outlook-note">
          <Info size={13} />
          <span>
            Long-range forecasts show the likely trend, not exact daily weather. Confidence is highest
            for the first two weeks and lowers further out.
          </span>
        </p>
      </section>

      {days.length > 1 && (
        <section className="panel outlook-weeks-panel">
          <div className="panel-head">
            <div>
              <h2>Next 45 days, day by day</h2>
              <p>Daily high and low against the 10-year normal band</p>
            </div>
          </div>
          <DailyOutlookChart days={days} units={units} />
        </section>
      )}

      <section className="panel outlook-weeks-panel">
        <div className="panel-head">
          <div>
            <h2>Week by week</h2>
            <p>
              Next 6 months · {weeks.length} weeks against normal
            </p>
          </div>
          <div className="chart-legend">
            <span>
              <i className="dot warm" /> Warmer
            </span>
            <span>
              <i className="dot cold" /> Colder
            </span>
          </div>
        </div>

        <WeeklyAnomalyChart weeks={weeks} units={units} />

        <ul className="outlook-week-list">
          {weeks.map((week) => {
            const weekTone = toneOf(week.tempAnomaly);
            const label = week.index === 0 ? 'This week' : week.index === 1 ? 'Next week' : '';
            return (
              <li className="outlook-week" key={week.startDate}>
                <div className="ow-head">
                  <span className="ow-date">
                    <strong>{dateRange(week.startDate, week.endDate)}</strong>
                    {label && <small>{label}</small>}
                  </span>
                  <span className={`ow-chip tone-${weekTone}`}>
                    {deltaDeg(week.tempAnomaly, units)}
                    <small>vs normal</small>
                  </span>
                </div>
                <div className="ow-meta">
                  <span>
                    High <b>{tempText(week.high, units)}°</b>
                  </span>
                  <span>
                    Low <b>{tempText(week.low, units)}°</b>
                  </span>
                  <span>
                    <Droplets size={11} />
                    {precipAmount(week.precip, units)}
                    {week.precipPct !== null ? ` · ${Math.round(week.precipPct)}% of normal` : ''}
                  </span>
                  {week.snow >= 0.1 && (
                    <span>
                      <Snowflake size={11} />
                      {snowAmount(week.snow, units)}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <p className="outlook-note">
          <Info size={13} />
          <span>
            Highs and lows are weekly averages. The chip compares the week with the 10-year normal. Rain
            and snow are weekly totals from the seasonal forecast.
          </span>
        </p>
      </section>

      {months.length > 0 && (
        <section className="panel outlook-weeks-panel">
          <div className="panel-head">
            <div>
              <h2>Month by month</h2>
              <p>The next {months.length} months against the 10-year normal</p>
            </div>
          </div>
          <ul className="outlook-week-list">
            {months.map((m) => (
              <MonthRow key={m.startDate} month={m} units={units} />
            ))}
          </ul>
          <p className="outlook-note">
            <Info size={13} />
            <span>
              Beyond about 45 days the forecast shows only a leaning, never a specific day. Trust the
              difference between months more than the exact numbers. The percentages are the share of the
              50 forecast runs that land warmer or colder than normal.
            </span>
          </p>
        </section>
      )}
    </div>
  );
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function MonthRow({ month, units }: { month: OutlookMonth; units: Units }) {
  const tone = toneOf(month.tempAnomaly);
  const name = MONTH_NAMES[Number(month.startDate.slice(5, 7)) - 1] ?? '';
  const partial = month.days < 27;
  return (
    <li className="outlook-week">
      <div className="ow-head">
        <span className="ow-date">
          <strong>{name}</strong>
          {partial && <small>{dateRange(month.startDate, month.endDate)}</small>}
        </span>
        <span className={`ow-chip tone-${tone}`}>
          {deltaDeg(month.tempAnomaly, units)}
          <small>vs normal</small>
        </span>
      </div>
      <div className="ow-meta">
        <span>
          High <b>{tempText(month.high, units)}°</b>
        </span>
        <span>
          Low <b>{tempText(month.low, units)}°</b>
        </span>
        <span>
          <Droplets size={11} />
          {precipAmount(month.precip, units)}
          {month.precipPct !== null ? ` · ${Math.round(month.precipPct)}% of normal` : ''}
        </span>
        {month.snow >= 0.1 && (
          <span>
            <Snowflake size={11} />
            {snowAmount(month.snow, units)}
          </span>
        )}
      </div>
      {month.coldPct !== null && month.warmPct !== null && (
        <div className="ow-meta">
          <span>
            Colder than normal <b>{month.coldPct}%</b>
          </span>
          <span>
            Warmer than normal <b>{month.warmPct}%</b>
          </span>
        </div>
      )}
    </li>
  );
}

/** Daily high and low lines with the normal band behind them. */
function DailyOutlookChart({ days, units }: { days: OutlookDay[]; units: Units }) {
  const W = 360;
  const H = 190;
  const L = 34;
  const R = 10;
  const T = 12;
  const B = 24;
  const n = days.length;
  const conv = (c: number) => (units === 'imperial' ? (c * 9) / 5 + 32 : c);
  const vals = days.flatMap((d) => [d.high, d.low, d.normalHigh, d.normalLow]).map(conv);
  const lo = Math.min(...vals) - 1;
  const hi = Math.max(...vals) + 1;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const y = (v: number) => T + ((hi - conv(v)) / (hi - lo || 1)) * (H - T - B);
  const path = (get: (d: OutlookDay) => number) => days.map((d, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(get(d)).toFixed(1)}`).join(' ');
  const band =
    days.map((d, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(d.normalHigh).toFixed(1)}`).join(' ') +
    [...days].reverse().map((d, i) => ` L ${x(n - 1 - i).toFixed(1)} ${y(d.normalLow).toFixed(1)}`).join('') +
    ' Z';
  const grid = [0, 0.5, 1].map((f) => lo + (hi - lo) * f);
  const ticks = [0, Math.floor((n - 1) / 3), Math.floor(((n - 1) * 2) / 3), n - 1];
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily high and low for the next 45 days">
      {grid.map((g, i) => {
        const gy = T + ((hi - g) / (hi - lo || 1)) * (H - T - B);
        return (
          <g key={i}>
            <line x1={L} x2={W - R} y1={gy} y2={gy} stroke="rgba(255,255,255,0.075)" />
            <text x={L - 6} y={gy + 3.2} textAnchor="end" className="chart-axis-text">
              {Math.round(g)}°
            </text>
          </g>
        );
      })}
      <path d={band} fill="rgba(160,190,230,0.16)" />
      <path d={path((d) => d.high)} fill="none" stroke="#ffc56e" strokeWidth="2.2" strokeLinejoin="round" />
      <path d={path((d) => d.low)} fill="none" stroke="#82c8f5" strokeWidth="2.2" strokeLinejoin="round" />
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 7} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} className="chart-axis-text">
          {formatShortDate(days[i].date)}
        </text>
      ))}
    </svg>
  );
}
