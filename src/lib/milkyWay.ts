/*
 * Milky Way core planner: when the galactic core is up in a dark sky, where it is,
 * how the band leans, how good the night is and what camera settings to start with.
 * Pure maths on the device. No network. Times use the place's own time zone.
 */
import { gmstDegrees, localClockAt, moonAltAz, offsetSecondsForDate } from './sky';
import { moonInfo } from './moon';

const RAD = Math.PI / 180;
const CORE_RA = 266.417;
const CORE_DEC = -29.008;
const NGP_RA = 192.85948;
const NGP_DEC = 27.12825;
const L_NCP = 122.93192;
const STEP_MIN = 10;

export type Rating = 'Excellent' | 'Good' | 'Fair' | 'Poor';
export const RATINGS: Rating[] = ['Excellent', 'Good', 'Fair', 'Poor'];

const norm360 = (v: number) => ((v % 360) + 360) % 360;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** Height and true-north bearing of a point given by right ascension and declination. */
export function equatorialAltAz(raDeg: number, decDeg: number, epoch: number, lat: number, lon: number) {
  const ha = (gmstDegrees(epoch) + lon - raDeg) * RAD;
  const dec = decDeg * RAD;
  const phi = lat * RAD;
  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(ha));
  return { altitude: alt / RAD, azimuth: norm360(az / RAD) };
}

export function coreAltAz(epoch: number, lat: number, lon: number) {
  return equatorialAltAz(CORE_RA, CORE_DEC, epoch, lat, lon);
}

/** Galactic longitude/latitude (degrees) to right ascension and declination. */
export function galacticToEquatorial(l: number, b: number) {
  const lr = l * RAD;
  const br = b * RAD;
  const d0 = NGP_DEC * RAD;
  const dl = L_NCP * RAD - lr;
  const sinDec = Math.sin(d0) * Math.sin(br) + Math.cos(d0) * Math.cos(br) * Math.cos(dl);
  const dec = Math.asin(sinDec);
  const ra = NGP_RA + Math.atan2(Math.cos(br) * Math.sin(dl), Math.cos(d0) * Math.sin(br) - Math.sin(d0) * Math.cos(br) * Math.cos(dl)) / RAD;
  return { ra: norm360(ra), dec: dec / RAD };
}

export function galacticAltAz(l: number, b: number, epoch: number, lat: number, lon: number) {
  const eq = galacticToEquatorial(l, b);
  return equatorialAltAz(eq.ra, eq.dec, epoch, lat, lon);
}

/** Height of the sun in degrees (about 0.1° accuracy, enough for twilight limits). */
export function sunAltitude(epoch: number, lat: number, lon: number): number {
  const d = epoch / 86400 + 2440587.5 - 2451545.0;
  const g = norm360(357.529 + 0.98560028 * d) * RAD;
  const q = norm360(280.459 + 0.98564736 * d);
  const lam = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) / RAD;
  return equatorialAltAz(norm360(ra), dec, epoch, lat, lon).altitude;
}

/** Highest the core ever gets at this latitude. */
export function maxCoreAltitude(lat: number): number {
  return 90 - Math.abs(lat - CORE_DEC);
}

export function minUsefulAltitude(lat: number): number {
  return maxCoreAltitude(lat) >= 15 ? 10 : 5;
}

/** Tilt of the band at the core: degrees from upright, negative = leaning left (facing the core). */
export function bandTilt(epoch: number, lat: number, lon: number): number {
  const a = galacticAltAz(0, 0, epoch, lat, lon);
  const b = galacticAltAz(5, 0, epoch, lat, lon);
  let dAz = b.azimuth - a.azimuth;
  while (dAz > 180) dAz -= 360;
  while (dAz < -180) dAz += 360;
  const dx = dAz * Math.cos(((a.altitude + b.altitude) / 2) * RAD);
  const dy = b.altitude - a.altitude;
  return Math.atan2(dx, dy) / RAD;
}

export function bandWord(tilt: number): string {
  const a = Math.abs(tilt);
  if (a < 12) return 'Upright';
  if (a >= 70) return 'Low arch';
  return tilt < 0 ? 'Leaning left' : 'Leaning right';
}

export interface PlaceCtx {
  lat: number;
  lon: number;
  tz: string;
  fallbackOffset: number;
}

export interface Night {
  date: string;
  twilight: boolean;
  start: number | null;
  end: number | null;
  windowMin: number;
  /** Moon-free core minutes inside the window. */
  freeMin: number;
  best: number | null;
  bestAlt: number;
  bestAz: number;
  moonLit: number;
  /** Minutes of the window with the moon up and bright. */
  moonMin: number;
  freeStart: number | null;
  freeEnd: number | null;
}

