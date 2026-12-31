/*
 * Long-range outlook: the next six months week by week and month by month, plus a 45-day
 * summary. Forecast values come from the Open-Meteo Seasonal Forecast API
 * (ECMWF SEAS5 for months ahead and EC46 for the first 46 days, with ensemble
 * members). Normals compare each forecast date with the same date in the last
 * ten full years from the Open-Meteo historical archive (ERA5).
 */

import type { ForecastData } from './api';

export interface OutlookWeek {
  index: number;
  startDate: string;
  endDate: string;
  /** Mean daily high / low and overall mean in °C. */
  high: number;
  low: number;
  mean: number;
  normalHigh: number;
  normalLow: number;
  normalMean: number;
  /** Forecast mean minus the 10-year normal mean, in °C. */
  tempAnomaly: number;
  /** Total precipitation for the week in mm. */
  precip: number;
  normalPrecip: number;
  precipPct: number | null;
  /** Total snowfall for the week in cm. */
  snow: number;
}

export interface OutlookMonth {
  /** First forecast date inside the month (YYYY-MM-DD). */
  startDate: string;
  endDate: string;
  days: number;
  high: number;
  low: number;
  mean: number;
  normalHigh: number;
  normalLow: number;
  tempAnomaly: number;
  precip: number;
  normalPrecip: number;
  precipPct: number | null;
  snow: number;
  memberCount: number;
  /** Share of ensemble members (0-100) leaning warmer or colder than normal. */
  warmPct: number | null;
  coldPct: number | null;
}

export interface OutlookDay {
  date: string;
  high: number;
  low: number;
  normalHigh: number;
  normalLow: number;
}

export type OutlookConfidence = 'High' | 'Medium' | 'Low';

export interface OutlookSummary {
  startDate: string;
  endDate: string;
  days: number;
  high: number;
  low: number;
  mean: number;
  normalHigh: number;
  normalLow: number;
  normalMean: number;
  tempAnomaly: number;
  precip: number;
  normalPrecip: number;
  precipPct: number | null;
  snow: number;
  memberCount: number;
  warmMembers: number;
  coldMembers: number;
  wetMembers: number;
  dryMembers: number;
  confidence: OutlookConfidence | null;
  warmestWeek: OutlookWeek | null;
  coldestWeek: OutlookWeek | null;
  wettestWeek: OutlookWeek | null;
}

export interface LongRangeOutlook {
  placeId: string;
  fetchedAt: number;
  weeks: OutlookWeek[];
  months: OutlookMonth[];
  /** Day by day for the first 45 days. */
  days: OutlookDay[];
  summary: OutlookSummary;
  normalFrom: string;
  normalTo: string;
}

const SEASONAL_ENDPOINT = 'https://seasonal-api.open-meteo.com/v1/seasonal';
const ARCHIVE_ENDPOINT = 'https://archive-api.open-meteo.com/v1/archive';
/** 183 days, about six months. */
const OUTLOOK_DAYS = 183;
const SUMMARY_DAYS = 45;
const OUTLOOK_TTL = 30 * 60 * 1000;
const NORMAL_YEARS = 10;

const outlookCache = new Map<string, { value: LongRangeOutlook; at: number }>();

interface DailyBlock {
  time?: string[];
  temperature_2m_max?: Array<number | null>;
  temperature_2m_min?: Array<number | null>;
  precipitation_sum?: Array<number | null>;
  snowfall_sum?: Array<number | null>;
  [key: string]: unknown;
}

interface NormalRow {
  high: number;
  low: number;
  precip: number;
}

type NormalMap = Map<string, NormalRow[]>;

interface AverageValues {
  high: number;
  low: number;
  mean: number;
  precip: number;
}

