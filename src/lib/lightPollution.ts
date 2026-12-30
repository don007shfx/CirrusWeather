/*
 * Estimated sky darkness from NASA night-time satellite imagery (VIIRS Black Marble, via NASA GIBS)
 * and nearby dark places from OpenStreetMap (Overpass). Loaded only when needed and cached.
 */
import type { GlowBand } from './milkyWay';

const ZOOM = 7;
const TILE_URL = (z: number, y: number, x: number) =>
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const DISTANCES = [1, 2, 4, 6, 9, 13, 18, 25, 35, 50, 70, 100];
const BEARINGS = 24;
const CACHE_KEY = 'cirrus.milkyway.glow.v1';
const PLACES_KEY = 'cirrus.milkyway.places.v1';
const MAX_AGE_MS = 30 * 86400000;
const RAD = Math.PI / 180;

export function glowBand(score: number): GlowBand {
  if (score <= 0.05) return 'Excellent';
  if (score <= 0.3) return 'Dark';
  if (score <= 1) return 'Fair';
  if (score <= 5) return 'Bright';
  return 'City sky';
}

export function destination(lat: number, lon: number, bearingDeg: number, km: number): { lat: number; lon: number } {
  const R = 6371;
  const d = km / R;
  const b = bearingDeg * RAD;
  const p1 = lat * RAD;
  const l1 = lon * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lon: ((((l2 / RAD) + 540) % 360) - 180) };
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const dp = (b.lat - a.lat) * RAD;
  const dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function bearingTo(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const p1 = a.lat * RAD;
  const p2 = b.lat * RAD;
  const dl = (b.lon - a.lon) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;
}

/** Light level 0..1 from a grey value 0..255. */
export const lightFromGrey = (grey: number) => Math.max(0, grey - 12) / 243;

type Sampler = (lat: number, lon: number) => number;

/** Combine light levels around a point into one distance-weighted score. */
export function glowScore(light: Sampler, lat: number, lon: number): number {
  let score = 3.14 * light(lat, lon);
  DISTANCES.forEach((d, i) => {
    const lo = i === 0 ? 0.7 : Math.sqrt(DISTANCES[i - 1] * d);
    const hi = i === DISTANCES.length - 1 ? 120 : Math.sqrt(d * DISTANCES[i + 1]);
    let sum = 0;
    for (let k = 0; k < BEARINGS; k += 1) {
      const p = destination(lat, lon, (k * 360) / BEARINGS, d);
      sum += light(p.lat, p.lon);
    }
    score += (sum / BEARINGS) * Math.PI * (hi * hi - lo * lo) * d ** -2.5;
  });
  return score;
}

/** Mean light along a bearing from 10 to 50 km, for "city glow toward the core". */
export function glowToward(light: Sampler, lat: number, lon: number, bearing: number): number {
  let sum = 0;
  let n = 0;
  [10, 20, 35, 50].forEach((d) => {
    [-20, 0, 20].forEach((o) => {
      const p = destination(lat, lon, bearing + o, d);
      sum += light(p.lat, p.lon);
      n += 1;
    });
  });
  return sum / n;
}

function tileOf(lat: number, lon: number) {
  const n = 2 ** ZOOM;
  const latc = Math.max(-85.05, Math.min(85.05, lat));
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latc * RAD) + 1 / Math.cos(latc * RAD)) / Math.PI) / 2) * n;
  const x = ((Math.floor(fx) % n) + n) % n;
  const y = Math.max(0, Math.min(n - 1, Math.floor(fy)));
  return { x, y, px: Math.min(255, Math.floor((fx - Math.floor(fx)) * 256)), py: Math.min(255, Math.floor((fy - Math.floor(fy)) * 256)) };
}

const tiles = new Map<string, Promise<Uint8ClampedArray | null>>();

function loadTile(x: number, y: number): Promise<Uint8ClampedArray | null> {
  const key = `${x}/${y}`;
  const hit = tiles.get(key);
  if (hit) return hit;
  const p = new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 15000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return resolve(null);
        g.drawImage(img, 0, 0, 256, 256);
        resolve(g.getImageData(0, 0, 256, 256).data);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = TILE_URL(ZOOM, y, x);
  });
  tiles.set(key, p);
  return p;
}

export interface Loaded {
  light: Sampler;
  /** True when the tile under the first requested point loaded. */
  ok: boolean;
}

/** Load every tile needed around the given points and return a sync light sampler. */
async function loadAround(points: Array<{ lat: number; lon: number }>): Promise<Loaded> {
  const need = new Map<string, { x: number; y: number }>();
  points.forEach((pt) => {
    const t = tileOf(pt.lat, pt.lon);
    need.set(`${t.x}/${t.y}`, { x: t.x, y: t.y });
  });
  const entries = [...need.entries()];
  const results = await Promise.all(entries.map(([, t]) => loadTile(t.x, t.y)));
  const data = new Map<string, Uint8ClampedArray | null>();
  entries.forEach(([k], i) => data.set(k, results[i]));
  const first = tileOf(points[0].lat, points[0].lon);
  const ok = !!data.get(`${first.x}/${first.y}`);
  const light: Sampler = (lat, lon) => {
    const t = tileOf(lat, lon);
    const d = data.get(`${t.x}/${t.y}`);
    if (!d) return 0;
    const i = (t.py * 256 + t.px) * 4;
    return lightFromGrey((d[i] + d[i + 1] + d[i + 2]) / 3);
  };
  return { light, ok };
}

function ringPoints(lat: number, lon: number) {
  const pts: Array<{ lat: number; lon: number }> = [{ lat, lon }];
  DISTANCES.forEach((d) => {
    for (let k = 0; k < BEARINGS; k += 1) pts.push(destination(lat, lon, (k * 360) / BEARINGS, d));
  });
  return pts;
}