export function noonOf(date: string, ctx: PlaceCtx): number {
  return Date.parse(`${date}T12:00:00Z`) / 1000 - offsetSecondsForDate(date, ctx.tz, ctx.fallbackOffset);
}

function bisect(f: (t: number) => boolean, a: number, b: number): number {
  // f(a) !== f(b); find the switch to the nearest second-ish
  const fa = f(a);
  let lo = a;
  let hi = b;
  for (let i = 0; i < 7; i += 1) {
    const mid = (lo + hi) / 2;
    if (f(mid) === fa) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** One night, from local noon on `date` to local noon the next day. */
export function nightInfo(date: string, ctx: PlaceCtx, sunLimit: number, twilight = false): Night {
  const t0 = noonOf(date, ctx);
  const t1 = noonOf(addDays(date, 1), ctx);
  const minAlt = minUsefulAltitude(ctx.lat);
  const ok = (t: number) => sunAltitude(t, ctx.lat, ctx.lon) < sunLimit && coreAltAz(t, ctx.lat, ctx.lon).altitude > minAlt;
  const step = STEP_MIN * 60;
  const empty: Night = {
    date, twilight, start: null, end: null, windowMin: 0, freeMin: 0, best: null, bestAlt: 0, bestAz: 0,
    moonLit: 0, moonMin: 0, freeStart: null, freeEnd: null,
  };
  // longest contiguous window
  let bestSeg: [number, number] | null = null;
  let segStart: number | null = null;
  let prev = false;
  let prevT = t0;
  for (let t = t0; t <= t1 + 1; t += step) {
    const v = ok(t);
    if (v && !prev) segStart = t === t0 ? t0 : bisect(ok, prevT, t);
    if (!v && prev && segStart !== null) {
      const e = bisect(ok, prevT, t);
      if (!bestSeg || e - segStart > bestSeg[1] - bestSeg[0]) bestSeg = [segStart, e];
      segStart = null;
    }
    prev = v;
    prevT = t;
  }
  if (prev && segStart !== null) {
    const e = Math.min(t1, prevT);
    if (!bestSeg || e - segStart > bestSeg[1] - bestSeg[0]) bestSeg = [segStart, e];
  }
  if (!bestSeg) return empty;
  const [s, e] = bestSeg;
  const mid = (s + e) / 2;
  const lit = moonInfo(new Date(mid * 1000)).percentLit;
  const moonFree = (t: number) => {
    if (lit < 15) return true;
    return moonAltAz(t, ctx.lat, ctx.lon).altitude < 0;
  };
  let freeMin = 0;
  let moonMin = 0;
  let freeStart: number | null = null;
  let freeEnd: number | null = null;
  let best = s;
  let bestAlt = -90;
  let bestFree = false;
  for (let t = s; t <= e; t += 120) {
    const free = moonFree(t);
    const alt = coreAltAz(t, ctx.lat, ctx.lon).altitude;
    if (free) {
      freeMin += 2;
      if (freeStart === null) freeStart = t;
      freeEnd = t;
    } else moonMin += 2;
    if ((free && !bestFree) || (free === bestFree && alt > bestAlt)) {
      best = t;
      bestAlt = alt;
      bestFree = free;
    }
  }
  // refine best to the minute
  let bAlt = -90;
  for (let t = best - 120; t <= best + 120; t += 60) {
    if (t < s || t > e) continue;
    if (bestFree && !moonFree(t)) continue;
    const alt = coreAltAz(t, ctx.lat, ctx.lon).altitude;
    if (alt > bAlt) {
      bAlt = alt;
      best = t;
    }
  }
  const pos = coreAltAz(best, ctx.lat, ctx.lon);
  return {
    date, twilight, start: s, end: e, windowMin: (e - s) / 60, freeMin, best, bestAlt: pos.altitude, bestAz: pos.azimuth,
    moonLit: lit, moonMin, freeStart, freeEnd,
  };
}

/** The night's window with the astronomical limit, or the twilight limit when the place never gets fully dark. */
export function nightFor(date: string, ctx: PlaceCtx, useTwilight: boolean): Night {
  return nightInfo(date, ctx, useTwilight ? -12 : -18, useTwilight);
}

/** Can the core ever be used here, and with which darkness rule? */
export type Visibility = 'never' | 'full' | 'twilight';

const visCache = new Map<string, Visibility>();

export function visibilityOfPlace(ctx: PlaceCtx, today: string): Visibility {
  const key = `${ctx.lat.toFixed(2)},${ctx.lon.toFixed(2)},${today.slice(0, 7)}`;
  const hit = visCache.get(key);
  if (hit) return hit;
  let result: Visibility = 'never';
  if (maxCoreAltitude(ctx.lat) >= 5) {
    const anyAt = (limit: number) => {
      for (let i = 0; i < 365; i += 3) {
        if (nightInfo(addDays(today, i), ctx, limit).windowMin >= 20) return true;
      }
      return false;
    };
    result = anyAt(-18) ? 'full' : anyAt(-12) ? 'twilight' : 'never';
  }
  visCache.set(key, result);
  return result;
}

export interface Plan {
  nights: Night[];
  monthHours: Array<{ month: number; year: number; hours: number; first: string }>;
  bestMonth: number;
  bestNight: Night | null;
  goodNights: Night[];
  nextWindow: Night | null;
}

const planCache = new Map<string, Plan>();

/** Moon-free core hours for the next 12 months. Cached per place and date. */
export function yearPlan(ctx: PlaceCtx, today: string, vis: Visibility): Plan {
  const key = `${ctx.lat.toFixed(2)},${ctx.lon.toFixed(2)},${today},${vis}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const nights: Night[] = [];
  if (vis !== 'never') for (let i = 0; i < 366; i += 1) nights.push(nightFor(addDays(today, i), ctx, vis === 'twilight'));
  const months = new Map<string, { month: number; year: number; hours: number; first: string }>();
  nights.forEach((n) => {
    const k = n.date.slice(0, 7);
    const m = months.get(k) ?? { month: Number(k.slice(5)) - 1, year: Number(k.slice(0, 4)), hours: 0, first: n.date };
    m.hours += n.freeMin / 60;
    months.set(k, m);
  });
  const monthHours = [...months.values()].slice(0, 12);
  let bestM = monthHours[0];
  monthHours.forEach((m) => {
    if (!bestM || m.hours > bestM.hours) bestM = m;
  });
  let bestNight: Night | null = null;
  nights.forEach((n) => {
    const score = n.freeMin + n.bestAlt / 100;
    if (n.start !== null && (!bestNight || score > bestNight.freeMin + bestNight.bestAlt / 100)) bestNight = n;
  });
  const goodNights = nights.filter((n) => n.start !== null && n.windowMin >= 60 && rateNight(n, null, null).level <= 1).slice(0, 6);
  const nextWindow = nights.find((n) => n.start !== null) ?? null;
  const plan: Plan = { nights, monthHours, bestMonth: bestM && bestM.hours > 0 ? bestM.month : -1, bestNight, goodNights, nextWindow };
  if (planCache.size > 6) planCache.clear();
  planCache.set(key, plan);
  return plan;
}

export type GlowBand = 'Excellent' | 'Dark' | 'Fair' | 'Bright' | 'City sky';

export interface RateResult {
  level: number;
  rating: Rating;
  reasons: string[];
  main: string;
}

/** Rating from the night, average cloud over the window (null = unknown) and the sky darkness. */
export function rateNight(n: Night, cloud: number | null, glow: GlowBand | null): RateResult {
  const parts: Array<[number, string]> = [];
  if (n.start === null) return { level: 3, rating: 'Poor', reasons: ['No usable window'], main: 'No usable window' };
  if (cloud !== null) {
    if (cloud > 50) parts.push([3, 'Cloudy']);
    else if (cloud > 20) parts.push([2, 'Some cloud']);
    else if (cloud > 10) parts.push([1, 'A little cloud']);
  }
  if (n.freeMin <= 0) parts.push([n.moonLit > 60 ? 3 : 2, 'Bright moon']);
  else if (n.freeMin < n.windowMin * 0.6) parts.push([1, 'Moon up for part of the window']);
  if (n.windowMin < 45) parts.push([1, 'Short window']);
  if (glow === 'Bright') parts.push([1, 'Bright sky here']);
  if (glow === 'City sky') parts.push([2, 'City sky here']);
  if (n.twilight) parts.push([1, 'Twilight sky']);
  const level = Math.min(3, parts.reduce((a, p) => a + p[0], 0));
  const sorted = [...parts].sort((a, b) => b[0] - a[0]);
  return {
    level,
    rating: RATINGS[level],
    reasons: sorted.map((p) => p[1]),
    main: sorted[0]?.[1] ?? 'Dark, clear and moon-free',
  };
}

/** Average cloud cover (%) over a window using the hourly forecast, or null when the data does not reach it. */
export function windowCloud(
  hourlyTime: string[],
  cloud: Array<number | null>,
  ctx: PlaceCtx,
  start: number,
  end: number,
): number | null {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < hourlyTime.length; i += 1) {
    const t = hourlyTime[i];
    const off = offsetSecondsForDate(t.slice(0, 10), ctx.tz, ctx.fallbackOffset);
    const epoch = Date.parse(`${t}:00Z`) / 1000 - off;
    if (epoch + 3600 > start && epoch < end) {
      const c = cloud[i];
      if (typeof c === 'number') {
        sum += c;
        count += 1;
      }
    }
  }
  return count > 0 ? sum / count : null;
}

export function clock(epoch: number | null, ctx: PlaceCtx): string {
  return epoch === null ? '' : localClockAt(epoch, ctx.tz, ctx.fallbackOffset);
}

// ---------- camera ----------

export type Sensor = 'full' | 'apsc' | 'mft' | 'phone';
export interface Gear {
  sensor: Sensor;
  focal: number;
  aperture: number;
}
export const DEFAULT_GEAR: Gear = { sensor: 'full', focal: 20, aperture: 2.8 };
export const SENSORS: Array<{ id: Sensor; label: string; w: number; h: number; pitch: number }> = [
  { id: 'full', label: 'Full frame', w: 36, h: 24, pitch: 6.0 },
  { id: 'apsc', label: 'APS-C', w: 23.5, h: 15.6, pitch: 3.9 },
  { id: 'mft', label: 'Micro Four Thirds', w: 17.3, h: 13, pitch: 3.3 },
  { id: 'phone', label: 'Phone', w: 36, h: 24, pitch: 6.0 },
];
const SHUTTERS = [1, 1.3, 1.6, 2, 2.5, 3.2, 4, 5, 6, 8, 10, 13, 15, 20, 25, 30];
const ISOS = [400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800];

export interface CameraSettings {
  shutter: number;
  iso: number;
  aperture: number;
}

export function cameraSettings(gear: Gear, glow: GlowBand | null, brightMoon: boolean): CameraSettings {
  const sensor = SENSORS.find((s) => s.id === gear.sensor) ?? SENSORS[0];
  const tRaw = (35 * gear.aperture + 30 * sensor.pitch) / (gear.focal * Math.cos(29 * RAD));
  const t = [...SHUTTERS].reverse().find((s) => s <= tRaw) ?? SHUTTERS[0];
  let iso = 3200 * (gear.aperture / 2.8) ** 2 * (20 / t);
  let stops = 0;
  if (glow === 'Bright') stops -= 1;
  if (glow === 'City sky') stops -= 2;
  if (brightMoon) stops -= 1;
  iso *= 2 ** stops;
  let nearest = ISOS[0];
  ISOS.forEach((v) => {
    if (Math.abs(Math.log(v / iso)) < Math.abs(Math.log(nearest / iso))) nearest = v;
  });
  return { shutter: t, iso: nearest, aperture: gear.aperture };
}

/** Field of view in degrees for a gear set, landscape. */
export function fieldOfView(gear: Gear): { w: number; h: number } {
  const s = SENSORS.find((x) => x.id === gear.sensor) ?? SENSORS[0];
  return {
    w: (2 * Math.atan(s.w / (2 * gear.focal))) / RAD,
    h: (2 * Math.atan(s.h / (2 * gear.focal))) / RAD,
  };
}

export function directionWord(az: number): string {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round(norm360(az) / 22.5) % 16];
}

/** Angle of the band from the horizon: 0 = lying flat, 90 = standing upright. */
export function bandFromHorizon(tilt: number): number {
  return 90 - Math.abs(tilt);
}

/** Moment to picture for a night: the best time, or when the core is highest in the darkest sky if there is no window. */
export function viewMoment(n: Night, ctx: PlaceCtx): number {
  if (n.best !== null) return n.best;
  const t0 = noonOf(n.date, ctx);
  let bt = t0 + 12 * 3600;
  let bs = -Infinity;
  for (let i = 0; i < 72; i += 1) {
    const t = t0 + i * 1200;
    const sun = sunAltitude(t, ctx.lat, ctx.lon);
    const alt = coreAltAz(t, ctx.lat, ctx.lon).altitude;
    const score = (sun < -12 ? 100 : sun < -6 ? 50 : sun < 0 ? 0 : -100) + alt;
    if (score > bs) {
      bs = score;
      bt = t;
    }
  }
  return bt;
}
