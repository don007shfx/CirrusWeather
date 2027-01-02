import type { ModelId } from './models';

export type Units = 'metric' | 'imperial';

export type PlaceSource = 'gps' | 'ip' | 'search' | 'default';

export interface Place {
  id: string;
  name: string;
  admin1?: string;
  country?: string;
  countryCode?: string;
  latitude: number;
  longitude: number;
  source: PlaceSource;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

const HOURLY_FIELDS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'cloud_cover',
  'pressure_msl',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'uv_index',
  'is_day',
  'snow_depth',
  'dew_point_2m',
  'visibility',
  'snowfall',
].join(',');

const DAILY_FIELDS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'sunrise',
  'sunset',
  'moonrise',
  'moonset',
].join(',');

export const PAST_DAYS = 16;
export const FORECAST_DAYS = 16;

type NumSeries = Array<number | null>;

export interface HourlySeries {
  time: string[];
  temperature_2m: NumSeries;
  apparent_temperature: NumSeries;
  relative_humidity_2m: NumSeries;
  precipitation_probability: NumSeries;
  precipitation: NumSeries;
  weather_code: NumSeries;
  cloud_cover: NumSeries;
  pressure_msl: NumSeries;
  wind_speed_10m: NumSeries;
  wind_direction_10m: NumSeries;
  wind_gusts_10m: NumSeries;
  uv_index: NumSeries;
  is_day: NumSeries;
  /** Snow depth on the ground in metres. */
  snow_depth: NumSeries;
  /** Dew point in °C. */
  dew_point_2m: NumSeries;
  /** Visibility in metres. */
  visibility: NumSeries;
  /** Snowfall in cm per hour. */
  snowfall: NumSeries;
}

export interface DailySeries {
  time: string[];
  weather_code: NumSeries;
  temperature_2m_max: NumSeries;
  temperature_2m_min: NumSeries;
  precipitation_sum: NumSeries;
  precipitation_probability_max: NumSeries;
  wind_speed_10m_max: NumSeries;
  sunrise: string[];
  sunset: string[];
  /** Local date-time of moonrise; '' when the moon does not rise that day. */
  moonrise: string[];
  /** Local date-time of moonset; '' when the moon does not set that day. */
  moonset: string[];
}

export interface ForecastData {
  place: Place;
  modelId: ModelId;
  /** Always metric: values are converted for display by src/lib/units.ts. */
  timezone: string;
  timezoneAbbr: string;
  utcOffsetSeconds: number;
  /** Elevation of the forecast grid point in metres. */
  elevation: number | null;
  hourly: HourlySeries;
  daily: DailySeries;
  /** Index of "now" in the hourly arrays. */
  currentHourIndex: number;
  /** Index of today in the daily arrays. */
  todayIndex: number;
  /** Local wall-clock date (YYYY-MM-DD) at the time of the request. */
  localDate: string;
  /** Local wall-clock time (YYYY-MM-DDTHH:mm) at the time of the request. */
  localDateTime: string;
  fetchedAt: number;
}

interface RawForecast {
  latitude?: number;
  longitude?: number;
  elevation?: number;
  timezone?: string;
  timezone_abbreviation?: string;
  utc_offset_seconds?: number;
  hourly?: Partial<Record<keyof HourlySeries, Array<number | string | null>>>;
  daily?: Partial<Record<keyof DailySeries, Array<number | string | null>>>;
  reason?: string;
  error?: boolean;
}

