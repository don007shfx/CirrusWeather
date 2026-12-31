/*
 * Supplementary data for the Now tab: air quality, aurora forecast, last
 * year's temperatures, recent forecast accuracy, weather alerts and the
 * cloud ceiling. Alert and ceiling fetchers live in alerts.ts and ceiling.ts.
 * Every fetcher returns null on failure so the main forecast keeps working
 * without them.
 */

import type { ModelId } from './models';

export interface AirQuality {
  usAqi: number | null;
  pm25: number | null;
  /** Total pollen in grains/m³ (Europe only; null where no pollen data exists). */
  pollen: number | null;
}

export interface AuroraInfo {
  currentKp: number | null;
  /** Highest predicted Kp over the next 24 hours. */
  forecastKp: number;
  activity: string;
  chance: string;
}

export interface LastYear {
  /** Degrees Celsius. */
  high: number;
  /** Degrees Celsius. */
  low: number;
}

export interface RecordTemps {
  /** Degrees Celsius. */
  high: number;
  /** Date of the record high (YYYY-MM-DD). */
  highDate: string;
  /** Degrees Celsius. */
  low: number;
  /** Date of the record low (YYYY-MM-DD). */
  lowDate: string;
}

import type { WeatherAlertsInfo } from './alerts';
import type { CloudCeiling } from './ceiling';

export interface ForecastAccuracy {
  /** Accuracy % of the 1-day-ahead temperature forecast over the past hour (latest two hours). */
  lastHour?: number | null;
  /** Accuracy % of the 1-day-ahead temperature forecast over the last 24 h. */
  last24: number | null;
  /** Accuracy % of the 7-day-ahead temperature forecast over the last 7 days. */
  last7: number | null;
}

export interface Extras {
  air: AirQuality | null;
  aurora: AuroraInfo | null;
  lastYear: LastYear | null;
  records: RecordTemps | null;
  accuracy: ForecastAccuracy | null;
  alerts: WeatherAlertsInfo | null;
  ceiling: CloudCeiling | null;
}

/** Colour for an accuracy percentage: green is high, red is low. */
export function accuracyColor(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '#93a4bb';
  if (value >= 85) return '#8ee6a8';
  if (value >= 70) return '#ffc56e';
  if (value >= 50) return '#ffb07a';
  return '#ff8a8a';
}

export const EMPTY_EXTRAS: Extras = {
  air: null,
  aurora: null,
  lastYear: null,
  records: null,
  accuracy: null,
  alerts: null,
  ceiling: null,
};

/* ------------------------------------------------------------------ */
/* Air quality                                                         */
/* ------------------------------------------------------------------ */

