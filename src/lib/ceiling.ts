/*
 * Current cloud ceiling from the nearest airport weather report (METAR).
 * The ceiling is the height of the lowest broken (BKN), overcast (OVC) or
 * vertical-visibility (VV) layer above ground. In the United States the
 * latest observations come from the National Weather Service API; elsewhere
 * the nearest airports come from the bundled OurAirports list (public domain)
 * and their METARs come from metars.eu.
 */

export interface CloudCeiling {
  /** Lowest broken, overcast or vertical-visibility base in metres above ground; null means no ceiling. */
  ceilingM: number | null;
  /** Sky wording for the ceiling layer, for example "Overcast" or "Clear". */
  sky: string;
  stationId: string;
  stationName: string;
  distanceKm: number;
  observedAt: number;
}

const NWS_HEADERS = { Accept: 'application/geo+json' };
const METARS_EU_ENDPOINT = 'https://metars.eu/api/metars';

const US_CODES = ['US', 'PR', 'VI', 'GU', 'AS', 'MP'];
const FEET_TO_METRES = 0.3048;
const CEILING_COVERS = new Set(['BKN', 'OVC', 'VV']);

const COVER_NAME: Record<string, string> = {
  CLR: 'Clear',
  SKC: 'Clear',
  NSC: 'Clear',
  NCD: 'Clear',
  CAVOK: 'Clear',
  FEW: 'Few clouds',
  SCT: 'Scattered clouds',
  BKN: 'Broken clouds',
  OVC: 'Overcast',
  VV: 'Vertical visibility',
};

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface CloudLayer {
  cover: string;
  baseM: number | null;
}

/**
 * Lowest broken/overcast/vertical-visibility base, or "no ceiling" when only
 * few/scattered clouds are reported. Returns null when a ceiling layer has no
 * measured height (the report cannot be used).
 */
function ceilingFromLayers(layers: CloudLayer[]): { ceilingM: number | null; sky: string } | null {
  let ceilingM: number | null = null;
  let ceilingCover = '';
  let ceilingUnknown = false;
  let lowCloudCover: string | null = null;
  for (const layer of layers) {
    if (CEILING_COVERS.has(layer.cover)) {
      if (layer.baseM === null) {
        ceilingUnknown = true;
        continue;
      }
      if (ceilingM === null || layer.baseM < ceilingM) {
        ceilingM = layer.baseM;
        ceilingCover = layer.cover;
      }
    } else if ((layer.cover === 'SCT' || layer.cover === 'FEW') && lowCloudCover === null) {
      lowCloudCover = layer.cover;
    }
  }
  if (ceilingM !== null) return { ceilingM, sky: COVER_NAME[ceilingCover] ?? 'Cloudy' };
  if (ceilingUnknown) return null;
  if (lowCloudCover) return { ceilingM: null, sky: COVER_NAME[lowCloudCover] ?? 'Partly cloudy' };
  return { ceilingM: null, sky: 'Clear' };
}

/* ------------------------------------------------------------------ */
/* United States: National Weather Service observations                */
/* ------------------------------------------------------------------ */

interface NwsPointResponse {
  properties?: { observationStations?: string };
}

interface NwsStationFeature {
  properties?: { stationIdentifier?: string; name?: string };
  geometry?: { coordinates?: [number, number] };
}

interface NwsCloudLayer {
  amount?: string | null;
  base?: { value?: number | null; unitCode?: string | null } | null;
}

interface NwsObservation {
  properties?: { cloudLayers?: NwsCloudLayer[]; timestamp?: string | null };
}

