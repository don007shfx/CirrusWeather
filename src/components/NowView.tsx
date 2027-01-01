import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Cloud,
  CloudDrizzle,
  CloudRain,
  Cloudy,
  Droplets,
  Eye,
  Flower2,
  Gauge,
  Layers,
  Leaf,
  Minus,
  Snowflake,
  Telescope,
  Sparkles,
  SunMedium,
  Target,
  Thermometer,
  TrendingUp,
  TriangleAlert,
  Wind,
} from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import { ALERT_COLOUR_HEX, ALERT_SYSTEM_LABEL } from '../lib/alerts';
import type { Extras } from '../lib/extras';
import { accuracyColor, aqiRating, pollenRating } from '../lib/extras';
import type { ForecastModel } from '../lib/models';
import {
  ceilingText,
  precipRateText,
  pressureText,
  pressureUnitLabel,
  snowDepthText,
  tempText,
  tempUnitLabel,
  visibilityText,
  windText,
  windUnitLabel,
} from '../lib/units';
import { formatDayLabel, formatHourLabel, uvLabel, weatherInfo, windDirection, type TimeFormat } from '../lib/weather';
import type { HistoryKey } from '../lib/history';
import { ConditionHistorySheet } from './ConditionHistorySheet';
import { Hero } from './Hero';
import { MilkyWaySheet } from './MilkyWaySheet';
import { MeteorSheet } from './MeteorSheet';
import { nextShowerSummary } from '../lib/meteors';
import { asteroidDistance, closestAsteroid, loadAsteroids } from '../lib/asteroids';
import { moonAltAz } from '../lib/sky';
import { placeCtx, tonightDate } from '../lib/milkyWaySummary';
import { milkyWaySummary, mwReopen, metReopen } from '../lib/milkyWaySummary';
import { loadGlow } from '../lib/lightPollution';
import { WeatherIcon } from './WeatherIcon';

interface NowViewProps {
  data: ForecastData;
  model: ForecastModel;
  units: Units;
  extras: Extras;
  onOpenModel: () => void;
  onSearch?: () => void;
  onLocate?: () => void;
  locating?: boolean;
  refreshing: boolean;
  timeFormat: TimeFormat;
  onToggleTimeFormat: () => void;
  simple: boolean;
}

type Trend = 'up' | 'down' | 'flat';

/** How far the hourly strip can move back or forward from the current hour. */
const HOUR_MAX_OFFSET = 72;

/** Width of one strip cell plus the gap, in pixels. */
function stripStep(element: HTMLDivElement): number {
  const first = element.children[0] as HTMLElement | undefined;
  const second = element.children[1] as HTMLElement | undefined;
  if (first && second) {
    const width = second.offsetLeft - first.offsetLeft;
    if (width > 0) return width;
  }
  return 72;
}

function numberOrDash(value: number | null | undefined, digits = 0): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '–';
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value));
}

function trendOf(current: number | null | undefined, earlier: number | null | undefined, threshold: number): Trend {
  if (
    typeof current !== 'number' ||
    !Number.isFinite(current) ||
    typeof earlier !== 'number' ||
    !Number.isFinite(earlier)
  ) {
    return 'flat';
  }
  const delta = current - earlier;
  if (delta > threshold) return 'up';
  if (delta < -threshold) return 'down';
  return 'flat';
}

function trendWord(trend: Trend): string {
  if (trend === 'up') return 'Rising';
  if (trend === 'down') return 'Falling';
  return 'Steady';
}

function dewPointLabel(celsius: number | null | undefined): string {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return 'Unavailable';
  if (celsius <= 10) return 'Dry air';
  if (celsius <= 15) return 'Comfortable';
  if (celsius <= 20) return 'Slightly humid';
  if (celsius <= 24) return 'Humid';
  return 'Very humid';
}

function visibilityLabel(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return 'Unavailable';
  if (meters >= 16000) return 'Excellent visibility';
  if (meters >= 8000) return 'Good visibility';
  if (meters >= 4000) return 'Moderate visibility';
  if (meters >= 1000) return 'Poor visibility';
  return 'Very poor visibility';
}

