/*
 * Live weather sensors (weather stations) near a place with their current
 * readings. In Canada the stations and latest observations come from the
 * Environment and Climate Change Canada SWOB data on the MSC GeoMet API
 * (api.weather.gc.ca). In the United States they come from the National
 * Weather Service API (api.weather.gov). Elsewhere the app finds nearby
 * airports with ICAO codes in OpenStreetMap and reads their current METAR
 * reports from metars.eu. None needs an API key. A selected sensor anchors
 * the current readings and shifts forecast temperatures.
 */

import type { DailySeries, ForecastData, HourlySeries } from './api';
import { weatherInfo } from './weather';

export interface WeatherSensor {
  /** Station code, for example KOSU or EDDB. */
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  /** Current temperature in °C. */
  tempC: number;
  dewpointC: number | null;
  windDir: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  visibilityM: number | null;
  pressureHpa: number | null;
  cloudCover: number | null;
  weatherCode: number | null;
  condition: string;
  /** Observation time in milliseconds since epoch. */
  observedAt: number;
}

const KNOTS_TO_KMH = 1.852;
const MAX_DISTANCE_KM = 80;
const MAX_SENSORS = 8;
const NWS_HEADERS = { Accept: 'application/geo+json' };
const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const METARS_EU_ENDPOINT = 'https://metars.eu/api/metars';

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** WMO weather code from METAR weather group codes and sky cover. */
function weatherCodeFromMetar(groups: string, cover: string | undefined): number {
  const text = groups.toUpperCase();
  const heavy = text.includes('+');
  const light = text.includes('-');
  if (text.includes('TS')) return 95;
  if (text.includes('FZ')) return 66;
  if (text.includes('SH')) {
    if (text.includes('SN')) return 85;
    return 81;
  }
  if (text.includes('SN') || text.includes('SG')) return heavy ? 75 : light ? 71 : 73;
  if (text.includes('RA')) return heavy ? 65 : light ? 61 : 63;
  if (text.includes('DZ')) return light ? 51 : 53;
  if (text.includes('FG') || text.includes('BR') || text.includes('HZ')) return 45;
  switch ((cover ?? '').toUpperCase()) {
    case 'CLR':
    case 'SKC':
    case 'CAVOK':
    case 'NSC':
    case 'NCD':
      return 0;
    case 'FEW':
      return 1;
    case 'SCT':
      return 2;
    default:
      return 3;
  }
}

/** WMO weather code from a plain-English condition such as "Light Rain". */
function codeFromText(text: string | null | undefined): number {
  const t = (text ?? '').toLowerCase();
  if (t.includes('thunder')) return 95;
  if (t.includes('freezing rain')) return 66;
  if (t.includes('freezing drizzle')) return 56;
  if (t.includes('heavy rain')) return 65;
  if (t.includes('light rain')) return 61;
  if (t.includes('showers')) return 80;
  if (t.includes('rain')) return 63;
  if (t.includes('heavy snow')) return 75;
  if (t.includes('light snow')) return 71;
  if (t.includes('snow')) return 73;
  if (t.includes('sleet') || t.includes('ice pellets')) return 66;
  if (t.includes('drizzle')) return 53;
  if (t.includes('fog') || t.includes('mist') || t.includes('haze')) return 45;
  if (t.includes('partly')) return 2;
  if (t.includes('overcast') || t.includes('cloudy')) return 3;
  if (t.includes('clear') || t.includes('sunny')) return 0;
  if (t.includes('fair')) return 1;
  return 3;
}

const COVER_PERCENT: Record<string, number> = {
  CLR: 0,
  SKC: 0,
  NSC: 0,
  NCD: 0,
  CAVOK: 0,
  FEW: 20,
  SCT: 40,
  BKN: 75,
  OVC: 100,
  VV: 100,
};

function coverFromText(text: string | null | undefined): number | null {
  const t = (text ?? '').toLowerCase();
  if (!t) return null;
  if (t.includes('overcast')) return 100;
  if (t.includes('mostly cloudy')) return 75;
  if (t.includes('partly')) return 40;
  if (t.includes('cloudy')) return 75;
  if (t.includes('clear') || t.includes('sunny')) return 0;
  if (t.includes('fair')) return 20;
  return null;
}

/* ------------------------------------------------------------------ */
/* United States: National Weather Service                             */
/* ------------------------------------------------------------------ */

interface NwsMeasurement {
  value?: number | null;
}