// Label built from the real UTC offset, because the weather service's own
// abbreviation can be stale (it said GMT-7 for Alberta, which is UTC-6 all year).
function zoneLabel(zone: string | undefined, offsetSeconds: number): string {
  const sign = offsetSeconds < 0 ? '-' : '+';
  const abs = Math.abs(offsetSeconds);
  const h = Math.floor(abs / 3600);
  const m = Math.round((abs % 3600) / 60);
  const utc = offsetSeconds === 0 ? 'UTC' : `UTC${sign}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
  return zone === 'America/Edmonton' || zone === 'America/Regina' ? 'UTC-6' : utc;
}

function toNumSeries(values: Array<number | string | null> | undefined): NumSeries {
  if (!Array.isArray(values)) return [];
  return values.map((value) => {
    if (value === null || value === undefined || value === '') return null;
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? num : null;
  });
}

function toStrSeries(values: Array<number | string | null> | undefined): string[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => (value === null || value === undefined ? '' : String(value)));
}

function nearestHourIndex(times: string[], target: string): number {
  if (!times.length) return 0;
  let best = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i += 1) {
    const t = Date.parse(`${times[i]}Z`);
    const diff = Math.abs(t - Date.parse(`${target}Z`));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

export async function fetchForecast(
  place: Place,
  modelId: ModelId,
  signal?: AbortSignal,
): Promise<ForecastData> {
  const params = new URLSearchParams({
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    hourly: HOURLY_FIELDS,
    daily: DAILY_FIELDS,
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    models: modelId,
    timezone: 'auto',
  });

  let response: Response;
  try {
    response = await fetch(`${FORECAST_ENDPOINT}?${params.toString()}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('Could not reach the weather service. Check your connection and try again.');
  }

  let raw: RawForecast;
  try {
    raw = (await response.json()) as RawForecast;
  } catch {
    throw new ApiError('The weather service sent an unexpected response.', response.status);
  }

  if (!response.ok || raw.error) {
    throw new ApiError(response.status === 429 ? 'The forecast service is busy.' : raw.reason || `Forecast request failed (${response.status}).`, response.status);
  }
  if (!raw.hourly?.time || !raw.daily?.time || raw.hourly.time.length === 0) {
    throw new ApiError('No forecast data is available for this place and model.', response.status);
  }

  const fetchedAt = Date.now();
  const utcOffsetSeconds = raw.utc_offset_seconds ?? 0;
  const shiftedNow = new Date(fetchedAt + utcOffsetSeconds * 1000).toISOString();
  const localDate = shiftedNow.slice(0, 10);
  const localDateTime = shiftedNow.slice(0, 16);

  const hourlyTime = toStrSeries(raw.hourly.time);
  const dailyTime = toStrSeries(raw.daily.time);
  const hourly: HourlySeries = {
    time: hourlyTime,
    temperature_2m: toNumSeries(raw.hourly.temperature_2m),
    apparent_temperature: toNumSeries(raw.hourly.apparent_temperature),
    relative_humidity_2m: toNumSeries(raw.hourly.relative_humidity_2m),
    precipitation_probability: toNumSeries(raw.hourly.precipitation_probability),
    precipitation: toNumSeries(raw.hourly.precipitation),
    weather_code: toNumSeries(raw.hourly.weather_code),
    cloud_cover: toNumSeries(raw.hourly.cloud_cover),
    pressure_msl: toNumSeries(raw.hourly.pressure_msl),
    wind_speed_10m: toNumSeries(raw.hourly.wind_speed_10m),
    wind_direction_10m: toNumSeries(raw.hourly.wind_direction_10m),
    wind_gusts_10m: toNumSeries(raw.hourly.wind_gusts_10m),
    uv_index: toNumSeries(raw.hourly.uv_index),
    is_day: toNumSeries(raw.hourly.is_day),
    snow_depth: toNumSeries(raw.hourly.snow_depth),
    dew_point_2m: toNumSeries(raw.hourly.dew_point_2m),
    visibility: toNumSeries(raw.hourly.visibility),
    snowfall: toNumSeries(raw.hourly.snowfall),
  };
  const daily: DailySeries = {
    time: dailyTime,
    weather_code: toNumSeries(raw.daily.weather_code),
    temperature_2m_max: toNumSeries(raw.daily.temperature_2m_max),
    temperature_2m_min: toNumSeries(raw.daily.temperature_2m_min),
    precipitation_sum: toNumSeries(raw.daily.precipitation_sum),
    precipitation_probability_max: toNumSeries(raw.daily.precipitation_probability_max),
    wind_speed_10m_max: toNumSeries(raw.daily.wind_speed_10m_max),
    sunrise: toStrSeries(raw.daily.sunrise),
    sunset: toStrSeries(raw.daily.sunset),
    moonrise: toStrSeries(raw.daily.moonrise),
    moonset: toStrSeries(raw.daily.moonset),
  };

  // Closest hourly step to local wall-clock "now".
  let currentHourIndex = 0;
  for (let i = 0; i < hourlyTime.length; i += 1) {
    if (hourlyTime[i] <= localDateTime) currentHourIndex = i;
    else break;
  }
  if (hourlyTime.length && localDateTime > hourlyTime[hourlyTime.length - 1]) {
    currentHourIndex = hourlyTime.length - 1;
  }
  let todayIndex = dailyTime.indexOf(localDate);
  if (todayIndex === -1) todayIndex = Math.min(Math.max(PAST_DAYS, 0), Math.max(dailyTime.length - 1, 0));

  return {
    place,
    modelId,
    // Alberta is permanently UTC-6; Regina has the same rule and the device clock database knows it.
    timezone: raw.timezone === 'America/Edmonton' ? 'America/Regina' : raw.timezone || 'UTC',
    timezoneAbbr: zoneLabel(raw.timezone, utcOffsetSeconds),
    utcOffsetSeconds,
    elevation: typeof raw.elevation === 'number' && Number.isFinite(raw.elevation) ? raw.elevation : null,
    hourly,
    daily,
    currentHourIndex,
    todayIndex,
    localDate,
    localDateTime,
    fetchedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Places                                                              */
/* ------------------------------------------------------------------ */

export const DEFAULT_PLACE: Place = {
  id: 'default-berlin',
  name: 'Berlin',
  admin1: 'Berlin',
  country: 'Germany',
  countryCode: 'DE',
  latitude: 52.52,
  longitude: 13.405,
  source: 'default',
};

interface GeocodeResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
  country_code?: string;
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const params = new URLSearchParams({
    name: trimmed,
    count: '8',
    language: 'en',
    format: 'json',
  });
  let response: Response;
  try {
    response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('Could not search right now. Check your connection.');
  }
  if (!response.ok) throw new ApiError('Search is unavailable right now.', response.status);
  const payload = (await response.json()) as { results?: GeocodeResult[] };
  const results = Array.isArray(payload.results) ? payload.results : [];
  return results
    .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
    .map((item) => ({
      id: `geo-${item.id}`,
      name: item.name,
      admin1: item.admin1 && item.admin1 !== item.name ? item.admin1 : undefined,
      country: item.country,
      countryCode: item.country_code,
      latitude: item.latitude,
      longitude: item.longitude,
      source: 'search' as const,
    }));
}