function TrendIcon({ trend }: { trend: Trend }) {
  if (trend === 'up') return <ArrowUp className="trend-icon trend-up" size={15} strokeWidth={2.6} aria-label="rising" />;
  if (trend === 'down') return <ArrowDown className="trend-icon trend-down" size={15} strokeWidth={2.6} aria-label="falling" />;
  return <Minus className="trend-icon trend-flat" size={15} strokeWidth={2.6} aria-label="steady" />;
}

interface StatItem {
  icon: typeof Wind;
  label: string;
  value: ReactNode;
  sub: ReactNode;
  tint: string;
  valueClass?: string;
  /** Extra card class, used to shade the weather alert tile. */
  cardClass?: string;
  /** Which history graph the tile opens. */
  historyKey?: HistoryKey;
}

/** Cloud ceiling at the nearest airport that reports cloud layers. */
function cloudCeilingStat(ceiling: Extras['ceiling'], units: Units): StatItem {
  if (!ceiling) {
    return {
      icon: Cloudy,
      label: 'Cloud ceiling',
      historyKey: 'ceiling',
      value: '–',
      sub: 'Nearest airport report',
      tint: '#cbd8e8',
    };
  }
  const hasCeiling = ceiling.ceilingM != null;
  return {
    icon: Cloudy,
    label: 'Cloud ceiling',
      historyKey: 'ceiling',
    value: hasCeiling ? ceilingText(ceiling.ceilingM, units) : 'No ceiling',
    valueClass: hasCeiling ? undefined : 'stat-value--phrase',
    sub: `${ceiling.sky} · ${ceiling.stationId} ${Math.round(ceiling.distanceKm)} km`,
    tint: '#cbd8e8',
  };
}

/** Highest active weather alert, shaded by stage colour for the place's alert system. */
function weatherAlertStat(info: Extras['alerts']): StatItem {
  const icon = TriangleAlert;
  if (!info) {
    return {
      icon,
      label: 'Weather alerts',
      historyKey: 'alerts',
      value: '–',
      valueClass: 'stat-value--alert',
      sub: 'Unavailable',
      tint: '#ffb07a',
    };
  }
  if (!info.system) {
    return {
      icon,
      label: 'Weather alerts',
      historyKey: 'alerts',
      value: 'Not covered',
      valueClass: 'stat-value--alert',
      sub: 'Canada and US only',
      tint: '#96a5ba',
    };
  }
  const system = ALERT_SYSTEM_LABEL[info.system];
  const top = info.top;
  if (!top) {
    return {
      icon,
      label: 'Weather alerts',
      historyKey: 'alerts',
      value: 'None',
      valueClass: 'stat-value--alert',
      sub: `No active alerts · ${system}`,
      tint: '#8fe3c8',
    };
  }
  const count = info.alerts.length;
  const more = count > 1 ? ` +${count - 1} more` : '';
  const detail = top.impact
    ? `${system} · ${top.impact} impact`
    : `${system} · ${count} alert${count === 1 ? '' : 's'}`;
  return {
    icon,
    label: 'Weather alerts',
      historyKey: 'alerts',
    value: top.levelLabel,
    valueClass: 'stat-value--alert',
    cardClass: `stat-card--alert tone-${top.colour}`,
    tint: ALERT_COLOUR_HEX[top.colour],
    sub: (
      <>
        <span>{top.title}{more}</span>
        <span className="stat-sub-tiny">{detail}</span>
      </>
    ),
  };
}

const STRIP_STRIDE = 72;
const STRIP_PAD = 10;
const GRAPH_H = 100;

function accumText(rainMm: number, snowCm: number, units: Units): string {
  if (snowCm >= 0.05) {
    return units === 'imperial' ? `${(snowCm / 2.54).toFixed(1)} in` : `${snowCm.toFixed(1)} cm`;
  }
  if (rainMm >= 0.05) {
    return units === 'imperial' ? `${(rainMm / 25.4).toFixed(2)} in` : `${rainMm.toFixed(1)} mm`;
  }
  return '';
}