export function aqiRating(aqi: number | null | undefined): string {
  if (typeof aqi !== 'number' || !Number.isFinite(aqi)) return 'Unavailable';
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for sensitive groups';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

export function pollenRating(grains: number | null | undefined): string {
  if (typeof grains !== 'number' || !Number.isFinite(grains)) return 'Unavailable';
  if (grains <= 0) return 'None';
  if (grains <= 10) return 'Low';
  if (grains <= 50) return 'Moderate';
  if (grains <= 200) return 'High';
  return 'Very high';
}

const POLLEN_FIELDS = [
  'grass_pollen',
  'birch_pollen',
  'alder_pollen',
  'olive_pollen',
  'mugwort_pollen',
  'ragweed_pollen',
] as const;

export async function fetchAirQuality(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<AirQuality | null> {
  try {
    const params = new URLSearchParams({
      latitude: latitude.toFixed(4),
      longitude: longitude.toFixed(4),
      current: ['us_aqi', 'pm2_5', ...POLLEN_FIELDS].join(','),
      timezone: 'auto',
    });
    const response = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params.toString()}`, {
      signal,
    });
    if (!response.ok) return null;
    const raw = (await response.json()) as {
      current?: Record<string, number | null | undefined>;
    };
    const aqi = raw.current?.us_aqi;
    const pm25 = raw.current?.pm2_5;
    const usAqi = typeof aqi === 'number' && Number.isFinite(aqi) ? Math.round(aqi) : null;
    const pollenValues = POLLEN_FIELDS.map((field) => raw.current?.[field]).filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    );
    const pollen = pollenValues.length ? Math.round(pollenValues.reduce((sum, value) => sum + value, 0)) : null;
    if (usAqi == null && pollen == null) return null;
    return {
      usAqi,
      pm25: typeof pm25 === 'number' && Number.isFinite(pm25) ? pm25 : null,
      pollen,
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Aurora (NOAA SWPC planetary K index)                               */
/* ------------------------------------------------------------------ */

export function auroraActivity(kp: number): string {
  if (kp < 2) return 'Quiet';
  if (kp < 4) return 'Unsettled';
  if (kp < 5) return 'Active';
  if (kp < 6) return 'Minor storm';
  if (kp < 7) return 'Moderate storm';
  return 'Strong storm';
}

/** Rough Kp needed for aurora to reach a given geographic latitude. */
function kpNeededAt(latitude: number): number {
  const lat = Math.abs(latitude);
  if (lat >= 66) return 1;
  if (lat >= 60) return 2.5;
  if (lat >= 55) return 4;
  if (lat >= 50) return 5;
  if (lat >= 45) return 6;
  if (lat >= 40) return 7;
  return 8.5;
}

export function auroraChance(kp: number, latitude: number): string {
  const needed = kpNeededAt(latitude);
  if (kp >= needed) return 'Possible here';
  if (kp >= needed - 1) return 'Low chance here';
  return 'Unlikely here';
}

interface KpRow {
  time_tag?: string;
  kp?: number;
  Kp?: number;
}

export async function fetchAurora(latitude: number, signal?: AbortSignal): Promise<AuroraInfo | null> {
  try {
    const response = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json', {
      signal,
    });
    if (!response.ok) return null;
    const rows = (await response.json()) as KpRow[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const parsed = rows
      .map((row) => {
        const rawTime = typeof row.time_tag === 'string' ? row.time_tag : '';
        const rawKp = typeof row.kp === 'number' ? row.kp : typeof row.Kp === 'number' ? row.Kp : NaN;
        return { time: Date.parse(`${rawTime}Z`), kp: rawKp };
      })
      .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.kp));
    if (parsed.length === 0) return null;

    const now = Date.now();
    const past = parsed.filter((row) => row.time <= now);
    const current = past.length ? past[past.length - 1] : null;
    const upcoming = parsed.filter((row) => row.time > now && row.time <= now + 24 * 3600 * 1000);
    const forecastKp = upcoming.length
      ? Math.max(...upcoming.map((row) => row.kp))
      : (current?.kp ?? parsed[parsed.length - 1].kp);

    return {
      currentKp: current ? current.kp : null,
      forecastKp,
      activity: auroraActivity(forecastKp),
      chance: auroraChance(forecastKp, latitude),
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Last year on the same date (Open-Meteo historical archive)          */
/* ------------------------------------------------------------------ */

/** Same month and day one year earlier; 29 February becomes 28 February. */
export function lastYearDate(localDate: string): string {
  const [year, month, day] = localDate.slice(0, 10).split('-').map(Number);
  const lastYear = year - 1;
  const daysInMonth = new Date(Date.UTC(lastYear, month, 0)).getUTCDate();
  const safeDay = Math.min(day, daysInMonth);
  return `${lastYear}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

/* Values are kept on the device so a busy or rate-limited archive service does not blank them. */
function readStored<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable */
  }
}

export async function fetchLastYearForecast(
  latitude: number,
  longitude: number,
  date: string,
  signal?: AbortSignal,
): Promise<LastYear | null> {
  const storeKey = `cw-lastyear:${latitude.toFixed(2)},${longitude.toFixed(2)},${date}`;
  const stored = readStored<LastYear>(storeKey);
  if (stored) return stored;
  try {
    const params = new URLSearchParams({
      latitude: latitude.toFixed(4),
      longitude: longitude.toFixed(4),
      start_date: date,
      end_date: date,
      daily: 'temperature_2m_max,temperature_2m_min',
      timezone: 'auto',
    });
    const response = await fetch(`https://archive-api.open-meteo.com/v1/archive?${params.toString()}`, { signal });
    if (!response.ok) return null;
    const raw = (await response.json()) as {
      daily?: {
        temperature_2m_max?: Array<number | null>;
        temperature_2m_min?: Array<number | null>;
      };
    };
    const high = raw.daily?.temperature_2m_max?.[0];
    const low = raw.daily?.temperature_2m_min?.[0];
    if (
      typeof high !== 'number' ||
      typeof low !== 'number' ||
      !Number.isFinite(high) ||
      !Number.isFinite(low)
    ) {
      return null;
    }
    const result: LastYear = { high, low };
    writeStored(storeKey, result);
    return result;
  } catch {
    return null;
  }
}

/**
 * Record high and low for the same month and day across the archive
 * (ERA5, 1940 to yesterday). Loaded separately from the other extras because
 * the full daily series is much larger than one year's archive request.
 */
type RecordTable = { built: number; days: Record<string, RecordTemps> };
const recordTables = new Map<string, RecordTable>();
const recordLoads = new Map<string, Promise<RecordTable | null>>();
const RECORD_TABLE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Loads 1940 to endDate in four parallel slices and keeps every month-day's record. */
async function buildRecordTable(
  latitude: number,
  longitude: number,
  endDate: string,
): Promise<RecordTable | null> {
  const endYear = Number(endDate.slice(0, 4));
  const slices: Array<[string, string]> = [];
  const step = Math.ceil((endYear - 1940 + 1) / 4);
  for (let from = 1940; from <= endYear; from += step) {
    const to = Math.min(from + step - 1, endYear);
    slices.push([`${from}-01-01`, to === endYear ? endDate : `${to}-12-31`]);
  }
  try {
    const parts = await Promise.all(
      slices.map(async ([start, end]) => {
        const params = new URLSearchParams({
          latitude: latitude.toFixed(4),
          longitude: longitude.toFixed(4),
          start_date: start,
          end_date: end,
          daily: 'temperature_2m_max,temperature_2m_min',
          timezone: 'auto',
        });
        const response = await fetch(`https://archive-api.open-meteo.com/v1/archive?${params.toString()}`);
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as {
          daily?: {
            time?: string[];
            temperature_2m_max?: Array<number | null>;
            temperature_2m_min?: Array<number | null>;
          };
        };
      }),
    );
    const days: Record<string, RecordTemps> = {};
    for (const raw of parts) {
      const times = raw.daily?.time ?? [];
      const highs = raw.daily?.temperature_2m_max ?? [];
      const lows = raw.daily?.temperature_2m_min ?? [];
      for (let i = 0; i < times.length; i += 1) {
        const md = times[i].slice(5, 10);
        const date = times[i].slice(0, 10);
        const hi = highs[i];
        const lo = lows[i];
        const entry = days[md] ?? { high: -Infinity, highDate: '', low: Infinity, lowDate: '' };
        if (typeof hi === 'number' && Number.isFinite(hi) && hi >= entry.high) {
          entry.high = hi;
          entry.highDate = date;
        }
        if (typeof lo === 'number' && Number.isFinite(lo) && lo <= entry.low) {
          entry.low = lo;
          entry.lowDate = date;
        }
        days[md] = entry;
      }
    }
    for (const md of Object.keys(days)) {
      if (!days[md].highDate || !days[md].lowDate) delete days[md];
    }
    if (Object.keys(days).length < 300) return null;
    return { built: Date.now(), days };
  } catch {
    return null;
  }
}

export async function fetchRecordTemps(
  latitude: number,
  longitude: number,
  localDate: string,
  _signal?: AbortSignal,
): Promise<RecordTemps | null> {
  const monthDay = localDate.slice(5, 10);
  const [year, month, day] = localDate.slice(0, 10).split('-').map(Number);
  if (!monthDay || !Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  const locKey = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
  // Every month-day's record is kept on the device, so a new day needs no new lookup.
  const storeKey = `cw-recordtable:${locKey}`;
  let table = recordTables.get(locKey) ?? readStored<RecordTable>(storeKey) ?? undefined;
  if (table) recordTables.set(locKey, table);
  const fresh = table !== undefined && Date.now() - table.built < RECORD_TABLE_MAX_AGE_MS;
  if (!fresh && !recordLoads.has(locKey)) {
    // Use complete days only: the archive has no finished value for today.
    const endDate = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
    const load = buildRecordTable(latitude, longitude, endDate).then((built) => {
      recordLoads.delete(locKey);
      if (built) {
        recordTables.set(locKey, built);
        writeStored(storeKey, built);
      }
      return built;
    });
    recordLoads.set(locKey, load);
  }
  // A saved table that is only a little old is shown at once while it refreshes.
  if (!table) table = (await recordLoads.get(locKey)) ?? undefined;
  return table?.days[monthDay] ?? null;
}

/* ------------------------------------------------------------------ */
/* Forecast accuracy (Open-Meteo previous model runs)                  */
/* ------------------------------------------------------------------ */

/**
 * Compares earlier model runs with the latest run (best estimate of what
 * happened). Accuracy = 100 − 10 × mean absolute error in °C: a 1 °C average
 * miss scores 90 %, a 10 °C miss scores 0 %.
 */
export function accuracyFromError(maeCelsius: number): number {
  return Math.min(100, Math.max(0, Math.round(100 - maeCelsius * 10)));
}

export async function fetchForecastAccuracy(
  latitude: number,
  longitude: number,
  modelId: ModelId,
  signal?: AbortSignal,
): Promise<ForecastAccuracy | null> {
  try {
    const params = new URLSearchParams({
      latitude: latitude.toFixed(4),
      longitude: longitude.toFixed(4),
      hourly: 'temperature_2m,temperature_2m_previous_day1,temperature_2m_previous_day7',
      past_days: '8',
      forecast_days: '0',
      timezone: 'auto',
      models: modelId,
    });
    const response = await fetch(`https://previous-runs-api.open-meteo.com/v1/forecast?${params.toString()}`, {
      signal,
    });
    if (!response.ok) return null;
    const raw = (await response.json()) as {
      utc_offset_seconds?: number;
      hourly?: {
        time?: string[];
        temperature_2m?: Array<number | null>;
        temperature_2m_previous_day1?: Array<number | null>;
        temperature_2m_previous_day7?: Array<number | null>;
      };
    };
    const times = raw.hourly?.time ?? [];
    const actual = raw.hourly?.temperature_2m ?? [];
    const previousDay1 = raw.hourly?.temperature_2m_previous_day1 ?? [];
    const previousDay7 = raw.hourly?.temperature_2m_previous_day7 ?? [];
    if (times.length === 0) return null;

    const offset = raw.utc_offset_seconds ?? 0;
    const localNow = new Date(Date.now() + offset * 1000).toISOString().slice(0, 16);
    const pastIndices: number[] = [];
    times.forEach((time, index) => {
      if (time <= localNow) pastIndices.push(index);
    });
    if (pastIndices.length === 0) return null;

    const accuracyOf = (indices: number[], forecast: Array<number | null>, minCount = 6): number | null => {
      let sum = 0;
      let count = 0;
      for (const index of indices) {
        const observed = actual[index];
        const predicted = forecast[index];
        if (
          typeof observed === 'number' &&
          Number.isFinite(observed) &&
          typeof predicted === 'number' &&
          Number.isFinite(predicted)
        ) {
          sum += Math.abs(observed - predicted);
          count += 1;
        }
      }
      if (count < minCount) return null;
      return accuracyFromError(sum / count);
    };

    return {
      lastHour: accuracyOf(pastIndices.slice(-2), previousDay1, 1),
      last24: accuracyOf(pastIndices.slice(-24), previousDay1),
      last7: accuracyOf(pastIndices.slice(-168), previousDay7),
    };
  } catch {
    return null;
  }
}