export interface NearbyPlaces {
  /** What the search was matched to on the map, when that is known. */
  target: { name: string; latitude: number; longitude: number } | null;
  places: Place[];
}

export function kmBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * For a real place the forecast geocoder does not list: find it on the map, then return the three
 * closest named towns or cities. Forecasts work at any coordinates, so each option is usable.
 */
export async function findNearbyPlaces(query: string, signal?: AbortSignal): Promise<NearbyPlaces> {
  const located = await fetch(
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&addressdetails=1&accept-language=en`,
    { signal },
  ).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Array<{ lat: string; lon: string; display_name: string; name?: string; address?: Record<string, string> }>;
  const hit = located[0];
  const lat = hit ? Number(hit.lat) : NaN;
  const lon = hit ? Number(hit.lon) : NaN;
  if (!hit || !Number.isFinite(lat) || !Number.isFinite(lon)) return { target: null, places: [] };
  const target = { name: hit.name || hit.display_name.split(',')[0], latitude: lat, longitude: lon };
  const found: Place[] = [];
  for (const radiusKm of [40, 120, 300]) {
    const r = radiusKm * 1000;
    const q = `[out:json][timeout:15];node["place"~"^(city|town|village)$"]["name"](around:${r},${lat.toFixed(3)},${lon.toFixed(3)});out 80;`;
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: `data=${encodeURIComponent(q)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
      });
      if (!res.ok) break;
      const json = (await res.json()) as { elements?: Array<{ id: number; lat: number; lon: number; tags?: { name?: string } }> };
      const seen = new Set<string>();
      const list = (json.elements ?? [])
        .filter((e) => e.tags?.name && Number.isFinite(e.lat) && Number.isFinite(e.lon))
        .map((e) => ({ e, d: kmBetween(lat, lon, e.lat, e.lon) }))
        .sort((a, b) => a.d - b.d);
      for (const { e } of list) {
        const name = e.tags?.name as string;
        if (seen.has(name)) continue;
        seen.add(name);
        found.push({
          id: `near-${e.id}`,
          name,
          admin1: hit.address?.state || hit.address?.province || undefined,
          country: hit.address?.country,
          countryCode: hit.address?.country_code?.toUpperCase(),
          latitude: e.lat,
          longitude: e.lon,
          source: 'search',
        });
        if (found.length === 3) break;
      }
      if (found.length >= 3) break;
    } catch {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      break;
    }
  }
  if (found.length === 0) {
    // The map could not list towns: the searched spot itself still has a forecast.
    found.push({
      id: `near-${lat.toFixed(3)}-${lon.toFixed(3)}`,
      name: target.name,
      admin1: hit.address?.state || hit.address?.province || undefined,
      country: hit.address?.country,
      countryCode: hit.address?.country_code?.toUpperCase(),
      latitude: lat,
      longitude: lon,
      source: 'search',
    });
  }
  return { target, places: found };
}