const keyOf = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

function readCache<T>(key: string): Record<string, { t: number; v: T }> {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, { t: number; v: T }>;
  } catch {
    return {};
  }
}

function writeCache<T>(key: string, k: string, v: T) {
  try {
    const all = readCache<T>(key);
    const now = Date.now();
    Object.keys(all).forEach((x) => {
      if (now - all[x].t > MAX_AGE_MS) delete all[x];
    });
    all[k] = { t: now, v };
    const keys = Object.keys(all);
    if (keys.length > 12) delete all[keys[0]];
    window.localStorage.setItem(key, JSON.stringify(all));
  } catch {
    /* storage full or blocked: skip caching */
  }
}

export function cachedGlow(lat: number, lon: number): number | null {
  const hit = readCache<number>(CACHE_KEY)[keyOf(lat, lon)];
  return hit && Date.now() - hit.t < MAX_AGE_MS ? hit.v : null;
}

/** Sky darkness score for a place. Throws when the satellite tiles cannot be loaded. */
export async function loadGlow(lat: number, lon: number): Promise<number> {
  const cached = cachedGlow(lat, lon);
  if (cached !== null) return cached;
  const loaded = await loadAround(ringPoints(lat, lon));
  if (!loaded.ok) throw new Error('Satellite night-light map could not be loaded.');
  const score = glowScore(loaded.light, lat, lon);
  writeCache(CACHE_KEY, keyOf(lat, lon), score);
  return score;
}

export interface DarkPlace {
  name: string;
  lat: number;
  lon: number;
  km: number;
  bearing: number;
  score: number;
  band: GlowBand;
  towardGlow: boolean;
}

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: { name?: string };
}

async function overpass(lat: number, lon: number, radiusKm: number, signal: AbortSignal): Promise<OverpassElement[]> {
  const la = lat.toFixed(2);
  const lo = lon.toFixed(2);
  const r = radiusKm * 1000;
  const q = `[out:json][timeout:25];(nwr["leisure"="nature_reserve"]["name"](around:${r},${la},${lo});nwr["boundary"="protected_area"]["name"](around:${r},${la},${lo}););out center tags 120;`;
  const res = await fetch(OVERPASS, { method: 'POST', body: `data=${encodeURIComponent(q)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal });
  if (!res.ok) throw new Error(`Overpass ${res.status}`);
  const json = (await res.json()) as { elements?: OverpassElement[] };
  return json.elements ?? [];
}

/** Darker named places within 100 km (200 km if none), best five by darkness and distance. */
export async function findDarkPlaces(lat: number, lon: number, hereScore: number, coreBearing: number): Promise<DarkPlace[]> {
  const cacheKey = `${keyOf(lat, lon)}|${Math.round(coreBearing / 10)}`;
  const cached = readCache<DarkPlace[]>(PLACES_KEY)[cacheKey];
  if (cached && Date.now() - cached.t < MAX_AGE_MS) return cached.v;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15000);
  let elements: OverpassElement[];
  try {
    elements = await overpass(lat, lon, 100, ctrl.signal);
    if (elements.length === 0) elements = await overpass(lat, lon, 200, ctrl.signal);
  } catch (e) {
    throw new Error(ctrl.signal.aborted ? 'timeout' : e instanceof Error ? e.message : 'failed');
  } finally {
    window.clearTimeout(timer);
  }
  const byName = new Map<string, { name: string; lat: number; lon: number; km: number }>();
  elements.forEach((el) => {
    const name = el.tags?.name?.trim();
    const plat = el.center?.lat ?? el.lat;
    const plon = el.center?.lon ?? el.lon;
    if (!name || plat === undefined || plon === undefined) return;
    const km = distanceKm({ lat, lon }, { lat: plat, lon: plon });
    if (km < 5) return;
    const old = byName.get(name.toLowerCase());
    if (!old || km < old.km) byName.set(name.toLowerCase(), { name, lat: plat, lon: plon, km });
  });
  // thin out near-duplicates and keep the closest 24 to score
  const cands: Array<{ name: string; lat: number; lon: number; km: number }> = [];
  [...byName.values()].sort((a, b) => a.km - b.km).forEach((c) => {
    if (cands.length < 24 && cands.every((o) => distanceKm(o, c) >= 5)) cands.push(c);
  });
  if (cands.length === 0) return [];
  const pts: Array<{ lat: number; lon: number }> = [];
  cands.forEach((c) => pts.push(...ringPoints(c.lat, c.lon)));
  const loaded = await loadAround(pts);
  if (!loaded.ok) throw new Error('Satellite night-light map could not be loaded.');
  const scored: DarkPlace[] = cands.map((c) => {
    const score = glowScore(loaded.light, c.lat, c.lon);
    return {
      name: c.name,
      lat: c.lat,
      lon: c.lon,
      km: c.km,
      bearing: bearingTo({ lat, lon }, c),
      score,
      band: glowBand(score),
      towardGlow: glowToward(loaded.light, c.lat, c.lon, coreBearing) > 0.12,
    };
  });
  const darker = scored.filter((p) => p.score < hereScore * 0.7 || p.score < 0.3);
  const ranked = darker
    .map((p) => ({ p, rank: Math.log10(p.score + 0.02) * 1.0 + p.km / 90 }))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.p);
  const out: DarkPlace[] = [];
  ranked.forEach((p) => {
    if (out.length < 5 && out.every((o) => distanceKm(o, p) >= 5)) out.push(p);
  });
  writeCache(PLACES_KEY, cacheKey, out);
  return out;
}