interface ForecastValues extends AverageValues {
  snow: number;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function arrayAt(block: DailyBlock, key: string): Array<number | null> | null {
  const value = block[key];
  return Array.isArray(value) ? (value as Array<number | null>) : null;
}

/** Past observations grouped by month and day (for example "01-05"). */
function buildNormals(daily: DailyBlock): NormalMap {
  const map: NormalMap = new Map();
  const times = Array.isArray(daily.time) ? daily.time : [];
  const highs = arrayAt(daily, 'temperature_2m_max') ?? [];
  const lows = arrayAt(daily, 'temperature_2m_min') ?? [];
  const precips = arrayAt(daily, 'precipitation_sum') ?? [];
  times.forEach((date, index) => {
    const high = finite(highs[index]);
    const low = finite(lows[index]);
    if (high === null || low === null) return;
    const key = date.slice(5);
    const row: NormalRow = { high, low, precip: finite(precips[index]) ?? 0 };
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  });
  return map;
}

function normalForDates(dates: string[], normals: NormalMap): AverageValues | null {
  let highSum = 0;
  let lowSum = 0;
  let precipSum = 0;
  let count = 0;
  for (const date of dates) {
    const rows = normals.get(date.slice(5));
    if (!rows || !rows.length) continue;
    let high = 0;
    let low = 0;
    let precip = 0;
    for (const row of rows) {
      high += row.high;
      low += row.low;
      precip += row.precip;
    }
    highSum += high / rows.length;
    lowSum += low / rows.length;
    precipSum += precip / rows.length;
    count += 1;
  }
  if (!count) return null;
  const high = highSum / count;
  const low = lowSum / count;
  return { high, low, mean: (high + low) / 2, precip: precipSum };
}

function forecastForDates(
  dates: string[],
  daily: DailyBlock,
  indexByDate: Map<string, number>,
): ForecastValues | null {
  const highs = arrayAt(daily, 'temperature_2m_max') ?? [];
  const lows = arrayAt(daily, 'temperature_2m_min') ?? [];
  const precips = arrayAt(daily, 'precipitation_sum') ?? [];
  const snows = arrayAt(daily, 'snowfall_sum') ?? [];
  let highSum = 0;
  let lowSum = 0;
  let precipSum = 0;
  let snowSum = 0;
  let count = 0;
  for (const date of dates) {
    const index = indexByDate.get(date);
    if (index === undefined) continue;
    const high = finite(highs[index]);
    const low = finite(lows[index]);
    if (high === null || low === null) continue;
    highSum += high;
    lowSum += low;
    precipSum += finite(precips[index]) ?? 0;
    snowSum += finite(snows[index]) ?? 0;
    count += 1;
  }
  if (!count) return null;
  const high = highSum / count;
  const low = lowSum / count;
  return { high, low, mean: (high + low) / 2, precip: precipSum, snow: snowSum };
}

/** How many ensemble members lean warm, cold, wet or dry for a date range. */
function memberStats(
  daily: DailyBlock,
  dates: string[],
  indexByDate: Map<string, number>,
  normal: AverageValues,
): {
  memberCount: number;
  warmMembers: number;
  coldMembers: number;
  wetMembers: number;
  dryMembers: number;
  confidence: OutlookConfidence | null;
} {
  const memberKeys = Object.keys(daily).filter((key) => /^temperature_2m_max_member\d+$/.test(key));
  let memberCount = 0;
  let warmMembers = 0;
  let coldMembers = 0;
  let wetMembers = 0;
  let dryMembers = 0;
  const needed = Math.max(1, Math.floor(dates.length * 0.8));
  for (const maxKey of memberKeys) {
    const suffix = maxKey.replace('temperature_2m_max_member', '');
    const maxArr = arrayAt(daily, maxKey);
    const minArr = arrayAt(daily, `temperature_2m_min_member${suffix}`);
    const precipArr = arrayAt(daily, `precipitation_sum_member${suffix}`);
    if (!maxArr || !minArr) continue;
    let tempSum = 0;
    let precipSum = 0;
    let count = 0;
    for (const date of dates) {
      const index = indexByDate.get(date);
      if (index === undefined) continue;
      const high = finite(maxArr[index]);
      const low = finite(minArr[index]);
      if (high === null || low === null) continue;
      tempSum += (high + low) / 2;
      precipSum += precipArr ? finite(precipArr[index]) ?? 0 : 0;
      count += 1;
    }
    if (count < needed) continue;
    memberCount += 1;
    const anomaly = tempSum / count - normal.mean;
    if (anomaly > 0.5) warmMembers += 1;
    else if (anomaly < -0.5) coldMembers += 1;
    if (normal.precip >= 1) {
      if (precipSum > normal.precip * 1.1) wetMembers += 1;
      else if (precipSum < normal.precip * 0.9) dryMembers += 1;
    }
  }
  let confidence: OutlookConfidence | null = null;
  if (memberCount >= 10) {
    const share = Math.max(warmMembers, coldMembers) / memberCount;
    confidence = share >= 0.7 ? 'High' : share >= 0.55 ? 'Medium' : 'Low';
  }
  return { memberCount, warmMembers, coldMembers, wetMembers, dryMembers, confidence };
}

/** Six months week by week and month by month, plus a 45-day summary for the forecast's place. */
export async function fetchLongRangeOutlook(
  data: ForecastData,
  signal?: AbortSignal,
): Promise<LongRangeOutlook> {
  const { place, localDate: today } = data;
  const key = `${place.id}|${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}|${today}`;
  const cached = outlookCache.get(key);
  if (cached && Date.now() - cached.at < OUTLOOK_TTL) return cached.value;

  const year = Number(today.slice(0, 4));
  const normalFrom = `${year - NORMAL_YEARS}-01-01`;
  const normalTo = `${year - 1}-12-31`;
  const seasonalParams = new URLSearchParams({
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum',
    forecast_days: String(OUTLOOK_DAYS),
    timezone: 'auto',
  });
  const archiveParams = new URLSearchParams({
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    start_date: normalFrom,
    end_date: normalTo,
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
    timezone: 'auto',
  });

  let seasonalRes: Response;
  let archiveRes: Response;
  try {
    [seasonalRes, archiveRes] = await Promise.all([
      fetch(`${SEASONAL_ENDPOINT}?${seasonalParams.toString()}`, { signal }),
      fetch(`${ARCHIVE_ENDPOINT}?${archiveParams.toString()}`, { signal }),
    ]);
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Could not reach the long-range weather service. Check your connection and try again.');
  }
  const seasonalJson = (await seasonalRes.json().catch(() => null)) as
    | { error?: boolean; reason?: string; daily?: DailyBlock }
    | null;
  const archiveJson = (await archiveRes.json().catch(() => null)) as
    | { error?: boolean; reason?: string; daily?: DailyBlock }
    | null;
  if (
    !seasonalRes.ok ||
    !archiveRes.ok ||
    !seasonalJson ||
    !archiveJson ||
    seasonalJson.error ||
    archiveJson.error ||
    !seasonalJson.daily ||
    !archiveJson.daily
  ) {
    throw new Error(
      seasonalJson?.reason ||
        archiveJson?.reason ||
        'The long-range outlook is not available for this place right now.',
    );
  }

  const daily = seasonalJson.daily;
  const allTimes = Array.isArray(daily.time) ? daily.time : [];
  const times = allTimes.filter((date) => date >= today);
  if (times.length < SUMMARY_DAYS) {
    throw new Error('No long-range outlook data is available for this place.');
  }
  const indexByDate = new Map<string, number>();
  allTimes.forEach((date, index) => indexByDate.set(date, index));
  const normals = buildNormals(archiveJson.daily);

  const weeks: OutlookWeek[] = [];
  for (let start = 0; start < times.length; start += 7) {
    const dates = times.slice(start, start + 7);
    if (dates.length < 4) break;
    const forecast = forecastForDates(dates, daily, indexByDate);
    if (!forecast) continue;
    const normal = normalForDates(dates, normals) ?? {
      high: forecast.high,
      low: forecast.low,
      mean: forecast.mean,
      precip: forecast.precip,
    };
    weeks.push({
      index: weeks.length,
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      high: forecast.high,
      low: forecast.low,
      mean: forecast.mean,
      normalHigh: normal.high,
      normalLow: normal.low,
      normalMean: normal.mean,
      tempAnomaly: forecast.mean - normal.mean,
      precip: forecast.precip,
      normalPrecip: normal.precip,
      precipPct: normal.precip >= 1 ? (forecast.precip / normal.precip) * 100 : null,
      snow: forecast.snow,
    });
  }
  if (!weeks.length) throw new Error('No long-range outlook data is available for this place.');

  const summaryDates = times.slice(0, SUMMARY_DAYS);
  const summaryForecast = forecastForDates(summaryDates, daily, indexByDate);
  const summaryNormal = normalForDates(summaryDates, normals);
  if (!summaryForecast || !summaryNormal) {
    throw new Error('No long-range outlook data is available for this place.');
  }
  const summaryEnd = summaryDates[summaryDates.length - 1];
  const earlyWeeks = weeks.filter((week) => week.startDate <= summaryEnd);
  const warmestWeek = earlyWeeks.reduce<OutlookWeek | null>(
    (best, week) => (!best || week.tempAnomaly > best.tempAnomaly ? week : best),
    null,
  );
  const coldestWeek = earlyWeeks.reduce<OutlookWeek | null>(
    (best, week) => (!best || week.tempAnomaly < best.tempAnomaly ? week : best),
    null,
  );
  const wettestWeek = earlyWeeks.reduce<OutlookWeek | null>(
    (best, week) => (!best || week.precip > best.precip ? week : best),
    null,
  );
  const members = memberStats(daily, summaryDates, indexByDate, summaryNormal);

  const summary: OutlookSummary = {
    startDate: summaryDates[0],
    endDate: summaryEnd,
    days: summaryDates.length,
    high: summaryForecast.high,
    low: summaryForecast.low,
    mean: summaryForecast.mean,
    normalHigh: summaryNormal.high,
    normalLow: summaryNormal.low,
    normalMean: summaryNormal.mean,
    tempAnomaly: summaryForecast.mean - summaryNormal.mean,
    precip: summaryForecast.precip,
    normalPrecip: summaryNormal.precip,
    precipPct: summaryNormal.precip >= 1 ? (summaryForecast.precip / summaryNormal.precip) * 100 : null,
    snow: summaryForecast.snow,
    ...members,
    warmestWeek,
    coldestWeek,
    wettestWeek,
  };

  // Calendar months (a month needs at least 10 forecast days to be shown).
  const months: OutlookMonth[] = [];
  const monthKeys = Array.from(new Set(times.map((d) => d.slice(0, 7))));
  for (const mk of monthKeys) {
    const dates = times.filter((d) => d.startsWith(mk));
    if (dates.length < 10) continue;
    const fc = forecastForDates(dates, daily, indexByDate);
    if (!fc) continue;
    const nm = normalForDates(dates, normals) ?? { high: fc.high, low: fc.low, mean: fc.mean, precip: fc.precip };
    const ms = memberStats(daily, dates, indexByDate, nm);
    months.push({
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      days: dates.length,
      high: fc.high,
      low: fc.low,
      mean: fc.mean,
      normalHigh: nm.high,
      normalLow: nm.low,
      tempAnomaly: fc.mean - nm.mean,
      precip: fc.precip,
      normalPrecip: nm.precip,
      precipPct: nm.precip >= 1 ? (fc.precip / nm.precip) * 100 : null,
      snow: fc.snow,
      memberCount: ms.memberCount,
      warmPct: ms.memberCount >= 10 ? Math.round((ms.warmMembers / ms.memberCount) * 100) : null,
      coldPct: ms.memberCount >= 10 ? Math.round((ms.coldMembers / ms.memberCount) * 100) : null,
    });
  }

  const dayRows: OutlookDay[] = [];
  for (const date of summaryDates) {
    const fc = forecastForDates([date], daily, indexByDate);
    if (!fc) continue;
    const nm = normalForDates([date], normals);
    dayRows.push({ date, high: fc.high, low: fc.low, normalHigh: nm?.high ?? fc.high, normalLow: nm?.low ?? fc.low });
  }

  const outlook: LongRangeOutlook = {
    placeId: place.id,
    fetchedAt: Date.now(),
    weeks,
    months,
    days: dayRows,
    summary,
    normalFrom,
    normalTo,
  };
  outlookCache.set(key, { value: outlook, at: Date.now() });
  return outlook;
}
