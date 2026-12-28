export type WeatherSymbol =
  | 'clear'
  | 'mostly-clear'
  | 'partly-cloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy-rain'
  | 'sleet'
  | 'snow'
  | 'showers'
  | 'thunder'
  | 'hail';

export type SkyTheme =
  | 'clear-day'
  | 'clear-night'
  | 'cloudy-day'
  | 'cloudy-night'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'fog';

export interface WeatherInfo {
  label: string;
  symbol: WeatherSymbol;
}

const WMO: Record<number, WeatherInfo> = {
  0: { label: 'Clear sky', symbol: 'clear' },
  1: { label: 'Mainly clear', symbol: 'mostly-clear' },
  2: { label: 'Partly cloudy', symbol: 'partly-cloudy' },
  3: { label: 'Overcast', symbol: 'overcast' },
  45: { label: 'Fog', symbol: 'fog' },
  48: { label: 'Rime fog', symbol: 'fog' },
  51: { label: 'Light drizzle', symbol: 'drizzle' },
  53: { label: 'Drizzle', symbol: 'drizzle' },
  55: { label: 'Heavy drizzle', symbol: 'drizzle' },
  56: { label: 'Freezing drizzle', symbol: 'sleet' },
  57: { label: 'Freezing drizzle', symbol: 'sleet' },
  61: { label: 'Light rain', symbol: 'rain' },
  63: { label: 'Moderate rain', symbol: 'rain' },
  65: { label: 'Heavy rain', symbol: 'heavy-rain' },
  66: { label: 'Freezing rain', symbol: 'sleet' },
  67: { label: 'Freezing rain', symbol: 'sleet' },
  71: { label: 'Light snow', symbol: 'snow' },
  73: { label: 'Moderate snow', symbol: 'snow' },
  75: { label: 'Heavy snow', symbol: 'snow' },
  77: { label: 'Snow grains', symbol: 'snow' },
  80: { label: 'Light showers', symbol: 'showers' },
  81: { label: 'Showers', symbol: 'showers' },
  82: { label: 'Violent showers', symbol: 'heavy-rain' },
  85: { label: 'Snow showers', symbol: 'snow' },
  86: { label: 'Heavy snow showers', symbol: 'snow' },
  95: { label: 'Thunderstorm', symbol: 'thunder' },
  96: { label: 'Thunderstorm, hail', symbol: 'hail' },
  99: { label: 'Severe thunderstorm', symbol: 'hail' },
};

export function weatherInfo(code: number | null | undefined): WeatherInfo {
  if (typeof code !== 'number') return { label: 'Unavailable', symbol: 'overcast' };
  return WMO[code] ?? { label: 'Unsettled', symbol: 'overcast' };
}

export function skyTheme(code: number | null | undefined, isDay: boolean): SkyTheme {
  const symbol = weatherInfo(code).symbol;
  switch (symbol) {
    case 'clear':
    case 'mostly-clear':
      return isDay ? 'clear-day' : 'clear-night';
    case 'partly-cloudy':
      return isDay ? 'cloudy-day' : 'cloudy-night';
    case 'overcast':
      return isDay ? 'cloudy-day' : 'cloudy-night';
    case 'fog':
      return 'fog';
    case 'drizzle':
    case 'rain':
    case 'showers':
    case 'heavy-rain':
      return 'rain';
    case 'sleet':
    case 'snow':
      return 'snow';
    case 'thunder':
    case 'hail':
      return 'storm';
    default:
      return isDay ? 'cloudy-day' : 'cloudy-night';
  }
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function windDirection(degrees: number | null | undefined): string {
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return '—';
  const index = Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16;
  return COMPASS[index];
}

export function uvLabel(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unknown';
  if (value < 1) return 'Minimal';
  if (value < 3) return 'Low';
  if (value < 6) return 'Moderate';
  if (value < 8) return 'High';
  if (value < 11) return 'Very high';
  return 'Extreme';
}

export function roundTemp(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '–';
  const rounded = Math.round(value);
  return rounded === 0 ? '0' : `${rounded}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Calendar helpers that treat "YYYY-MM-DD" and "YYYY-MM-DDTHH:mm" as local wall time. */
export function parseDateParts(date: string): [number, number, number] {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}

export function parseDateTime(iso: string): Date {
  const [datePart, timePart = '00:00'] = iso.split('T');
  const [y, m, d] = parseDateParts(datePart);
  const [hh, mm] = timePart.split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
}

export function dateToUtcMs(date: string): number {
  const [y, m, d] = parseDateParts(date);
  return Date.UTC(y, m - 1, d);
}

export function shiftDate(date: string, days: number): string {
  const [y, m, d] = parseDateParts(date);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return shifted.toISOString().slice(0, 10);
}

export function dayDiff(date: string, fromDate: string): number {
  return Math.round((dateToUtcMs(date) - dateToUtcMs(fromDate)) / 86400000);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weekdayShort(date: string): string {
  return WEEKDAYS_SHORT[new Date(dateToUtcMs(date)).getUTCDay()];
}

export function weekdayLong(date: string): string {
  return WEEKDAYS[new Date(dateToUtcMs(date)).getUTCDay()];
}

export function formatShortDate(date: string): string {
  const [, m, d] = parseDateParts(date);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

/** Short month, day and year, for example "Dec 28, 2025". */
export function formatRecordDate(date: string): string {
  const [y, m, d] = parseDateParts(date);
  if (!y || !m || !d) return '';
  return `${MONTHS_SHORT[m - 1]} ${d}, ${y}`;
}

export function formatLongDate(date: string): string {
  const [, m, d] = parseDateParts(date);
  return `${weekdayLong(date)}, ${d} ${MONTHS[m - 1]}`;
}

export function formatDayLabel(date: string, todayDate: string): string {
  const diff = dayDiff(date, todayDate);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return weekdayShort(date);
}

export function formatRelativeDay(nDaysAgo: number): string {
  if (nDaysAgo === 1) return 'Yesterday';
  return `${nDaysAgo} days ago`;
}

export type TimeFormat = '12' | '24';

/** Formats a wall-clock "HH:MM" string as 24-hour or 12-hour time. */
export function formatClockTime(hhmm: string, format: TimeFormat = '24'): string {
  const [hPart = '0', mPart = '00'] = hhmm.split(':');
  const hour = Number(hPart);
  const minute = mPart.slice(0, 2).padStart(2, '0');
  if (!Number.isFinite(hour)) return hhmm;
  const normalized = ((hour % 24) + 24) % 24;
  if (format === '24') return `${String(normalized).padStart(2, '0')}:${minute}`;
  const suffix = normalized >= 12 ? 'PM' : 'AM';
  const h12 = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${h12}:${minute} ${suffix}`;
}

/** "start–end" range; 12-hour ranges share one AM/PM suffix when they match. */
export function formatClockRange(
  start: string,
  end: string,
  format: TimeFormat = '24',
  separator = '–',
): string {
  const a = formatClockTime(start, format);
  const b = formatClockTime(end, format);
  if (format === '24') return `${a}${separator}${b}`;
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}${separator}${b}` : `${a}${separator}${b}`;
}

export function formatHour(iso: string, format: TimeFormat = '24'): string {
  const part = iso.split('T')[1] ?? iso;
  const hh = part.slice(0, 2);
  const mm = part.slice(3, 5);
  return formatClockTime(`${hh}:${mm}`, format);
}

export function formatHourLabel(iso: string, format: TimeFormat = '24'): string {
  const part = iso.split('T')[1] ?? iso;
  const hh = part.slice(0, 2);
  if (format === '12') {
    const hour = Number(hh);
    if (!Number.isFinite(hour)) return iso;
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${h12} ${hour >= 12 ? 'PM' : 'AM'}`;
  }
  return formatClockTime(`${hh}:00`, '24');
}

