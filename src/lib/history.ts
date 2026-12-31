/*
 * History for the Conditions tiles: what each reading did over the last
 * 72 hours, 7, 14 and 30 days. Everything is fetched once per tile and place
 * (30 days, hourly) and then cut to the range the person picks.
 *
 * Sources: Open-Meteo forecast API (past days, same model as the app), the
 * Open-Meteo air-quality API, Open-Meteo previous-runs API (model accuracy)
 * and NOAA SWPC (planetary K index, about 7 days).
 */

import type { Place, Units } from './api';
import type { ModelId } from './models';
import { convertPrecip, convertPressure, convertTemp, convertWind } from './units';

export type HistoryKey =
  | 'wind'
  | 'humidity'
  | 'dew'
  | 'rainChance'
  | 'precip'
  | 'cloud'
  | 'uv'
  | 'visibility'
  | 'pressure'
  | 'aqi'
  | 'pollen'
  | 'snow'
  | 'aurora'
  | 'ceiling'
  | 'alerts'
  | 'accuracy';

export type HistoryRange = '72h' | '7d' | '14d' | '30d';

export const HISTORY_RANGES: Array<{
  id: HistoryRange;
  label: string;
  hours: number;
  bucketHours: number;
  /** Hours of forecast predicted after now (dashed). */
  futureHours: number;
  /** Hours of that forecast shown before the person swipes for the rest. */
  showHours: number;
}> = [
  { id: '72h', label: '72 hrs', hours: 72, bucketHours: 1, futureHours: 72, showHours: 24 },
  { id: '7d', label: '7 days', hours: 168, bucketHours: 2, futureHours: 120, showHours: 24 },
  { id: '14d', label: '14 days', hours: 336, bucketHours: 4, futureHours: 168, showHours: 72 },
  { id: '30d', label: '30 days', hours: 720, bucketHours: 8, futureHours: 336, showHours: 168 },
];

/** One point on a time axis: t is UTC milliseconds. */
export interface HistoryPoint {
  t: number;
  v: number | null;
}

export interface HistorySeries {
  id: string;
  label: string;
  /** Line or bar colour. */
  color: string;
  kind: 'line' | 'bar';
  /** How points are combined when a range groups hours together. */
  combine: 'mean' | 'sum' | 'max';
  points: HistoryPoint[];
}

export interface HistoryData {
  series: HistorySeries[];
  /** Local time zone offset of the place in seconds, for axis labels. */
  utcOffsetSeconds: number;
  /** Plain-words note shown under the chart. */
  note?: string;
  /** Hours of data really available when it is less than 30 days. */
  availableHours?: number;
}

export interface HistoryRequest {
  key: HistoryKey;
  place: Place;
  modelId: ModelId;
  units: Units;
  /** Tile unit text, used for axis labels and the readout. */
  signal?: AbortSignal;
}

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const PREVIOUS = 'https://previous-runs-api.open-meteo.com/v1/forecast';

const cache = new Map<string, { at: number; data: HistoryData }>();
const TTL = 10 * 60 * 1000;

type Raw = { utc_offset_seconds?: number; hourly?: Record<string, Array<number | string | null> | undefined> };

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Turn one hourly column into points. Open-Meteo local times become UTC. */
function column(raw: Raw, field: string, map: (value: number) => number = (v) => v): HistoryPoint[] {
  const times = (raw.hourly?.time ?? []) as string[];
  const values = raw.hourly?.[field] ?? [];
  const offset = (raw.utc_offset_seconds ?? 0) * 1000;
  const out: HistoryPoint[] = [];
  for (let i = 0; i < times.length; i += 1) {
    const t = Date.parse(`${times[i]}Z`) - offset;
    if (!Number.isFinite(t)) continue;
    const value = numberOrNull(values[i]);
    out.push({ t, v: value === null ? null : map(value) });
  }
  return out;
}

async function getJson(url: string, signal?: AbortSignal): Promise<Raw | null> {
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  return (await response.json()) as Raw;
}

async function openMeteo(
  place: Place,
  modelId: ModelId,
  fields: string[],
  signal?: AbortSignal,
): Promise<Raw> {
  const base = {
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    hourly: fields.join(','),
    past_days: '30',
    forecast_days: '14',
    timezone: 'auto',
  };
  const withModel = new URLSearchParams({ ...base, models: modelId });
  let raw = await getJson(`${FORECAST}?${withModel.toString()}`, signal);
  if (!raw?.hourly?.time?.length) {
    raw = await getJson(`${FORECAST}?${new URLSearchParams(base).toString()}`, signal);
  }
  if (!raw?.hourly?.time?.length) throw new Error('No history is available for this place.');
  return raw;
}