function TempGraph({ temps, nowIndex, units }: { temps: Array<number | null>; nowIndex: number; units: Units }) {
  const n = temps.length;
  if (n < 2) return null;
  const vals: number[] = [];
  let last = temps.find((t): t is number => typeof t === 'number' && Number.isFinite(t)) ?? 0;
  for (const t of temps) {
    if (typeof t === 'number' && Number.isFinite(t)) last = t;
    vals.push(last);
  }
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const top = 26;
  const bottom = 14;
  const xs = vals.map((_, i) => STRIP_PAD + i * STRIP_STRIDE + 35);
  const ys = vals.map((v) => top + (1 - (v - min) / span) * (GRAPH_H - top - bottom));
  let d = `M ${xs[0]} ${ys[0].toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = i > 0 ? i - 1 : i;
    const p3 = i + 2 < n ? i + 2 : i + 1;
    const lo = Math.min(ys[i], ys[i + 1]);
    const hi = Math.max(ys[i], ys[i + 1]);
    const c1y = Math.min(hi, Math.max(lo, ys[i] + (ys[i + 1] - ys[p0]) / 6));
    const c2y = Math.min(hi, Math.max(lo, ys[i + 1] - (ys[p3] - ys[i]) / 6));
    const c1x = xs[i] + (xs[i + 1] - xs[i]) / 3;
    const c2x = xs[i + 1] - (xs[i + 1] - xs[i]) / 3;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${xs[i + 1]} ${ys[i + 1].toFixed(1)}`;
  }
  const width = STRIP_PAD * 2 + n * STRIP_STRIDE;
  const area = `${d} L ${xs[n - 1]} ${GRAPH_H} L ${xs[0]} ${GRAPH_H} Z`;
  return (
    <svg
      className="strip-graph"
      width={width}
      height={GRAPH_H}
      viewBox={`0 0 ${width} ${GRAPH_H}`}
      role="img"
      aria-label={`Temperature curve, ${tempText(min, units)} to ${tempText(max, units)} degrees`}
    >
      <defs>
        <linearGradient id="gfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#gfill)" stroke="none" />
      {nowIndex >= 0 && nowIndex < n && (
        <line className="g-now" x1={xs[nowIndex]} x2={xs[nowIndex]} y1={0} y2={GRAPH_H} />
      )}
      <path className="g-line" d={d} />
      {vals.map((v, i) => (
        <g key={i}>
          <circle className="g-dot" cx={xs[i]} cy={ys[i]} r={3} />
          <text className="g-label" x={xs[i]} y={ys[i] - 9}>
            {tempText(v, units)}°
          </text>
        </g>
      ))}
    </svg>
  );
}