interface NwsObservation {
  properties?: {
    textDescription?: string | null;
    temperature?: NwsMeasurement;
    dewpoint?: NwsMeasurement;
    windSpeed?: NwsMeasurement;
    windDirection?: NwsMeasurement;
    windGust?: NwsMeasurement;
    barometricPressure?: NwsMeasurement;
    seaLevelPressure?: NwsMeasurement;
    visibility?: NwsMeasurement;
    cloudLayers?: Array<{ amount?: string | null }>;
    timestamp?: string;
  };
}

interface NwsStationFeature {
  properties?: {
    stationIdentifier?: string;
    name?: string;
  };
  geometry?: {
    coordinates?: [number, number];
  };
}

async function fetchNwsSensors(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<WeatherSensor[]> {
  const pointsRes = await fetch(
    `https://api.weather.gov/points/${latitude.toFixed(4)},${longitude.toFixed(4)}`,
    { signal, headers: NWS_HEADERS },
  );
  if (!pointsRes.ok) return [];
  const points = (await pointsRes.json()) as { properties?: { observationStations?: string } };
  const stationsUrl = points.properties?.observationStations;
  if (!stationsUrl) return [];

  const stationsRes = await fetch(stationsUrl, { signal, headers: NWS_HEADERS });
  if (!stationsRes.ok) return [];
  const stationsRaw = (await stationsRes.json()) as { features?: NwsStationFeature[] };
  const features = Array.isArray(stationsRaw.features) ? stationsRaw.features : [];

  const candidates: Array<{ id: string; name: string; lat: number; lon: number; distance: number }> = [];
  for (const feature of features) {
    const id = feature.properties?.stationIdentifier;
    const coords = feature.geometry?.coordinates;
    if (!id || !Array.isArray(coords) || coords.length < 2) continue;
    const lon = num(coords[0]);
    const lat = num(coords[1]);
    if (lat === null || lon === null) continue;
    const distance = distanceKm(latitude, longitude, lat, lon);
    if (distance > MAX_DISTANCE_KM * 1.5) continue;
    candidates.push({
      id,
      name: feature.properties?.name || id,
      lat,
      lon,
      distance,
    });
  }
  candidates.sort((a, b) => a.distance - b.distance);

  const results = await Promise.all(
    candidates.slice(0, MAX_SENSORS).map(async (candidate): Promise<WeatherSensor | null> => {
      try {
        const res = await fetch(
          `https://api.weather.gov/stations/${encodeURIComponent(candidate.id)}/observations/latest`,
          { signal, headers: NWS_HEADERS },
        );
        if (!res.ok) return null;
        const raw = (await res.json()) as NwsObservation;
        const p = raw.properties;
        const tempC = num(p?.temperature?.value);
        if (tempC === null || !p) return null;
        const pressurePa = num(p.seaLevelPressure?.value) ?? num(p.barometricPressure?.value);
        const layers = Array.isArray(p.cloudLayers) ? p.cloudLayers : [];
        let cloudCover: number | null = null;
        for (const layer of layers) {
          const amount = (layer?.amount ?? '').toUpperCase();
          if (amount in COVER_PERCENT) {
            cloudCover = cloudCover === null ? COVER_PERCENT[amount] : Math.max(cloudCover, COVER_PERCENT[amount]);
          }
        }
        if (cloudCover === null) cloudCover = coverFromText(p.textDescription);
        const rawDir = num(p.windDirection?.value);
        const windDir = rawDir === null ? null : ((rawDir % 360) + 360) % 360;
        const weatherCode = codeFromText(p.textDescription);
        const observedMs = p.timestamp ? Date.parse(p.timestamp) : NaN;
        return {
          id: candidate.id,
          name: candidate.name,
          latitude: candidate.lat,
          longitude: candidate.lon,
          distanceKm: candidate.distance,
          tempC,
          dewpointC: num(p.dewpoint?.value),
          windDir,
          windKmh: num(p.windSpeed?.value),
          gustKmh: num(p.windGust?.value),
          visibilityM: num(p.visibility?.value),
          pressureHpa: pressurePa === null ? null : pressurePa / 100,
          cloudCover,
          weatherCode,
          condition: weatherInfo(weatherCode).label,
          observedAt: Number.isFinite(observedMs) ? observedMs : Date.now(),
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
    }),
  );
  return results.filter((item): item is WeatherSensor => item !== null).slice(0, MAX_SENSORS);
}

/* ------------------------------------------------------------------ */
/* Canada: Environment and Climate Change Canada (MSC GeoMet SWOB)     */
/* ------------------------------------------------------------------ */

const GEOMET_BASE = 'https://api.weather.gc.ca/collections';
const SWOB_PROPERTIES = [
  'date_tm-value',
  'stn_nam-value',
  'air_temp',
  'rel_hum',
  'avg_wnd_spd_10m_pst1mt',
  'avg_wnd_dir_10m_pst1mt',
  'stn_pres',
  'altmetr_setng',
  'altmetr_setng-uom',
  'dwpt_temp',
  'url',
].join(',');

interface SwobStationFeature {
  geometry?: { coordinates?: number[] };
  properties?: {
    iata_id?: string;
    name?: string;
  };
}

interface SwobObservationFeature {
  properties?: Record<string, unknown>;
}

const STATION_WORD_FIXES: Record<string, string> = {
  NAT: 'National',
  INTL: 'International',
  "INT'L": 'International',
};

const STATION_ALIASES: Record<string, string> = {
  BLATCHFORD: 'City Centre',
  INTERNATIONAL: 'Airport',
};

/** Short station label: drop the city prefix and expand common ECCC words. */
function shortStationName(rawName: string, placeName: string): string {
  const pieces = rawName.replace(/\//g, ' ').trim().split(/\s+/).filter(Boolean);
  const placeWords = placeName.replace(/,/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
  let start = 0;
  while (start < pieces.length - 1 && placeWords.includes(pieces[start].toLowerCase())) start += 1;
  let words = pieces.slice(start);
  const trailing = new Set(['CS', 'A', 'AWOS', 'UA', 'MAN', 'AUTO']);
  while (words.length > 1 && trailing.has(words[words.length - 1].toUpperCase())) {
    words = words.slice(0, -1);
  }
  if (!words.length) words = pieces;
  const cleaned = words
    .map((word) => {
      const upper = word.toUpperCase();
      if (upper in STATION_WORD_FIXES) return STATION_WORD_FIXES[upper];
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .join(' ');
  return STATION_ALIASES[cleaned.toUpperCase()] ?? cleaned;
}

/** Altimeter setting in hPa, or station pressure reduced to mean sea level. */
function seaLevelPressure(
  stationPressure: number | null,
  altimeter: number | null,
  altimeterUnit: string | undefined,
  elevationM: number | null,
): number | null {
  if (altimeter !== null && altimeter > 0) {
    return (altimeterUnit ?? '').toLowerCase() === 'inhg' ? altimeter * 33.8639 : altimeter;
  }
  if (stationPressure === null || elevationM === null) return null;
  return stationPressure * Math.exp((9.80665 * elevationM) / (287.05 * 283));
}

async function fetchCanadaSensors(
  latitude: number,
  longitude: number,
  placeName: string,
  signal?: AbortSignal,
): Promise<WeatherSensor[]> {
  const latSpan = 0.75;
  const lonSpan = Math.min(3, latSpan / Math.max(0.25, Math.cos(toRadians(latitude))));
  const bbox = [
    (longitude - lonSpan).toFixed(3),
    (latitude - latSpan).toFixed(3),
    (longitude + lonSpan).toFixed(3),
    (latitude + latSpan).toFixed(3),
  ].join(',');
  const since = new Date(Date.now() - 70 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const stationsUrl = `${GEOMET_BASE}/swob-stations/items?f=json&bbox=${bbox}&limit=100`;
  const observationsUrl = `${GEOMET_BASE}/swob-realtime/items?f=json&bbox=${bbox}&datetime=${since}/..&limit=2000&properties=${SWOB_PROPERTIES}`;
  const [stationsRes, observationsRes] = await Promise.all([
    fetch(stationsUrl, { signal }),
    fetch(observationsUrl, { signal }),
  ]);
  if (!stationsRes.ok || !observationsRes.ok) return [];
  const stationsRaw = (await stationsRes.json()) as { features?: SwobStationFeature[] };
  const observationsRaw = (await observationsRes.json()) as { features?: SwobObservationFeature[] };

  const latest = new Map<string, { at: number; props: Record<string, unknown> }>();
  for (const feature of Array.isArray(observationsRaw.features) ? observationsRaw.features : []) {
    const props = feature.properties ?? {};
    const url = typeof props['url'] === 'string' ? props['url'] : '';
    const match = /swob-ml\/\d+\/([A-Z0-9]+)\//.exec(url);
    const code = match?.[1];
    const at = typeof props['date_tm-value'] === 'string' ? Date.parse(props['date_tm-value']) : NaN;
    if (!code || !Number.isFinite(at)) continue;
    const temp = props['air_temp'];
    if (typeof temp !== 'number' || !Number.isFinite(temp)) continue;
    const current = latest.get(code);
    if (!current || at > current.at) latest.set(code, { at, props });
  }

  type Candidate = {
    station: SwobStationFeature;
    props: Record<string, unknown>;
    at: number;
    lat: number;
    lon: number;
    distance: number;
    elevation: number | null;
  };
  const candidates: Candidate[] = [];
  for (const feature of Array.isArray(stationsRaw.features) ? stationsRaw.features : []) {
    const id = (feature.properties?.iata_id ?? '').trim().toUpperCase();
    const coords = feature.geometry?.coordinates;
    if (!id || !Array.isArray(coords) || coords.length < 2) continue;
    const lon = num(coords[0]);
    const lat = num(coords[1]);
    if (lat === null || lon === null) continue;
    const distance = distanceKm(latitude, longitude, lat, lon);
    if (distance > MAX_DISTANCE_KM) continue;
    const observed = latest.get(id);
    if (!observed) continue;
    candidates.push({
      station: feature,
      props: observed.props,
      at: observed.at,
      lat,
      lon,
      distance,
      elevation: num(coords[2]),
    });
  }
  candidates.sort((a, b) => a.distance - b.distance);

  // Two stations at the same airport: keep the one with the newer reading.
  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    const near = kept.find((item) => distanceKm(item.lat, item.lon, candidate.lat, candidate.lon) < 6);
    if (!near) {
      kept.push(candidate);
    } else if (candidate.at > near.at) {
      kept[kept.indexOf(near)] = candidate;
    }
  }
  kept.sort((a, b) => a.distance - b.distance);

  // The five nearest stations with a current reading (matches the ECCC area list).
  return kept.slice(0, 5).map((candidate): WeatherSensor => {
    const { props, station } = candidate;
    const id = (station.properties?.iata_id ?? '').trim().toUpperCase();
    const rawName = station.properties?.name?.trim() || id;
    const tempC = num(props['air_temp']) as number;
    const windDir = num(props['avg_wnd_dir_10m_pst1mt']);
    return {
      id,
      name: shortStationName(rawName, placeName),
      latitude: candidate.lat,
      longitude: candidate.lon,
      distanceKm: candidate.distance,
      tempC,
      dewpointC: num(props['dwpt_temp']),
      windDir: windDir === null ? null : ((windDir % 360) + 360) % 360,
      windKmh: num(props['avg_wnd_spd_10m_pst1mt']),
      gustKmh: null,
      visibilityM: null,
      pressureHpa: seaLevelPressure(
        num(props['stn_pres']),
        num(props['altmetr_setng']),
        typeof props['altmetr_setng-uom'] === 'string' ? props['altmetr_setng-uom'] : undefined,
        candidate.elevation,
      ),
      cloudCover: null,
      weatherCode: null,
      condition: '',
      observedAt: candidate.at,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Elsewhere: OpenStreetMap airports + metars.eu reports               */
/* ------------------------------------------------------------------ */

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface MetarsEuReport {
  station?: string;
  timestamp?: string;
  isNil?: boolean;
  rawText?: string;
  temperature?: { temp?: number | null; dewPoint?: number | null };
  wind?: { direction?: number | null; speed?: number | null; gust?: number | null; unit?: string };
  visibility?: { meters?: number | null };
  qnh?: number | null;
  altimeter?: { value?: number | null; unit?: string; inHg?: boolean };
  clouds?: Array<{ type?: string | null }>;
  weather?: Array<{ code?: string | null }>;
}

/** METAR time "DDHHMMZ" in UTC, as milliseconds since epoch. */
function parseMetarStamp(stamp: string | undefined): number {
  const match = /^(\d{2})(\d{2})(\d{2})Z$/.exec(stamp ?? '');
  if (!match) return Date.now();
  const day = Number(match[1]);
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, hour, minute));
  if (date.getTime() - now.getTime() > 36 * 60 * 60 * 1000) {
    date.setUTCMonth(date.getUTCMonth() - 1);
  }
  return date.getTime();
}

function windUnitToKmh(value: number | null, unit: string | undefined): number | null {
  if (value === null) return null;
  switch ((unit ?? 'KT').toUpperCase()) {
    case 'MPS':
      return value * 3.6;
    case 'KMH':
      return value;
    default:
      return value * KNOTS_TO_KMH;
  }
}

async function fetchWorldSensors(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<WeatherSensor[]> {
  const query = `[out:json][timeout:10];(nwr["aeroway"="aerodrome"]["icao"](around:80000,${latitude.toFixed(4)},${longitude.toFixed(4)}););out center tags 30;`;
  const res = await fetch(OVERPASS_ENDPOINT, {
    method: 'POST',
    body: new URLSearchParams({ data: query }),
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Sensor search failed (${res.status}).`);
  const raw = (await res.json()) as { elements?: OverpassElement[] };
  const elements = Array.isArray(raw.elements) ? raw.elements : [];

  const candidates: Array<{ id: string; name: string; lat: number; lon: number; distance: number }> = [];
  for (const element of elements) {
    const id = (element.tags?.icao ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(id)) continue;
    const lat = num(element.lat ?? element.center?.lat);
    const lon = num(element.lon ?? element.center?.lon);
    if (lat === null || lon === null) continue;
    const distance = distanceKm(latitude, longitude, lat, lon);
    if (distance > MAX_DISTANCE_KM) continue;
    candidates.push({
      id,
      name: element.tags?.name?.trim() || id,
      lat,
      lon,
      distance,
    });
  }
  candidates.sort((a, b) => a.distance - b.distance);

  const results = await Promise.all(
    candidates.slice(0, 12).map(async (candidate): Promise<WeatherSensor | null> => {
      try {
        const reportRes = await fetch(`${METARS_EU_ENDPOINT}/${candidate.id}`, { signal });
        if (!reportRes.ok) return null;
        const payload = (await reportRes.json()) as unknown;
        const report = (Array.isArray(payload) ? payload[0] : payload) as MetarsEuReport | undefined;
        if (!report || report.isNil) return null;
        const tempC = num(report.temperature?.temp);
        if (tempC === null) return null;

        const layerTypes = (Array.isArray(report.clouds) ? report.clouds : [])
          .map((layer) => (layer?.type ?? '').toUpperCase())
          .filter((type) => type in COVER_PERCENT);
        const coverKey = layerTypes.length ? layerTypes[0] : 'CLR';
        let cloudCover = 0;
        for (const type of layerTypes) cloudCover = Math.max(cloudCover, COVER_PERCENT[type]);

        const weatherGroups = (Array.isArray(report.weather) ? report.weather : [])
          .map((item) => item?.code ?? '')
          .filter(Boolean)
          .join(' ');
        const weatherCode = weatherCodeFromMetar(weatherGroups, coverKey);

        const altimeter = report.altimeter;
        let pressureHpa = num(report.qnh);
        if (pressureHpa === null && num(altimeter?.value) !== null) {
          pressureHpa = altimeter?.inHg || altimeter?.unit === 'A'
            ? (altimeter?.value as number) * 33.8639
            : (altimeter?.value as number);
        }
        const gust = num(report.wind?.gust);
        const rawDir = num(report.wind?.direction);
        return {
          id: candidate.id,
          name: candidate.name,
          latitude: candidate.lat,
          longitude: candidate.lon,
          distanceKm: candidate.distance,
          tempC,
          dewpointC: num(report.temperature?.dewPoint),
          windDir: rawDir === null ? null : ((rawDir % 360) + 360) % 360,
          windKmh: windUnitToKmh(num(report.wind?.speed), report.wind?.unit),
          gustKmh: gust && gust > 0 ? windUnitToKmh(gust, report.wind?.unit) : null,
          visibilityM: num(report.visibility?.meters),
          pressureHpa,
          cloudCover,
          weatherCode,
          condition: weatherInfo(weatherCode).label,
          observedAt: parseMetarStamp(report.timestamp),
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
    }),
  );
  return results.filter((item): item is WeatherSensor => item !== null).slice(0, MAX_SENSORS);
}

/** Live sensors near a place, nearest first. */
export async function fetchSensors(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
  query: { countryCode?: string; placeName?: string } = {},
): Promise<WeatherSensor[]> {
  const country = (query.countryCode ?? '').toUpperCase();
  const inCanada =
    country === 'CA' || (!country && latitude > 41 && latitude < 84 && longitude > -141 && longitude < -52);
  const inUnitedStates =
    country === 'US' || (!country && latitude >= 18 && latitude <= 72 && longitude >= -180 && longitude < -66);

  if (inCanada) {
    try {
      const canada = await fetchCanadaSensors(latitude, longitude, query.placeName ?? '', signal);
      if (canada.length) return canada;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  if (inUnitedStates) {
    try {
      const states = await fetchNwsSensors(latitude, longitude, signal);
      if (states.length) return states;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return fetchWorldSensors(latitude, longitude, signal);
}

function humidityFromDewpoint(tempC: number, dewpointC: number): number {
  const a = 17.62;
  const b = 243.12;
  const ratio = Math.exp((a * dewpointC) / (b + dewpointC)) / Math.exp((a * tempC) / (b + tempC));
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

function shifted(
  values: Array<number | null> | undefined,
  from: number,
  delta: number,
): Array<number | null> | undefined {
  if (!Array.isArray(values)) return values;
  return values.map((value, index) =>
    index >= from && typeof value === 'number' && Number.isFinite(value) ? value + delta : value,
  );
}

function withValue(
  values: Array<number | null> | undefined,
  index: number,
  value: number | null,
): Array<number | null> | undefined {
  if (value === null) return values;
  if (!Array.isArray(values) || index < 0 || index >= values.length) return values;
  const copy = [...values];
  copy[index] = value;
  return copy;
}

/**
 * Anchor the forecast to a sensor: the current reading drives today's
 * temperature, conditions, humidity, wind, pressure and visibility, and
 * every temperature from now on shifts by the sensor's difference from
 * the model.
 */
export function applySensor(data: ForecastData, sensor: WeatherSensor): ForecastData {
  const current = Math.min(data.currentHourIndex, data.hourly.time.length - 1);
  if (current < 0) return data;
  const modelTemp = data.hourly.temperature_2m[current];
  if (typeof modelTemp !== 'number' || !Number.isFinite(modelTemp)) return data;
  const delta = sensor.tempC - modelTemp;

  const temperature = [...(shifted(data.hourly.temperature_2m, current, delta) ?? data.hourly.temperature_2m)];
  temperature[current] = sensor.tempC;
  const apparent = [...(shifted(data.hourly.apparent_temperature, current, delta) ?? data.hourly.apparent_temperature)];

  const hourly: HourlySeries = {
    ...data.hourly,
    temperature_2m: temperature,
    apparent_temperature: apparent,
    weather_code:
      sensor.weatherCode === null
        ? data.hourly.weather_code
        : withValue(data.hourly.weather_code, current, sensor.weatherCode) ?? data.hourly.weather_code,
    cloud_cover: withValue(data.hourly.cloud_cover, current, sensor.cloudCover) ?? data.hourly.cloud_cover,
    pressure_msl: withValue(data.hourly.pressure_msl, current, sensor.pressureHpa) ?? data.hourly.pressure_msl,
    wind_speed_10m: withValue(data.hourly.wind_speed_10m, current, sensor.windKmh) ?? data.hourly.wind_speed_10m,
    wind_gusts_10m: withValue(data.hourly.wind_gusts_10m, current, sensor.gustKmh) ?? data.hourly.wind_gusts_10m,
    wind_direction_10m: withValue(data.hourly.wind_direction_10m, current, sensor.windDir) ?? data.hourly.wind_direction_10m,
    dew_point_2m: withValue(data.hourly.dew_point_2m, current, sensor.dewpointC) ?? data.hourly.dew_point_2m,
    visibility: withValue(data.hourly.visibility, current, sensor.visibilityM) ?? data.hourly.visibility,
    relative_humidity_2m:
      withValue(
        data.hourly.relative_humidity_2m,
        current,
        sensor.dewpointC === null ? null : humidityFromDewpoint(sensor.tempC, sensor.dewpointC),
      ) ?? data.hourly.relative_humidity_2m,
  };

  const today = Math.min(Math.max(data.todayIndex, 0), Math.max(data.daily.time.length - 1, 0));
  const high = [...(shifted(data.daily.temperature_2m_max, today, delta) ?? data.daily.temperature_2m_max)];
  const low = [...(shifted(data.daily.temperature_2m_min, today, delta) ?? data.daily.temperature_2m_min)];
  if (typeof high[today] === 'number' && high[today] < sensor.tempC) high[today] = sensor.tempC;
  if (typeof low[today] === 'number' && low[today] > sensor.tempC) low[today] = sensor.tempC;

  const daily: DailySeries = {
    ...data.daily,
    temperature_2m_max: high,
    temperature_2m_min: low,
  };

  return { ...data, hourly, daily };
}
