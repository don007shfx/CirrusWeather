/*
 * Sun and moon times for the Now tab and its 14-day schedule:
 * peak sun (solar noon), peak moon (lunar transit) and time above the horizon.
 * All maths runs on the device; no extra network request.
 */

const RAD = Math.PI / 180;
const DAY_SECONDS = 86400;

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

/** UTC offset of a place on a local calendar date (follows daylight saving time). */
const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, number>();
const clockFormatters = new Map<string, Intl.DateTimeFormat>();

export function offsetSecondsForDate(date: string, timeZone: string, fallbackSeconds: number): number {
  const key = `${timeZone}|${date}`;
  const hit = offsetCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const utcNoon = Date.parse(`${date}T12:00:00Z`);
    if (!Number.isFinite(utcNoon)) return fallbackSeconds;
    let fmt = offsetFormatters.get(timeZone);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      offsetFormatters.set(timeZone, fmt);
    }
    const parts = fmt.formatToParts(new Date(utcNoon));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const localAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    const out = Math.round((localAsUtc - utcNoon) / 1000);
    offsetCache.set(key, out);
    return out;
  } catch {
    return fallbackSeconds;
  }
}

/** Local wall-clock "HH:MM" for an epoch time in the place's time zone. */
export function localClockAt(epochSeconds: number, timeZone: string, fallbackOffsetSeconds = 0): string {
  try {
    let f = clockFormatters.get(timeZone);
    if (!f) {
      f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      clockFormatters.set(timeZone, f);
    }
    const parts = f.formatToParts(new Date(epochSeconds * 1000));
    const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
    const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
    return `${hour}:${minute}`;
  } catch {
    return new Date((epochSeconds + fallbackOffsetSeconds) * 1000).toISOString().slice(11, 16);
  }
}

/** Minutes that the equation of time adds to mean solar time (NOAA formula). */
function equationOfTimeMinutes(epochSeconds: number): number {
  const date = new Date(epochSeconds * 1000);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - yearStart) / 86400000;
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear + (hour - 12) / 24);
  return (
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma))
  );
}

/**
 * Local wall-clock "HH:MM" when the sun reaches its highest point on a date.
 * This is solar noon: the sun crosses the place's meridian.
 */