interface ReverseGeocodeResponse {
  city?: string;
  locality?: string;
  principalSubdivision?: string;
  countryName?: string;
  countryCode?: string;
}

export async function placeFromCoords(
  latitude: number,
  longitude: number,
  source: 'gps',
): Promise<Place> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    const response = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude.toFixed(5)}&longitude=${longitude.toFixed(5)}&localityLanguage=en`,
      { signal: controller.signal },
    );
    window.clearTimeout(timer);
    if (!response.ok) throw new Error('reverse geocode failed');
    const raw = (await response.json()) as ReverseGeocodeResponse;
    const name = raw.city || raw.locality || raw.principalSubdivision || 'Current location';
    const admin1 = raw.principalSubdivision && raw.principalSubdivision !== name ? raw.principalSubdivision : undefined;
    return {
      id: `gps-${latitude.toFixed(2)}-${longitude.toFixed(2)}`,
      name,
      admin1,
      country: raw.countryName,
      countryCode: raw.countryCode,
      latitude,
      longitude,
      source,
    };
  } catch {
    return {
      id: `gps-${latitude.toFixed(2)}-${longitude.toFixed(2)}`,
      name: 'Current location',
      admin1: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`,
      latitude,
      longitude,
      source,
    };
  }
}

interface IpLocateResponse {
  success?: boolean;
  city?: string;
  region?: string;
  country?: string;
  country_code?: string;
  latitude?: number;
  longitude?: number;
}