function airQuality(place: Place, fields: string[], signal?: AbortSignal): Promise<Raw | null> {
  const params = new URLSearchParams({
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    hourly: fields.join(','),
    past_days: '30',
    forecast_days: '7',
    timezone: 'auto',
  });
  return getJson(`${AIR}?${params.toString()}`, signal);
}

const POLLEN_FIELDS = ['grass_pollen', 'birch_pollen', 'alder_pollen', 'olive_pollen', 'mugwort_pollen', 'ragweed_pollen'];

function sumColumns(raw: Raw, fields: string[]): HistoryPoint[] {
  const columns = fields.map((field) => column(raw, field));
  const base = columns[0] ?? [];
  return base.map((point, i) => {
    let total = 0;
    let count = 0;
    for (const col of columns) {
      const v = col[i]?.v;
      if (typeof v === 'number') {
        total += v;
        count += 1;
      }
    }
    return { t: point.t, v: count ? total : null };
  });
}

/** Accuracy score used by the Model accuracy tile: 100 minus 10 per °C of error. */
function accuracyScore(errorC: number): number {
  return Math.min(100, Math.max(0, 100 - errorC * 10));
}

async function loadHistory(request: HistoryRequest): Promise<HistoryData> {
  const { key, place, modelId, units, signal } = request;
  const sec = (raw: Raw) => raw.utc_offset_seconds ?? 0;

  switch (key) {
    case 'wind': {
      const raw = await openMeteo(place, modelId, ['wind_speed_10m', 'wind_gusts_10m'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [
          { id: 'gust', label: 'Gusts', color: '#ff9f4a', kind: 'line', combine: 'max', points: column(raw, 'wind_gusts_10m', (v) => convertWind(v, units)) },
          { id: 'wind', label: 'Wind', color: '#4fd6ff', kind: 'line', combine: 'mean', points: column(raw, 'wind_speed_10m', (v) => convertWind(v, units)) },
        ],
      };
    }
    case 'humidity': {
      const raw = await openMeteo(place, modelId, ['relative_humidity_2m'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'rh', label: 'Humidity', color: '#7cc4ff', kind: 'line', combine: 'mean', points: column(raw, 'relative_humidity_2m') }],
      };
    }
    case 'dew': {
      const raw = await openMeteo(place, modelId, ['dew_point_2m', 'temperature_2m'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [
          { id: 'temp', label: 'Temperature', color: '#ffc56e', kind: 'line', combine: 'mean', points: column(raw, 'temperature_2m', (v) => convertTemp(v, units)) },
          { id: 'dew', label: 'Dew point', color: '#7fe0c4', kind: 'line', combine: 'mean', points: column(raw, 'dew_point_2m', (v) => convertTemp(v, units)) },
        ],
      };
    }
    case 'rainChance': {
      const raw = await openMeteo(place, modelId, ['precipitation_probability'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'pop', label: 'Rain chance', color: '#93d8fb', kind: 'line', combine: 'mean', points: column(raw, 'precipitation_probability') }],
        note: 'Rain chance is what the model forecast for each hour.',
      };
    }
    case 'precip': {
      const raw = await openMeteo(place, modelId, ['precipitation', 'snowfall'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [
          { id: 'rain', label: 'Precipitation', color: '#7cc9f5', kind: 'bar', combine: 'sum', points: column(raw, 'precipitation', (v) => convertPrecip(v, units)) },
          { id: 'snow', label: 'Snowfall', color: '#d9c4ff', kind: 'bar', combine: 'sum', points: column(raw, 'snowfall', (v) => convertPrecip(v * 10, units)) },
        ],
        note: 'Bars show the total for each time slot.',
      };
    }
    case 'cloud': {
      const raw = await openMeteo(place, modelId, ['cloud_cover'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'cc', label: 'Cloud cover', color: '#cbd8e8', kind: 'line', combine: 'mean', points: column(raw, 'cloud_cover') }],
      };
    }
    case 'uv': {
      const raw = await openMeteo(place, modelId, ['uv_index'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'uv', label: 'UV index', color: '#ffd071', kind: 'line', combine: 'max', points: column(raw, 'uv_index') }],
        note: 'Each point is the highest UV index in its time slot.',
      };
    }
    case 'visibility': {
      const raw = await openMeteo(place, modelId, ['visibility'], signal);
      const toUnit = (m: number) => (units === 'imperial' ? m / 1609.344 : m / 1000);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'vis', label: 'Visibility', color: '#a8d4ff', kind: 'line', combine: 'mean', points: column(raw, 'visibility', toUnit) }],
      };
    }
    case 'pressure': {
      const raw = await openMeteo(place, modelId, ['pressure_msl'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'p', label: 'Pressure', color: '#c0b4ff', kind: 'line', combine: 'mean', points: column(raw, 'pressure_msl', (v) => convertPressure(v, units)) }],
      };
    }
    case 'aqi': {
      const raw = await airQuality(place, ['us_aqi'], signal);
      if (!raw?.hourly?.time?.length) throw new Error('No air quality history is available here.');
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'aqi', label: 'US AQI', color: '#9be08a', kind: 'line', combine: 'mean', points: column(raw, 'us_aqi') }],
      };
    }
    case 'pollen': {
      const raw = await airQuality(place, POLLEN_FIELDS, signal);
      const points = raw ? sumColumns(raw, POLLEN_FIELDS) : [];
      if (!raw || !points.some((p) => p.v !== null)) {
        throw new Error('Pollen history is not available here. Pollen data covers Europe only.');
      }
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'pollen', label: 'Pollen', color: '#ffb7d5', kind: 'line', combine: 'mean', points }],
      };
    }
    case 'snow': {
      const raw = await openMeteo(place, modelId, ['snow_depth'], signal);
      const toUnit = (m: number) => (units === 'imperial' ? m * 39.3701 : m * 100);
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'snow', label: 'Snow depth', color: '#bfe6ff', kind: 'line', combine: 'mean', points: column(raw, 'snow_depth', toUnit) }],
        note: 'Model estimate of snow on the ground, not a measurement.',
      };
    }
    case 'aurora': {
      const response = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', { signal });
      if (!response.ok) throw new Error('Aurora history is unavailable right now.');
      const rows = (await response.json()) as Array<{ time_tag?: string; Kp?: number; kp?: number }>;
      const points: HistoryPoint[] = rows
        .map((row) => ({
          t: Date.parse(`${row.time_tag ?? ''}Z`),
          v: numberOrNull(row.Kp ?? row.kp),
        }))
        .filter((p) => Number.isFinite(p.t))
        .sort((a, b) => a.t - b.t);
      if (!points.length) throw new Error('Aurora history is unavailable right now.');
      const hours = Math.round((points[points.length - 1].t - points[0].t) / 3600000);
      // Add NOAA's 3 day forecast and its 27 day outlook so the later ranges show what is coming (dashed).
      let hasFuture = false;
      try {
        const fr = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json', { signal });
        if (fr.ok) {
          const frows = (await fr.json()) as Array<{ time_tag?: string; kp?: number }>;
          const lastT = points[points.length - 1].t;
          for (const row of frows) {
            const t = Date.parse(`${row.time_tag ?? ''}Z`);
            const v = numberOrNull(row.kp);
            if (Number.isFinite(t) && v !== null && t > lastT) points.push({ t, v });
          }
        }
      } catch {
        /* the forecast is optional */
      }
      try {
        const orx = await fetch('https://services.swpc.noaa.gov/text/27-day-outlook.txt', { signal });
        if (orx.ok) {
          const text = await orx.text();
          const MON: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
          const lastT = Math.max(...points.map((p) => p.t));
          for (const line of text.split('\n')) {
            const m = /^(\d{4}) (\w{3}) (\d{1,2})\s+\d+\s+\d+\s+(\d+(?:\.\d+)?)/.exec(line.trim());
            if (!m || MON[m[2]] === undefined) continue;
            const t = Date.UTC(Number(m[1]), MON[m[2]], Number(m[3]), 12);
            if (t > lastT) points.push({ t, v: Number(m[4]) });
          }
        }
      } catch {
        /* the outlook is optional */
      }
      points.sort((a, b) => a.t - b.t);
      hasFuture = points[points.length - 1].t > Date.now();
      return {
        utcOffsetSeconds: Math.round(-new Date().getTimezoneOffset() * 60),
        series: [{ id: 'kp', label: 'Kp index', color: '#b49cff', kind: 'bar', combine: 'max', points }],
        availableHours: hours,
        note: hasFuture ? 'Solid bars are measured Kp (about 7 days). Dashed bars are NOAA\'s forecast: 3 days of Kp, then the highest Kp it expects each day for up to 27 days. Times are on your device clock.' : 'NOAA publishes about 7 days of Kp. Longer ranges show everything it has. Times are on your device clock.',
      };
    }
    case 'ceiling': {
      const raw = await openMeteo(place, modelId, ['cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high'], signal);
      return {
        utcOffsetSeconds: sec(raw),
        series: [
          { id: 'low', label: 'Low cloud', color: '#f0f4fa', kind: 'line', combine: 'mean', points: column(raw, 'cloud_cover_low') },
          { id: 'mid', label: 'Mid cloud', color: '#ffc56e', kind: 'line', combine: 'mean', points: column(raw, 'cloud_cover_mid') },
          { id: 'high', label: 'High cloud', color: '#9b8cff', kind: 'line', combine: 'mean', points: column(raw, 'cloud_cover_high') },
        ],
        note: 'Airports do not publish a ceiling archive, so this shows how much of the sky each cloud layer covered. A high low-cloud value means a low ceiling.',
      };
    }
    case 'accuracy': {
      const params = new URLSearchParams({
        latitude: place.latitude.toFixed(4),
        longitude: place.longitude.toFixed(4),
        hourly: 'temperature_2m,temperature_2m_previous_day1',
        past_days: '30',
        forecast_days: '0',
        timezone: 'auto',
        models: modelId,
      });
      const raw = await getJson(`${PREVIOUS}?${params.toString()}`, signal);
      if (!raw?.hourly?.time?.length) throw new Error('Accuracy history is not available for this model.');
      const actual = column(raw, 'temperature_2m');
      const earlier = column(raw, 'temperature_2m_previous_day1');
      const points: HistoryPoint[] = actual.map((p, i) => {
        const e = earlier[i]?.v;
        return { t: p.t, v: p.v !== null && typeof e === 'number' ? accuracyScore(Math.abs(p.v - e)) : null };
      });
      return {
        utcOffsetSeconds: sec(raw),
        series: [{ id: 'acc', label: 'Accuracy', color: '#ffc56e', kind: 'line', combine: 'mean', points }],
        note: 'How close the forecast made one day ahead was to what the model later reported for the temperature. 100 means a perfect match.',
      };
    }
    default:
      throw new Error('This reading has no history.');
  }
}