async function ceilingFromNws(lat: number, lon: number, signal?: AbortSignal): Promise<CloudCeiling | null> {
  const pointsRes = await fetch(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, {
    signal,
    headers: NWS_HEADERS,
  });
  if (!pointsRes.ok) return null;
  const points = (await pointsRes.json()) as NwsPointResponse;
  const stationsUrl = points.properties?.observationStations;
  if (!stationsUrl) return null;
  const stationsRes = await fetch(stationsUrl, { signal, headers: NWS_HEADERS });
  if (!stationsRes.ok) return null;
  const stationsRaw = (await stationsRes.json()) as { features?: NwsStationFeature[] };

  const candidates: Array<{ id: string; name: string; distanceKm: number }> = [];
  for (const feature of stationsRaw.features ?? []) {
    const id = feature.properties?.stationIdentifier;
    const coords = feature.geometry?.coordinates;
    if (!id || !Array.isArray(coords) || coords.length < 2) continue;
    const sLon = num(coords[0]);
    const sLat = num(coords[1]);
    if (sLat === null || sLon === null) continue;
    candidates.push({
      id,
      name: feature.properties?.name || id,
      distanceKm: distanceKm(lat, lon, sLat, sLon),
    });
  }
  candidates.sort((a, b) => a.distanceKm - b.distanceKm);

  for (const candidate of candidates.slice(0, 3)) {
    try {
      const res = await fetch(
        `https://api.weather.gov/stations/${encodeURIComponent(candidate.id)}/observations/latest`,
        { signal, headers: NWS_HEADERS },
      );
      if (!res.ok) continue;
      const raw = (await res.json()) as NwsObservation;
      const p = raw.properties;
      // A missing cloudLayers list means this station does not report clouds.
      if (!p || !Array.isArray(p.cloudLayers)) continue;
      const layers: CloudLayer[] = [];
      for (const layer of p.cloudLayers) {
        const cover = (layer.amount ?? '').toUpperCase();
        if (!cover) continue;
        const rawBase = num(layer.base?.value);
        const unit = (layer.base?.unitCode ?? '').toLowerCase();
        const baseM =
          rawBase === null ? null : unit.includes('ft') ? rawBase * FEET_TO_METRES : rawBase;
        layers.push({ cover, baseM });
      }
      const ceiling = ceilingFromLayers(layers);
      if (!ceiling) continue;
      const observed = p.timestamp ? Date.parse(p.timestamp) : NaN;
      return {
        ceilingM: ceiling.ceilingM,
        sky: ceiling.sky,
        stationId: candidate.id,
        stationName: candidate.name,
        distanceKm: candidate.distanceKm,
        observedAt: Number.isFinite(observed) ? observed : Date.now(),
      };
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Elsewhere: bundled airport list, METARs from metars.eu              */
/* ------------------------------------------------------------------ */

/** [ICAO code, latitude, longitude] from OurAirports (large, medium and scheduled-service airports). */
type AirportRow = [string, number, number];

let airportsPromise: Promise<AirportRow[]> | null = null;

function loadAirports(): Promise<AirportRow[]> {
  if (!airportsPromise) {
    airportsPromise = import('../data/airports.json')
      .then((mod) => (mod.default ?? mod) as AirportRow[])
      .catch((error) => {
        airportsPromise = null;
        throw error;
      });
  }
  return airportsPromise;
}

interface MetarCloudLayer {
  type?: string | null;
  height?: number | null;
}

interface MetarReport {
  clouds?: MetarCloudLayer[] | null;
  verticalVisibility?: unknown;
  timestamp?: string | null;
  rawText?: string | null;
  isNil?: boolean;
}

function parseMetarStamp(stamp: string | null | undefined): number {
  const match = /^(\d{2})(\d{2})(\d{2})Z?$/.exec((stamp ?? '').trim());
  if (!match) return Date.now();
  const now = new Date();
  const day = Number(match[1]);
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  let time = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, hours, minutes);
  if (time - now.getTime() > 36 * 3600 * 1000) {
    time = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day, hours, minutes);
  }
  return Number.isFinite(time) ? time : Date.now();
}

async function ceilingFromMetar(lat: number, lon: number, signal?: AbortSignal): Promise<CloudCeiling | null> {
  const airports = await loadAirports();
  const candidates: Array<{ id: string; name: string; distanceKm: number }> = [];
  for (const row of airports) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const pLat = num(row[1]);
    const pLon = num(row[2]);
    if (pLat === null || pLon === null) continue;
    // Coarse box prefilter before the distance calculation.
    if (Math.abs(pLat - lat) > 0.85) continue;
    const lonSpan = 0.85 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    if (Math.abs(pLon - lon) > lonSpan) continue;
    const km = distanceKm(lat, lon, pLat, pLon);
    if (km > 80) continue;
    const id = String(row[0] ?? '').toUpperCase();
    if (!id) continue;
    candidates.push({ id, name: id, distanceKm: km });
  }
  candidates.sort((a, b) => a.distanceKm - b.distanceKm);

  for (const candidate of candidates.slice(0, 4)) {
    try {
      const reportRes = await fetch(`${METARS_EU_ENDPOINT}/${candidate.id}`, { signal });
      if (!reportRes.ok) continue;
      const payload = (await reportRes.json()) as unknown;
      const report = (Array.isArray(payload) ? payload[0] : payload) as MetarReport | undefined;
      if (!report || report.isNil) continue;

      const clouds = Array.isArray(report.clouds) ? report.clouds : null;
      const vvRaw = report.verticalVisibility as { height?: unknown; value?: unknown } | null;
      const vvFt = num(vvRaw) ?? num(vvRaw?.height) ?? num(vvRaw?.value);
      if (!clouds && vvFt === null) continue; // this station gives no cloud data

      const layers: CloudLayer[] = [];
      for (const layer of clouds ?? []) {
        const cover = (layer?.type ?? '').toUpperCase();
        if (!cover) continue;
        const heightFt = num(layer?.height);
        layers.push({ cover, baseM: heightFt === null ? null : heightFt * FEET_TO_METRES });
      }
      if (vvFt !== null) layers.push({ cover: 'VV', baseM: vvFt * FEET_TO_METRES });

      if (layers.length === 0) {
        // An empty cloud list only means "clear" when the report says so.
        const text = (report.rawText ?? '').toUpperCase();
        if (!/\b(CAVOK|CLR|SKC|NSC|NCD)\b/.test(text)) continue;
      }

      const ceiling = ceilingFromLayers(layers);
      if (!ceiling) continue;
      return {
        ceilingM: ceiling.ceilingM,
        sky: ceiling.sky,
        stationId: candidate.id,
        stationName: candidate.name,
        distanceKm: candidate.distanceKm,
        observedAt: parseMetarStamp(report.timestamp),
      };
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return null;
}

/**
 * Nearest airport cloud ceiling for a place. Returns null when no station
 * near the place reports cloud layers or the lookup fails.
 */
export async function fetchCloudCeiling(
  latitude: number,
  longitude: number,
  countryCode: string | undefined,
  signal?: AbortSignal,
): Promise<CloudCeiling | null> {
  const code = (countryCode ?? '').toUpperCase();
  const inUs =
    US_CODES.includes(code) ||
    (!code && latitude >= 24 && latitude <= 50 && longitude >= -125 && longitude <= -66);
  try {
    if (inUs) {
      const nws = await ceilingFromNws(latitude, longitude, signal).catch(() => null);
      if (nws) return nws;
    }
    return await ceilingFromMetar(latitude, longitude, signal);
  } catch {
    return null;
  }
}