/** Coarse, permission-free fallback used only when GPS is unavailable. */
export async function locateByNetwork(): Promise<Place | null> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const response = await fetch('https://ipwho.is/', { signal: controller.signal });
    window.clearTimeout(timer);
    if (!response.ok) return null;
    const raw = (await response.json()) as IpLocateResponse;
    if (!raw.success || !Number.isFinite(raw.latitude) || !Number.isFinite(raw.longitude)) return null;
    const latitude = raw.latitude as number;
    const longitude = raw.longitude as number;
    const name = raw.city || raw.region || raw.country || 'Approximate location';
    return {
      id: `ip-${latitude.toFixed(2)}-${longitude.toFixed(2)}`,
      name,
      admin1: raw.region && raw.region !== name ? raw.region : undefined,
      country: raw.country,
      countryCode: raw.country_code,
      latitude,
      longitude,
      source: 'ip',
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Radar                                                               */
/* ------------------------------------------------------------------ */

export type RadarSource = 'rainviewer' | 'librewxr';

export const RADAR_SOURCES: Record<RadarSource, { label: string; metadataUrl: string; fallbackHost: string }> = {
  rainviewer: {
    label: 'RainViewer',
    metadataUrl: 'https://api.rainviewer.com/public/weather-maps.json',
    fallbackHost: 'https://tilecache.rainviewer.com',
  },
  librewxr: {
    label: 'LibreWXR',
    metadataUrl: 'https://api.librewxr.net/public/weather-maps.json',
    fallbackHost: 'https://api.librewxr.net',
  },
};

export interface RadarFrame {
  time: number;
  path: string;
  forecast: boolean;
}

export interface RadarData {
  source: RadarSource;
  host: string;
  frames: RadarFrame[];
}

interface RawRadar {
  host?: string;
  radar?: {
    past?: Array<{ time: number; path: string }>;
    nowcast?: Array<{ time: number; path: string }>;
  };
  satellite?: {
    infrared?: Array<{ time: number; path: string }>;
  };
}

const radarCache: Partial<Record<RadarSource, { data: RadarData; fetchedAt: number }>> = {};

export async function fetchRadarFrames(
  source: RadarSource = 'rainviewer',
  signal?: AbortSignal,
  force = false,
): Promise<RadarData> {
  const cached = radarCache[source];
  if (!force && cached && Date.now() - cached.fetchedAt < 4 * 60 * 1000) {
    return cached.data;
  }
  const config = RADAR_SOURCES[source];
  let response: Response;
  try {
    response = await fetch(config.metadataUrl, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(`Could not load ${config.label} radar frames. Check your connection.`);
  }
  if (!response.ok) throw new ApiError(`${config.label} radar is unavailable right now.`, response.status);
  let raw: RawRadar;
  try {
    raw = (await response.json()) as RawRadar;
  } catch {
    throw new ApiError(`${config.label} sent an unexpected response.`, response.status);
  }
  const host = raw.host || config.fallbackHost;
  const past = (raw.radar?.past ?? []).map((frame) => ({ ...frame, forecast: false }));
  const nowcast = (raw.radar?.nowcast ?? []).map((frame) => ({ ...frame, forecast: true }));
  const frames = [...past, ...nowcast].filter((frame) => frame.path && Number.isFinite(frame.time));
  if (!frames.length) throw new ApiError(`No ${config.label} radar frames are available right now.`);
  const data: RadarData = { source, host, frames };
  radarCache[source] = { data, fetchedAt: Date.now() };
  return data;
}

export function radarTileUrl(radar: RadarData, frame: RadarFrame): string {
  return `${radar.host}${frame.path}/256/{z}/{x}/{y}/4/1_1.png`;
}

export interface InfraredClouds {
  source: RadarSource;
  host: string;
  frames: RadarFrame[];
}

const infraredCache: Partial<Record<RadarSource, { data: InfraredClouds; fetchedAt: number }>> = {};

async function fetchInfraredSource(source: RadarSource, signal?: AbortSignal): Promise<InfraredClouds> {
  const config = RADAR_SOURCES[source];
  let response: Response;
  try {
    response = await fetch(config.metadataUrl, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(`Could not load ${config.label} infrared clouds. Check your connection.`);
  }
  if (!response.ok) throw new ApiError(`${config.label} infrared clouds are unavailable right now.`, response.status);
  let raw: RawRadar;
  try {
    raw = (await response.json()) as RawRadar;
  } catch {
    throw new ApiError(`${config.label} sent an unexpected response.`, response.status);
  }
  const host = raw.host || config.fallbackHost;
  const frames = (raw.satellite?.infrared ?? [])
    .filter((frame) => frame.path && Number.isFinite(frame.time))
    .map((frame) => ({ ...frame, forecast: false }));
  if (!frames.length) throw new ApiError(`No ${config.label} infrared clouds are available right now.`);
  return { source, host, frames };
}

/**
 * Infrared satellite frames (black-and-white cloud-top imagery) for the Weather
 * radar cloud layer. LibreWXR is tried first because RainViewer's public
 * metadata can list an empty infrared set; RainViewer is the fallback.
 */
export async function fetchInfraredClouds(signal?: AbortSignal, force = false): Promise<InfraredClouds> {
  const order: RadarSource[] = ['librewxr', 'rainviewer'];
  if (!force) {
    for (const source of order) {
      const cached = infraredCache[source];
      if (cached && Date.now() - cached.fetchedAt < 4 * 60 * 1000) return cached.data;
    }
  }
  let lastError: unknown = null;
  for (const source of order) {
    try {
      const data = await fetchInfraredSource(source, signal);
      infraredCache[source] = { data, fetchedAt: Date.now() };
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError('Infrared satellite clouds are unavailable right now.');
}

export function infraredTileUrl(clouds: InfraredClouds, frame: RadarFrame): string {
  return `${clouds.host}${frame.path}/256/{z}/{x}/{y}/0/0_0.png`;
}

/* ------------------------------------------------------------------ */
/* Wind field                                                          */
/* ------------------------------------------------------------------ */

export interface WindBounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

export interface WindGrid {
  cols: number;
  rows: number;
  south: number;
  north: number;
  west: number;
  east: number;
  /** Eastward wind component (m/s) on a row-major grid, north row first. */
  u: Float32Array;
  /** Northward wind component (m/s) on a row-major grid, north row first. */
  v: Float32Array;
  /** Wind speed in m/s, same layout. */
  speed: Float32Array;
  speedLabel: string;
  speedFactor: number;
  time: string;
}

export const WIND_COLS = 16;
export const WIND_ROWS = 12;

interface RawWindPoint {
  latitude?: number;
  longitude?: number;
  hourly?: {
    time?: string[];
    wind_speed_10m?: Array<number | null>;
    wind_direction_10m?: Array<number | null>;
  };
  reason?: string;
}

/** Normalises map bounds into a grid-friendly box with a capped span. */
export function normaliseWindBounds(bounds: WindBounds, centerLat: number, centerLng: number): WindBounds {
  const halfLon = Math.min(150, Math.max(2, (bounds.east - bounds.west) / 2));
  const halfLat = Math.min(60, Math.max(2, (bounds.north - bounds.south) / 2));
  let west = centerLng - halfLon * 1.08;
  let east = centerLng + halfLon * 1.08;
  if (west < -180) {
    west += 360;
    east += 360;
  }
  if (east > 180) {
    west -= 360;
    east -= 360;
  }
  const north = Math.min(85, centerLat + halfLat * 1.08);
  const south = Math.max(-85, centerLat - halfLat * 1.08);
  return { south, north, west, east };
}

export async function fetchWindGrid(
  bounds: WindBounds,
  modelId: ModelId,
  units: Units,
  signal?: AbortSignal,
): Promise<WindGrid> {
  const { cols, rows } = { cols: WIND_COLS, rows: WIND_ROWS };
  const lats: string[] = [];
  const lons: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    const lat = bounds.south + ((bounds.north - bounds.south) * r) / (rows - 1);
    for (let c = 0; c < cols; c += 1) {
      const lon = bounds.west + ((bounds.east - bounds.west) * c) / (cols - 1);
      lats.push(lat.toFixed(3));
      lons.push(lon.toFixed(3));
    }
  }
  const params = new URLSearchParams({
    latitude: lats.join(','),
    longitude: lons.join(','),
    hourly: 'wind_speed_10m,wind_direction_10m',
    past_days: '1',
    forecast_days: '2',
    timezone: 'GMT',
    models: modelId,
  });
  if (units === 'imperial') params.set('wind_speed_unit', 'mph');

  let response: Response;
  try {
    response = await fetch(`${FORECAST_ENDPOINT}?${params.toString()}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('Could not load the wind field. Check your connection.');
  }
  let payload: RawWindPoint[] | RawWindPoint;
  try {
    payload = (await response.json()) as RawWindPoint[] | RawWindPoint;
  } catch {
    throw new ApiError('The wind service sent an unexpected response.', response.status);
  }
  if (!response.ok) {
    const reason = Array.isArray(payload) ? payload[0]?.reason : payload?.reason;
    throw new ApiError(response.status === 429 ? 'Wind data is unavailable right now.' : reason || 'Wind data is unavailable for this model.', response.status);
  }
  const points = Array.isArray(payload) ? payload : [payload];
  if (points.length < cols * rows) {
    throw new ApiError('Incomplete wind data for this map view.');
  }

  const firstTimes = points[0]?.hourly?.time ?? [];
  const nowUtc = `${new Date().toISOString().slice(0, 13)}:00`;
  const timeIndex = nearestHourIndex(firstTimes, nowUtc);
  const speedFactor = units === 'imperial' ? 2.236936 : 3.6;
  const u = new Float32Array(cols * rows);
  const v = new Float32Array(cols * rows);
  const speed = new Float32Array(cols * rows);

  for (let i = 0; i < cols * rows; i += 1) {
    const hourly = points[i]?.hourly;
    const rawSpeed = hourly?.wind_speed_10m?.[timeIndex] ?? 0;
    const rawDir = hourly?.wind_direction_10m?.[timeIndex] ?? 0;
    const speedMps = Math.max(0, Number.isFinite(rawSpeed) ? rawSpeed : 0) / speedFactor;
    const rad = ((Number.isFinite(rawDir) ? rawDir : 0) * Math.PI) / 180;
    // Meteorological direction is where the wind comes from.
    const uu = -speedMps * Math.sin(rad);
    const vv = -speedMps * Math.cos(rad);
    // Store north row first for simpler bilinear lookups.
    const srcRow = Math.floor(i / cols);
    const dstRow = rows - 1 - srcRow;
    const col = i % cols;
    const dst = dstRow * cols + col;
    u[dst] = uu;
    v[dst] = vv;
    speed[dst] = speedMps;
  }

  return {
    cols,
    rows,
    ...bounds,
    u,
    v,
    speed,
    speedLabel: units === 'imperial' ? 'mph' : 'km/h',
    speedFactor,
    time: firstTimes[timeIndex] ?? nowUtc,
  };
}