export function sunPeakTime(
  date: string,
  longitude: number,
  timeZone: string,
  fallbackOffsetSeconds: number,
): string {
  const offset = offsetSecondsForDate(date, timeZone, fallbackOffsetSeconds);
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000 - offset;
  if (!Number.isFinite(dayStart)) return '';
  const approx = dayStart + 43200;
  const utcMinutes = ((((approx % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS) / 60);
  // True solar time = UTC time + equation of time + 4 minutes per degree of longitude.
  let delta = 720 - (utcMinutes + equationOfTimeMinutes(approx) + 4 * longitude);
  delta = ((((delta + 720) % 1440) + 1440) % 1440) - 720;
  return localClockAt(approx + delta * 60, timeZone, offset);
}

interface MoonEquatorial {
  /** Right ascension in degrees. */
  raDeg: number;
  /** Declination in radians. */
  decRad: number;
  /** Ecliptic longitude and latitude in degrees. */
  lambdaDeg: number;
  betaDeg: number;
}

function sinDeg(deg: number): number {
  return Math.sin(deg * RAD);
}

/** Low-precision geocentric moon position (Meeus, main periodic terms). */
function moonEquatorial(epochSeconds: number): MoonEquatorial {
  const d = epochSeconds / DAY_SECONDS + 2440587.5 - 2451545.0;
  const L = 218.3164477 + 13.17639648 * d;
  const D = 297.8501921 + 12.19074912 * d;
  const M = 357.5291092 + 0.98560028 * d;
  const Mp = 134.9633964 + 13.06499295 * d;
  const F = 93.272095 + 13.22935024 * d;

  const lambda =
    L +
    6.288774 * sinDeg(Mp) +
    1.274027 * sinDeg(2 * D - Mp) +
    0.658314 * sinDeg(2 * D) +
    0.213618 * sinDeg(2 * Mp) -
    0.185116 * sinDeg(M) -
    0.114332 * sinDeg(2 * F) +
    0.058793 * sinDeg(2 * D - 2 * Mp) +
    0.057066 * sinDeg(2 * D - M - Mp) +
    0.053322 * sinDeg(2 * D + Mp) +
    0.045758 * sinDeg(2 * D - M) -
    0.040923 * sinDeg(M - Mp) -
    0.03472 * sinDeg(D) -
    0.030383 * sinDeg(M + Mp) +
    0.015327 * sinDeg(2 * D - 2 * F) -
    0.012528 * sinDeg(Mp + 2 * F) +
    0.01098 * sinDeg(Mp - 2 * F) +
    0.010675 * sinDeg(4 * D - Mp) +
    0.010034 * sinDeg(3 * Mp);
  const beta =
    5.128122 * sinDeg(F) +
    0.280602 * sinDeg(Mp + F) +
    0.277693 * sinDeg(Mp - F) +
    0.173237 * sinDeg(2 * D - F) +
    0.055413 * sinDeg(2 * D - Mp + F) +
    0.046271 * sinDeg(2 * D - Mp - F) +
    0.032573 * sinDeg(2 * D + F) +
    0.017198 * sinDeg(2 * Mp + F) +
    0.009266 * sinDeg(2 * D + Mp - F) +
    0.008822 * sinDeg(2 * Mp - F);

  const eps = (23.4392911 - 0.0000004 * d) * RAD;
  const lambdaRad = lambda * RAD;
  const betaRad = beta * RAD;
  const ra = Math.atan2(
    Math.sin(lambdaRad) * Math.cos(eps) - Math.tan(betaRad) * Math.sin(eps),
    Math.cos(lambdaRad),
  );
  const dec = Math.asin(
    Math.sin(betaRad) * Math.cos(eps) + Math.cos(betaRad) * Math.sin(eps) * Math.sin(lambdaRad),
  );
  return { raDeg: normalizeDegrees(ra / RAD), decRad: dec, lambdaDeg: normalizeDegrees(lambda), betaDeg: beta };
}

/** Greenwich mean sidereal time in degrees. */
export function gmstDegrees(epochSeconds: number): number {
  const d = epochSeconds / DAY_SECONDS + 2440587.5 - 2451545.0;
  const T = d / 36525;
  return normalizeDegrees(
    280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - (T * T * T) / 38710000,
  );
}

/** Ecliptic longitude and latitude of the moon in degrees. */
export function moonEclipticDeg(epochSeconds: number): { lambda: number; beta: number } {
  const m = moonEquatorial(epochSeconds);
  return { lambda: m.lambdaDeg, beta: m.betaDeg };
}

/** Local hour angle of the moon in degrees (0 when the moon is highest). */
function moonHourAngle(epochSeconds: number, longitude: number): number {
  return normalizeDegrees(gmstDegrees(epochSeconds) + longitude - moonEquatorial(epochSeconds).raDeg);
}

/** Height of the moon above the horizon in degrees. */
export function moonAltitudeDegrees(epochSeconds: number, latitude: number, longitude: number): number {
  const moon = moonEquatorial(epochSeconds);
  const hourAngle = moonHourAngle(epochSeconds, longitude) * RAD;
  const lat = latitude * RAD;
  const altitude = Math.asin(
    Math.sin(lat) * Math.sin(moon.decRad) + Math.cos(lat) * Math.cos(moon.decRad) * Math.cos(hourAngle),
  );
  return altitude / RAD;
}

/**
 * Local wall-clock "HH:MM" when the moon is highest on a date, or '' when the
 * moon has no highest point inside that local day.
 */
export function moonPeakTime(
  date: string,
  longitude: number,
  timeZone: string,
  fallbackOffsetSeconds: number,
): string {
  const offset = offsetSecondsForDate(date, timeZone, fallbackOffsetSeconds);
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000 - offset;
  if (!Number.isFinite(dayStart)) return '';
  const step = 300;
  let previousTime = dayStart;
  let previousAngle = moonHourAngle(previousTime, longitude);
  for (let t = dayStart + step; t <= dayStart + DAY_SECONDS; t += step) {
    const angle = moonHourAngle(t, longitude);
    // The hour angle grows with time. It passes 360 → 0 at the peak.
    if (angle < previousAngle && previousAngle - angle > 180) {
      const fraction = (360 - previousAngle) / (angle + 360 - previousAngle);
      return localClockAt(previousTime + fraction * (t - previousTime), timeZone, offset);
    }
    previousTime = t;
    previousAngle = angle;
  }
  return '';
}

/** Minutes-of-day from an ISO date-time or "HH:MM" clock string. */
function clockMinutes(value: string): number | null {
  const match = /T(\d{2}):(\d{2})/.exec(value) ?? /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

/** Minutes of sunlight from the sunrise and sunset times of one day. */
export function daylightMinutes(sunriseIso: string, sunsetIso: string): number | null {
  const rise = clockMinutes(sunriseIso);
  const set = clockMinutes(sunsetIso);
  if (rise === null || set === null || set <= rise) return null;
  return set - rise;
}

/**
 * Minutes the moon is above the horizon in one local day, from that day's
 * moonrise and moonset. When both are missing (the moon stays up or stays
 * down all day), the moon's height at local noon decides.
 */
export function moonlightMinutes(
  date: string,
  moonriseIso: string,
  moonsetIso: string,
  latitude: number,
  longitude: number,
  timeZone: string,
  fallbackOffsetSeconds: number,
): number | null {
  const rise = clockMinutes(moonriseIso);
  const set = clockMinutes(moonsetIso);
  if (rise !== null && set !== null) {
    // Moonset before moonrise means the moon was up since the day started.
    return set > rise ? set - rise : set + (1440 - rise);
  }
  if (set !== null) return set;
  if (rise !== null) return 1440 - rise;
  const offset = offsetSecondsForDate(date, timeZone, fallbackOffsetSeconds);
  const localNoon = Date.parse(`${date}T12:00:00Z`) / 1000 - offset;
  if (!Number.isFinite(localNoon)) return null;
  return moonAltitudeDegrees(localNoon, latitude, longitude) > -0.833 ? 1440 : 0;
}

/** "9h 18m" from a number of minutes; '' when the value is unknown. */
export function formatDuration(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '';
  const rounded = Math.max(0, Math.round(minutes));
  return `${Math.floor(rounded / 60)}h ${rounded % 60}m`;
}

/** Short month and day, for example "Dec 27". */
export function monthDayLabel(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) return date;
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
      new Date(ms),
    );
  } catch {
    return date;
  }
}

/** Height and compass bearing of the moon (azimuth 0 = north, 90 = east). */
export function moonAltAz(
  epochSeconds: number,
  latitude: number,
  longitude: number,
): { altitude: number; azimuth: number } {
  const moon = moonEquatorial(epochSeconds);
  const hourAngle = moonHourAngle(epochSeconds, longitude) * RAD;
  const lat = latitude * RAD;
  const sinAlt = Math.sin(lat) * Math.sin(moon.decRad) + Math.cos(lat) * Math.cos(moon.decRad) * Math.cos(hourAngle);
  const altitude = Math.asin(sinAlt);
  const azimuth = Math.atan2(
    -Math.sin(hourAngle) * Math.cos(moon.decRad),
    Math.sin(moon.decRad) * Math.cos(lat) - Math.cos(moon.decRad) * Math.sin(lat) * Math.cos(hourAngle),
  );
  return { altitude: altitude / RAD, azimuth: normalizeDegrees(azimuth / RAD) };
}