export interface GoldenWindow {
  /** Local wall-clock "HH:MM". */
  start: string;
  end: string;
}

export interface GoldenDay {
  date: string;
  morning: GoldenWindow;
  evening: GoldenWindow;
}

function minutesOfDay(iso: string): number | null {
  const part = iso.split('T')[1];
  if (!part) return null;
  const [h, m] = part.slice(0, 5).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function clockOfMinutes(total: number): string {
  const clamped = Math.min(24 * 60 - 1, Math.max(0, Math.round(total)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/**
 * Golden hour windows for one day, from that day's sunrise and sunset.
 * Morning runs from sunrise until the sun is 6° above the horizon.
 * Evening runs from when the sun drops to 6° until sunset.
 */
export function goldenHoursForDay(
  date: string,
  latitude: number,
  sunriseIso: string,
  sunsetIso: string,
): GoldenDay | null {
  const rise = minutesOfDay(sunriseIso);
  const set = minutesOfDay(sunsetIso);
  if (rise === null || set === null || set <= rise) return null;
  const halfDay = (set - rise) / 2;
  const yearStart = `${date.slice(0, 4)}-01-01`;
  const dayOfYear = Math.round((dateToUtcMs(date) - dateToUtcMs(yearStart)) / 86400000) + 1;
  const tilt = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  const lat = (clamp(latitude, -66, 66) * Math.PI) / 180;
  const hourAngle = (altitudeDeg: number): number | null => {
    const altitude = (altitudeDeg * Math.PI) / 180;
    const value =
      (Math.sin(altitude) - Math.sin(lat) * Math.sin(tilt)) / (Math.cos(lat) * Math.cos(tilt));
    if (!Number.isFinite(value) || value < -1 || value > 1) return null;
    return Math.acos(value);
  };
  const atSunrise = hourAngle(-0.833);
  const atSix = hourAngle(6);
  let offset = Math.min(halfDay, 60);
  if (atSunrise !== null && atSix !== null && atSunrise > 0.0001) {
    offset = clamp(halfDay * (1 - atSix / atSunrise), Math.min(10, halfDay), halfDay);
  }
  return {
    date,
    morning: { start: clockOfMinutes(rise), end: clockOfMinutes(Math.min(set, rise + offset)) },
    evening: { start: clockOfMinutes(Math.max(rise, set - offset)), end: clockOfMinutes(set) },
  };
}

/** Compact coordinates: 39.237°N, 123.150°W */
export function formatCoords(latitude: number, longitude: number): string {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return '–';
  const ns = latitude >= 0 ? 'N' : 'S';
  const ew = longitude >= 0 ? 'E' : 'W';
  return `${Math.abs(latitude).toFixed(3)}°${ns}, ${Math.abs(longitude).toFixed(3)}°${ew}`;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