export function NowView({
  data,
  model,
  units,
  extras,
  onOpenModel,
  onSearch,
  onLocate,
  locating,
  refreshing,
  timeFormat,
  onToggleTimeFormat,
  simple,
}: NowViewProps) {
  // First visible hour relative to the current hour (0 = Today).
  const [hourOffset, setHourOffset] = useState(0);
  const [historyStat, setHistoryStat] = useState<StatItem | null>(null);
  const [mwOpen, setMwOpen] = useState(() => mwReopen.v);
  const [metOpen, setMetOpen] = useState(() => metReopen.v);
  const [tilesSlot, setTilesSlot] = useState<HTMLElement | null>(null);
  // Sky darkness is read from cache; load it quietly so the tile and the sheet agree.
  const [glowTick, setGlowTick] = useState(0);
  useEffect(() => {
    let live = true;
    loadGlow(data.place.latitude, data.place.longitude)
      .then(() => live && setGlowTick((n) => n + 1))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [data.place.latitude, data.place.longitude]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mw = useMemo(() => milkyWaySummary(data, timeFormat), [data, timeFormat, glowTick]);
  const met = useMemo(() => {
    const ctx = placeCtx(data);
    return nextShowerSummary(tonightDate(data), ctx, false, (e) => moonAltAz(e, ctx.lat, ctx.lon).altitude);
  }, [data]);
  const [rockLine, setRockLine] = useState('');
  useEffect(() => {
    let live = true;
    loadAsteroids().then((l) => {
      const a = closestAsteroid(l);
      if (live) setRockLine(a ? `Asteroid ${a.name}: ${asteroidDistance(a, false).split(' (')[0]}` : '');
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const closeHistory = useCallback(() => setHistoryStat(null), []);
  const [atStart, setAtStart] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const hourStripRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef(0);

  const { hourly } = data;
  const current = Math.min(data.currentHourIndex, hourly.time.length - 1);
  const firstIndex = Math.max(0, current - HOUR_MAX_OFFSET);
  const lastIndex = Math.min(hourly.time.length - 1, current + HOUR_MAX_OFFSET);
  const baseIndex = Math.max(0, current - firstIndex);
  const minOffset = firstIndex - current;
  const maxOffset = lastIndex - current;

  const dailyByDate = new Map<string, { high: number | null; low: number | null }>();
  data.daily.time.forEach((date, index) => {
    const high = data.daily.temperature_2m_max[index];
    const low = data.daily.temperature_2m_min[index];
    dailyByDate.set(date, {
      high: typeof high === 'number' && Number.isFinite(high) ? high : null,
      low: typeof low === 'number' && Number.isFinite(low) ? low : null,
    });
  });

  const strip = Array.from({ length: Math.max(0, lastIndex - firstIndex + 1) }, (_, offset) => {
    const i = firstIndex + offset;
    const time = hourly.time[i] ?? '';
    const date = time.slice(0, 10);
    const day = dailyByDate.get(date);
    const temp = hourly.temperature_2m[i] ?? null;
    return {
      i,
      time,
      date,
      code: hourly.weather_code[i] ?? 3,
      isDay: hourly.is_day[i] === 1,
      temp,
      precip: hourly.precipitation_probability[i] ?? 0,
      wind: hourly.wind_speed_10m[i] ?? null,
      windDir: hourly.wind_direction_10m[i] ?? null,
      rainMm: hourly.precipitation?.[i] ?? 0,
      snowCm: hourly.snowfall?.[i] ?? 0,
      high: day?.high ?? temp,
      low: day?.low ?? temp,
      showDay: offset === 0 || time.slice(11, 16) === '00:00',
    };
  });

  // Start with the current hour at the left edge when the place changes.
  useLayoutEffect(() => {
    const element = hourStripRef.current;
    if (!element) return;
    element.scrollLeft = baseIndex * stripStep(element);
    setHourOffset(0);
  }, [data.place.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track the scroll position so the Past / Today / Future buttons follow a swipe.
  useEffect(() => {
    const element = hourStripRef.current;
    if (!element) return;
    const update = () => {
      scrollFrameRef.current = 0;
      const step = stripStep(element);
      const max = Math.max(0, element.scrollWidth - element.clientWidth);
      const index = Math.round(element.scrollLeft / step);
      setHourOffset(Math.min(maxOffset, Math.max(minOffset, index - baseIndex)));
      setAtStart(element.scrollLeft <= 4);
      setAtEnd(max <= 0 || element.scrollLeft >= max - 4);
    };
    const onScroll = () => {
      if (scrollFrameRef.current) return;
      scrollFrameRef.current = window.requestAnimationFrame(update);
    };
    update();
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      element.removeEventListener('scroll', onScroll);
      if (scrollFrameRef.current) window.cancelAnimationFrame(scrollFrameRef.current);
    };
  }, [baseIndex, minOffset, maxOffset, data.place.id]);

  const scrollToOffset = (nextOffset: number) => {
    const element = hourStripRef.current;
    if (!element) return;
    const step = stripStep(element);
    const max = Math.max(0, element.scrollWidth - element.clientWidth);
    const left = Math.max(0, Math.min(max, (baseIndex + nextOffset) * step));
    element.scrollTo({ left, behavior: 'smooth' });
  };

  const current24MaxRain = (() => {
    const values = hourly.precipitation_probability
      .slice(current, current + 24)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    return values.length ? Math.max(...values) : null;
  })();

  const windSpeed = hourly.wind_speed_10m[current];
  const windDir = hourly.wind_direction_10m[current];
  const gusts = hourly.wind_gusts_10m[current];
  const humidity = hourly.relative_humidity_2m[current];
  const humidityEarlier = hourly.relative_humidity_2m[current - 3];
  const uv = hourly.uv_index[current];
  const pressure = hourly.pressure_msl[current];
  const pressureEarlier = hourly.pressure_msl[current - 3];
  const clouds = hourly.cloud_cover[current];
  const snowDepth = hourly.snow_depth?.[current];
  const dewPoint = hourly.dew_point_2m?.[current];
  const visibility = hourly.visibility?.[current];
  const precipRate = hourly.precipitation?.[current];
  const snowfall = hourly.snowfall?.[current];
  const snowRateMm = typeof snowfall === 'number' && Number.isFinite(snowfall) ? snowfall * 10 : null;

  const humidityTrend = trendOf(humidity, humidityEarlier, 1);
  const pressureTrend = trendOf(pressure, pressureEarlier, 0.5);

  const air = extras.air;
  const aurora = extras.aurora;
  const accuracy = extras.accuracy;
  const accuracy24 = accuracy && accuracy.last24 != null ? `${accuracy.last24}%` : '–';
  const accuracy7 = accuracy && accuracy.last7 != null ? `${accuracy.last7}%` : '–';
  const accuracy24Color = accuracyColor(accuracy?.last24);
  const accuracy7Color = accuracyColor(accuracy?.last7);
  const pollen = air?.pollen ?? null;
  const hasSnow = typeof snowDepth === 'number' && Number.isFinite(snowDepth) && snowDepth > 0.005;

  const stats: StatItem[] = [
    {
      icon: Wind,
      label: 'Wind',
      historyKey: 'wind',
      value: `${windText(windSpeed, units)} ${windUnitLabel(units)}`,
      sub: `${windDirection(windDir)} · Gusts ${windText(gusts, units)} ${windUnitLabel(units)}`,
      tint: '#8fd8ff',
    },
    {
      icon: Droplets,
      label: 'Humidity',
      historyKey: 'humidity',
      value: (
        <>
          {typeof humidity === 'number' ? `${Math.round(humidity)}%` : '–'}
          <TrendIcon trend={humidityTrend} />
        </>
      ),
      sub: `${trendWord(humidityTrend)} · last 3 h`,
      tint: '#7cc4ff',
    },
    {
      icon: Thermometer,
      label: 'Dew point',
      historyKey: 'dew',
      value: `${tempText(dewPoint, units)}°`,
      sub: `${dewPointLabel(dewPoint)} · right now`,
      tint: '#7fe0c4',
    },
    {
      icon: CloudRain,
      label: 'Rain chance',
      historyKey: 'rainChance',
      value: `${numberOrDash(current24MaxRain)}%`,
      sub: 'Highest in next 24 h',
      tint: '#93d8fb',
    },
    {
      icon: CloudDrizzle,
      label: 'Precipitation',
      historyKey: 'precip',
      value: precipRateText(precipRate, units),
      sub: `Snow ${precipRateText(snowRateMm, units)}`,
      tint: '#7cc9f5',
    },
    {
      icon: Cloud,
      label: 'Cloud cover',
      historyKey: 'cloud',
      value: `${numberOrDash(clouds)}%`,
      sub: 'Right now',
      tint: '#cbd8e8',
    },
    {
      icon: SunMedium,
      label: 'UV index',
      historyKey: 'uv',
      value: numberOrDash(uv, 1),
      sub: uvLabel(uv),
      tint: '#ffd071',
    },
    {
      icon: Eye,
      label: 'Visibility',
      historyKey: 'visibility',
      value: visibilityText(visibility, units),
      sub: visibilityLabel(visibility),
      tint: '#a8d4ff',
    },
    {
      icon: Gauge,
      label: 'Pressure',
      historyKey: 'pressure',
      value: (
        <>
          {pressureText(pressure, units)}
          <TrendIcon trend={pressureTrend} />
        </>
      ),
      sub: `${pressureUnitLabel(units)} · ${trendWord(pressureTrend).toLowerCase()}`,
      tint: '#c0b4ff',
    },
    {
      icon: Leaf,
      label: 'Air quality',
      historyKey: 'aqi',
      value: air && air.usAqi != null ? String(air.usAqi) : '–',
      sub: air && air.usAqi != null ? `US AQI · ${aqiRating(air.usAqi)}` : 'US AQI · unavailable',
      tint: '#9be08a',
    },
    {
      icon: Flower2,
      label: 'Pollen',
      historyKey: 'pollen',
      value: numberOrDash(pollen),
      sub: pollen != null ? `${pollenRating(pollen)} · grains/m³` : 'Not available here',
      tint: '#ffb7d5',
    },
    {
      icon: Snowflake,
      label: 'Estimated snow pack',
      historyKey: 'snow',
      value: snowDepthText(snowDepth, units),
      sub: typeof snowDepth === 'number' && Number.isFinite(snowDepth)
        ? hasSnow
          ? 'Model snow depth'
          : 'No snow on ground'
        : 'Unavailable',
      tint: '#bfe6ff',
    },
    {
      icon: Sparkles,
      label: 'Aurora forecast',
      historyKey: 'aurora',
      cardClass: 'stat-card--aurora',
      value: aurora ? `Kp ${aurora.forecastKp.toFixed(1)}` : '–',
      sub: aurora ? `${aurora.activity} · ${aurora.chance}` : 'Unavailable',
      tint: '#b49cff',
    },
    cloudCeilingStat(extras.ceiling, units),
    weatherAlertStat(extras.alerts),
    {
      icon: Target,
      label: 'Model accuracy',
      historyKey: 'accuracy',
      value: (
        <>
          <span className="stat-model-name">{model.name}</span>
          <span>{accuracy24}</span>
        </>
      ),
      valueClass: 'stat-value--model',
      sub: (
        <>
          <span>Accuracy over last 24 h</span>
          <span className="stat-sub-tiny">{accuracy7} accuracy over last 7 days</span>
        </>
      ),
      tint: '#ffc56e',
    },
  ];

  return (
    <div className="tab-view now-view">
      <Hero
        data={data}
        units={units}
        lastYear={extras.lastYear}
        records={extras.records}
        timeFormat={timeFormat}
        onToggleTimeFormat={onToggleTimeFormat}
        simple={simple}
        milkyWay={mw.window ? { line: mw.window, onOpen: () => setMwOpen(true) } : null}
        tilesSlot={tilesSlot}
      />

      <section className="panel hourly-panel">
        <div className="hourly-head">
          <h2>72 hours</h2>
          <div className="hour-range" role="group" aria-label="72 hour forecast range">
            <button
              type="button"
              className={hourOffset < 0 ? 'is-active' : ''}
              aria-pressed={hourOffset < 0}
              disabled={atStart || hourOffset <= minOffset}
              onClick={() => scrollToOffset(Math.max(minOffset, hourOffset - 1))}
              aria-label="Past: one hour back"
            >
              Past
            </button>
            <button
              type="button"
              className={hourOffset === 0 ? 'is-active' : ''}
              aria-pressed={hourOffset === 0}
              onClick={() => scrollToOffset(0)}
            >
              Now
            </button>
            <button
              type="button"
              className={hourOffset > 0 ? 'is-active' : ''}
              aria-pressed={hourOffset > 0}
              disabled={atEnd || hourOffset >= maxOffset}
              onClick={() => scrollToOffset(Math.min(maxOffset, hourOffset + 1))}
              aria-label="Future: one hour forward"
            >
              Future
            </button>
          </div>
          <span className="tiny-tag">{tempUnitLabel(units)}</span>
        </div>
        <div className="hour-strip" role="list" aria-label="72 hour forecast" ref={hourStripRef}>
          {strip.map((item) => {
            const info = weatherInfo(item.code);
            const isNow = item.i === current;
            return (
              <div
                className={`strip-item ${isNow ? 'is-now' : ''} ${item.i < current ? 'is-past' : ''}`}
                key={item.i}
                role="listitem"
                aria-label={`${formatDayLabel(item.date, data.localDate)} ${formatHourLabel(item.time, timeFormat)}: ${info.label}, ${tempText(item.temp, units)} degrees, high ${tempText(item.high, units)} degrees, low ${tempText(item.low, units)} degrees, rain chance ${Math.round(item.precip)} percent`}
              >
                <span className="strip-day">{item.showDay || item.i === current + hourOffset ? formatDayLabel(item.date, data.localDate) : ''}</span>
                <span className="strip-time">{isNow ? 'Now' : formatHourLabel(item.time, timeFormat)}</span>
                <WeatherIcon symbol={info.symbol} isDay={item.isDay} size={38} />
                <span className="strip-temp">{tempText(item.temp, units)}°</span>
                <span className="strip-hilo">
                  <small>H</small>
                  {tempText(item.high, units)}° <small>L</small>
                  {tempText(item.low, units)}°
                </span>
                <span className="strip-wind">
                  <Wind size={10} />
                  {windText(item.wind, units) || 0} {typeof item.windDir === 'number' ? windDirection(item.windDir) : ''}
                </span>
                <span className={`strip-rain ${item.precip >= 1 ? '' : 'is-empty'}`}>
                  <Droplets size={11} />
                  {`${Math.round(item.precip)} %`}
                </span>
                {(() => {
                  const acc = accumText(item.rainMm, item.snowCm, units);
                  return <span className={`strip-accum ${acc ? '' : 'is-empty'}`}>{acc || (units === 'imperial' ? '0 in' : '0 mm')}</span>;
                })()}
              </div>
            );
          })}
          <TempGraph temps={strip.map((x) => x.temp)} nowIndex={current - firstIndex} units={units} />
        </div>

      </section>

      <button className="model-row" onClick={onOpenModel}>
        <span className="model-row-icon">
          <Layers size={19} />
        </span>
        <span className="model-row-text">
          <small>Forecast model</small>
          <span className="model-row-head">
            <strong>
              {model.name}
              {refreshing && <i className="inline-spinner" aria-label="Updating forecast" />}
            </strong>
            <span
              className="forecast-model-tally model-row-tally"
              aria-label={`Accuracy over last 24 hours ${accuracy24}, over last 7 days ${accuracy7}`}
            >
              <span>
                24 h <b style={{ color: accuracy24Color }}>{accuracy24}</b>
              </span>
              <span>
                7 days <b style={{ color: accuracy7Color }}>{accuracy7}</b>
              </span>
            </span>
          </span>
        </span>
        <span className="model-row-meta">
          <span className="tiny-tag">{model.coverage}</span>
          <span className="change-label">
            Change <ChevronRight size={15} />
          </span>
        </span>
      </button>

      <section className="conditions-section">
        <div className="section-heading">
          <h2>Conditions</h2>
          <p>Right now</p>
        </div>
        <div className="stat-grid">
          {stats.flatMap((stat) => {
            const Icon = stat.icon;
            const card = (
              <button
                type="button"
                className={stat.cardClass ? `stat-card stat-card--tap ${stat.cardClass}` : 'stat-card stat-card--tap'}
                key={stat.label}
                onClick={() => setHistoryStat(stat)}
                aria-label={`${stat.label}: open history graph`}
              >
                <span className="stat-icon" style={{ color: stat.tint, background: `${stat.tint}1c` }}>
                  <Icon size={17} />
                </span>
                <TrendingUp className="stat-more" size={13} aria-hidden="true" />
                <span className="stat-label">{stat.label}</span>
                <strong className={`stat-value ${stat.valueClass ?? ''}`}>{stat.value}</strong>
                <span className="stat-sub">{stat.sub}</span>
              </button>
            );
            if (stat.label !== 'Estimated snow pack') return [card];
            return [
              card,
              <div key="hero-tiles-slot" className="hero-tiles-slot" ref={setTilesSlot} />,
              <div key="sky-tiles" className="sky-tiles">
              <button
                type="button"
                className="stat-card stat-card--tap mw-tile mw-tile--photo mw-tile--half"
                key="milky-way-core"
                onClick={() => setMwOpen(true)}
                aria-haspopup="dialog"
                aria-label={`Milky Way core: ${mw.value}. ${mw.sub}. Open planner`}
              >
                <span className="stat-icon" style={{ color: '#ffb9a3', background: '#ffb9a31c' }}>
                  <Telescope size={17} />
                </span>
                <ChevronRight className="stat-more" size={15} aria-hidden="true" />
                <span className="stat-label">Milky Way core</span>
                <strong className="stat-value">{mw.value}</strong>
                <span className="stat-sub">{mw.sub}</span>
              </button>
                <button
                  type="button"
                  className="stat-card stat-card--tap mw-tile mw-tile--half met-tile"
                  onClick={() => setMetOpen(true)}
                  aria-haspopup="dialog"
                  aria-label={`Asteroids and meteors: ${met.value}. ${met.sub}. ${rockLine}. Open`}
                >
                  <span className="stat-icon" style={{ color: '#bfe6ff', background: '#bfe6ff1c' }}>
                    <Sparkles size={17} />
                  </span>
                  <ChevronRight className="stat-more" size={15} aria-hidden="true" />
                  <span className="stat-label">Asteroids &amp; Meteors</span>
                  <strong className="stat-value">{met.value}</strong>
                  <span className="stat-sub">{met.sub}</span>
                  {rockLine && <span className="stat-sub">{rockLine}</span>}
                </button>
              </div>,
            ];
          })}
        </div>
      </section>

      <MilkyWaySheet
        open={mwOpen}
        data={data}
        timeFormat={timeFormat}
        units={units}
        onClose={() => {
          // The place search sits on top of this page: its back press must not close the page too.
          if (document.querySelector('.search-overlay')) return;
          mwReopen.v = false;
          setMwOpen(false);
        }}
        onSearch={() => { mwReopen.v = true; onSearch?.(); }}
        onLocate={() => { mwReopen.v = true; onLocate?.(); }}
        locating={locating}
      />

      <MeteorSheet
        open={metOpen}
        data={data}
        timeFormat={timeFormat}
        units={units}
        onClose={() => {
          if (document.querySelector('.search-overlay')) return;
          metReopen.v = false;
          setMetOpen(false);
        }}
        onSearch={() => { metReopen.v = true; onSearch?.(); }}
        onLocate={() => { metReopen.v = true; onLocate?.(); }}
        locating={locating}
      />

      <ConditionHistorySheet
        keyId={historyStat?.historyKey ?? null}
        title={historyStat?.label ?? ''}
        tint={historyStat?.tint ?? '#ffc56e'}
        icon={historyStat ? <historyStat.icon size={18} /> : null}
        place={data.place}
        modelId={model.id}
        units={units}
        timeFormat={timeFormat}
        alerts={extras.alerts}
        onClose={closeHistory}
      />

      <p className="data-credit">
        Forecast, air quality &amp; history from Open-Meteo · Aurora from NOAA SWPC · Alerts from NWS &amp; ECCC · Ceiling from airport METARs · Radar from RainViewer · Night lights from NASA GIBS / Black Marble · Places © OpenStreetMap contributors
      </p>
    </div>
  );
}