export async function fetchHistory(request: HistoryRequest): Promise<HistoryData> {
  const id = `${request.key}|${request.place.latitude.toFixed(2)},${request.place.longitude.toFixed(2)}|${request.modelId}|${request.units}`;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const data = await loadHistory(request);
  cache.set(id, { at: Date.now(), data });
  return data;
}

/** Cut a series to the last `hours` hours and group points into buckets. */
export function sliceSeries(
  series: HistorySeries,
  hours: number,
  bucketHours: number,
  now = Date.now(),
): HistoryPoint[] {
  const from = now - hours * 3600000;
  const bucketMs = bucketHours * 3600000;
  const buckets = new Map<number, number[]>();
  for (const p of series.points) {
    if (p.t < from || p.t > now || p.v === null) continue;
    const slot = Math.floor((p.t - from) / bucketMs);
    const list = buckets.get(slot);
    if (list) list.push(p.v);
    else buckets.set(slot, [p.v]);
  }
  const out: HistoryPoint[] = [];
  const slots = Array.from(buckets.keys()).sort((a, b) => a - b);
  for (const slot of slots) {
    const list = buckets.get(slot) as number[];
    let v: number;
    if (series.combine === 'sum') v = list.reduce((a, b) => a + b, 0);
    else if (series.combine === 'max') v = Math.max(...list);
    else v = list.reduce((a, b) => a + b, 0) / list.length;
    out.push({ t: from + slot * bucketMs + bucketMs / 2, v });
  }
  return out;
}

/** The forecast after now, grouped the same way, for the dashed part of a chart. */
export function sliceFuture(
  series: HistorySeries,
  futureHours: number,
  bucketHours: number,
  now = Date.now(),
): HistoryPoint[] {
  const bucketMs = bucketHours * 3600000;
  const end = now + futureHours * 3600000;
  const buckets = new Map<number, number[]>();
  for (const p of series.points) {
    if (p.t <= now || p.t > end || p.v === null) continue;
    const slot = Math.floor((p.t - now) / bucketMs);
    const list = buckets.get(slot);
    if (list) list.push(p.v);
    else buckets.set(slot, [p.v]);
  }
  const out: HistoryPoint[] = [];
  for (const slot of Array.from(buckets.keys()).sort((a, b) => a - b)) {
    const list = buckets.get(slot) as number[];
    let v: number;
    if (series.combine === 'sum') v = list.reduce((a, b) => a + b, 0);
    else if (series.combine === 'max') v = Math.max(...list);
    else v = list.reduce((a, b) => a + b, 0) / list.length;
    out.push({ t: now + slot * bucketMs + bucketMs / 2, v });
  }
  return out;
}
