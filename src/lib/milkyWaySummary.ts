import type { ForecastData } from './api';
import { cachedGlow, glowBand } from './lightPollution';
import {
  addDays, clock, coreAltAz, directionWord, nightFor, rateNight, visibilityOfPlace, windowCloud, yearPlan,
  type Night, type PlaceCtx, type RateResult, type Visibility,
} from './milkyWay';
import { formatClockTime, type TimeFormat } from './weather';

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function placeCtx(data: ForecastData): PlaceCtx {
  return { lat: data.place.latitude, lon: data.place.longitude, tz: data.timezone, fallbackOffset: data.utcOffsetSeconds };
}

export function dayMonthLabel(date: string): string {
  return `${Number(date.slice(8))} ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]}`;
}

/** The night named by its evening date: after dawn it already means the coming evening. */
export function tonightDate(data: ForecastData): string {
  const hour = Number(data.localDateTime.slice(11, 13));
  if (hour >= 12) return data.localDate;
  const prev = addDays(data.localDate, -1);
  const ctx = placeCtx(data);
  const n = nightFor(prev, ctx, visibilityOfPlace(ctx, data.localDate) === 'twilight');
  const nowEpoch = Date.now() / 1000;
  return n.end !== null && n.end < nowEpoch ? data.localDate : prev;
}

export function cloudForNight(data: ForecastData, n: Night): number | null {
  if (n.start === null || n.end === null) return null;
  return windowCloud(data.hourly.time, data.hourly.cloud_cover, placeCtx(data), n.start, n.end);
}

export function glowBandHere(data: ForecastData) {
  const s = cachedGlow(data.place.latitude, data.place.longitude);
  return s === null ? null : glowBand(s);
}

export interface MwSummary {
  kind: 'tonight' | 'poor' | 'season' | 'never';
  vis: Visibility;
  night: Night;
  rate: RateResult;
  value: string;
  sub: string;
  /** "23:29 to 03:18" when tonight has a usable window, for the Now card line. */
  window: string | null;
  date: string;
}

export function milkyWaySummary(data: ForecastData, timeFormat: TimeFormat): MwSummary {
  const ctx = placeCtx(data);
  const date = tonightDate(data);
  const vis = visibilityOfPlace(ctx, data.localDate);
  const fmt = (e: number | null) => formatClockTime(clock(e, ctx), timeFormat);
  if (vis === 'never') {
    const night = nightFor(date, ctx, false);
    return { kind: 'never', vis, night, rate: rateNight(night, null, null), value: 'Not visible here', sub: 'The core stays too low at this latitude', window: null, date };
  }
  const night = nightFor(date, ctx, vis === 'twilight');
  const rate = rateNight(night, cloudForNight(data, night), glowBandHere(data));
  if (night.start === null) {
    const plan = yearPlan(ctx, data.localDate, vis);
    const next = plan.nights.find((n) => n.start !== null && n.date > date);
    return {
      kind: 'season', vis, night, rate,
      value: next ? `Returns ${dayMonthLabel(next.date)}` : 'Out of season',
      sub: plan.bestMonth >= 0 ? `Best month: ${MONTH_NAMES[plan.bestMonth]}` : 'No good nights this year',
      window: null, date,
    };
  }
  const win = `${fmt(night.start)} to ${fmt(night.end)}`;
  if (rate.level >= 3) {
    const plan = yearPlan(ctx, data.localDate, vis);
    const nextGood = plan.goodNights.find((n) => n.date > date);
    return {
      kind: 'poor', vis, night, rate, value: 'Poor tonight',
      sub: `${rate.main}${nextGood ? ` · next good night ${dayMonthLabel(nextGood.date)}` : ''}`,
      window: win, date,
    };
  }
  const dir = `look ${directionRange(night, ctx)}`;
  return { kind: 'tonight', vis, night, rate, value: win, sub: `Tonight · ${rate.rating}${dir ? ` · ${dir}` : ''}`, window: win, date };
}

/** "SSE to SSW": where the core is at the start and end of the window. */
export function directionRange(n: Night, ctx: PlaceCtx): string {
  if (n.start === null || n.end === null) return '';
  const a = directionWord(coreAltAz(n.start, ctx.lat, ctx.lon).azimuth);
  const b = directionWord(coreAltAz(n.end, ctx.lat, ctx.lon).azimuth);
  return a === b ? a : `${a} to ${b}`;
}

/** Set while the Galactic core page changes the place, so it opens again once the new forecast loads. */
export const mwReopen = { v: false };

/** Same, for the Meteor showers page. */
export const metReopen = { v: false };
