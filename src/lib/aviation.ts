/*
 * Aviation observations near a place: the latest METAR reports of the nearest
 * airports (bundled OurAirports list, reports from metars.eu). Used by the
 * radar's Aviation panel: best station, raw METAR and a list of nearby
 * airports with their cloud ceilings.
 */

export interface AviationStation {
  id: string;
  distanceKm: number;
  observedAt: number;
  rawText: string;
  tempC: number | null;
  visibilityM: number | null;
  windDir: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  /** Lowest broken/overcast base in metres above ground; null when none. */
  ceilingM: number | null;
  /** Sky wording such as "Overcast" or "Scattered clouds". */
  sky: string;
  hasClouds: boolean;
  category: string | null;
}

const METARS_EU = 'https://metars.eu/api/metars';
const MAX_KM = 150;
const FT = 0.3048;
type AirportRow = [string, number, number];

const COVER: Record<string, string> = {
  CLR: 'Clear', SKC: 'Clear', NSC: 'Clear', NCD: 'Clear', CAVOK: 'Clear',
  FEW: 'Few clouds', SCT: 'Scattered clouds', BKN: 'Broken clouds', OVC: 'Overcast', VV: 'Vertical visibility',
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function stamp(s: string | undefined): number {
  const m = /^(\d{2})(\d{2})(\d{2})Z?$/.exec((s ?? '').trim());
  if (!m) return Date.now();
  const now = new Date();
  let t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Number(m[1]), Number(m[2]), Number(m[3]));
  if (t - now.getTime() > 36 * 3600 * 1000) t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, Number(m[1]), Number(m[2]), Number(m[3]));
  return t;
}

function toKmh(v: number | null, unit: string | undefined): number | null {
  if (v === null) return null;
  switch ((unit ?? 'KT').toUpperCase()) {
    case 'MPS': return v * 3.6;
    case 'KMH': return v;
    default: return v * 1.852;
  }
}

interface Raw {
  rawText?: string;
  timestamp?: string;
  isNil?: boolean;
  temperature?: { temp?: number | null };
  wind?: { direction?: number | null; speed?: number | null; gust?: number | null; unit?: string };
  visibility?: { meters?: number | null };
  clouds?: Array<{ type?: string | null; height?: number | null }> | null;
  verticalVisibility?: unknown;
}

let airportsPromise: Promise<AirportRow[]> | null = null;
function airports(): Promise<AirportRow[]> {
  if (!airportsPromise) {
    airportsPromise = import('../data/airports.json').then((m) => (m.default ?? m) as AirportRow[]).catch((e) => {
      airportsPromise = null;
      throw e;
    });
  }
  return airportsPromise;
}

function flightCategory(ceilingM: number | null, visM: number | null): string | null {
  if (visM === null && ceilingM === null) return null;
  const ceilFt = ceilingM === null ? Infinity : ceilingM / FT;
  const visMi = visM === null ? Infinity : visM / 1609.344;
  if (ceilFt < 500 || visMi < 1) return 'LIFR';
  if (ceilFt < 1000 || visMi < 3) return 'IFR';
  if (ceilFt <= 3000 || visMi <= 5) return 'MVFR';
  return 'VFR';
}

/** Up to six nearest airports within 150 km that have a current report, nearest first. */
export async function fetchAviation(lat: number, lon: number, signal?: AbortSignal): Promise<AviationStation[]> {
  const rows = await airports();
  const near: Array<{ id: string; d: number }> = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 3) continue;
    const pLat = num(r[1]);
    const pLon = num(r[2]);
    if (pLat === null || pLon === null) continue;
    if (Math.abs(pLat - lat) > 1.45) continue;
    if (Math.abs(pLon - lon) > 1.45 / Math.max(0.2, Math.cos((lat * Math.PI) / 180))) continue;
    const d = km(lat, lon, pLat, pLon);
    if (d <= MAX_KM) near.push({ id: String(r[0]).toUpperCase(), d });
  }
  near.sort((a, b) => a.d - b.d);

  const out = await Promise.all(
    near.slice(0, 8).map(async (c): Promise<AviationStation | null> => {
      try {
        const res = await fetch(`${METARS_EU}/${c.id}`, { signal });
        if (!res.ok) return null;
        const payload = (await res.json()) as unknown;
        const rep = (Array.isArray(payload) ? payload[0] : payload) as Raw | undefined;
        if (!rep || rep.isNil || !rep.rawText) return null;
        const clouds = Array.isArray(rep.clouds) ? rep.clouds : [];
        let ceilingM: number | null = null;
        let sky = '';
        let low = '';
        for (const l of clouds) {
          const t = (l?.type ?? '').toUpperCase();
          const h = num(l?.height);
          if ((t === 'BKN' || t === 'OVC' || t === 'VV') && h !== null) {
            if (ceilingM === null || h * FT < ceilingM) {
              ceilingM = h * FT;
              sky = COVER[t] ?? 'Cloudy';
            }
          } else if ((t === 'SCT' || t === 'FEW') && !low) low = COVER[t];
        }
        const vv = rep.verticalVisibility as { height?: unknown; value?: unknown } | number | null;
        const vvFt = num(vv) ?? num((vv as { height?: unknown } | null)?.height) ?? num((vv as { value?: unknown } | null)?.value);
        if (vvFt !== null && (ceilingM === null || vvFt * FT < ceilingM)) {
          ceilingM = vvFt * FT;
          sky = COVER.VV;
        }
        const hasClouds = clouds.length > 0 || vvFt !== null || /\b(CAVOK|CLR|SKC|NSC|NCD)\b/.test(rep.rawText.toUpperCase());
        const visM = num(rep.visibility?.meters);
        const gust = num(rep.wind?.gust);
        const dir = num(rep.wind?.direction);
        return {
          id: c.id,
          distanceKm: c.d,
          observedAt: stamp(rep.timestamp),
          rawText: rep.rawText,
          tempC: num(rep.temperature?.temp),
          visibilityM: visM,
          windDir: dir === null ? null : ((dir % 360) + 360) % 360,
          windKmh: toKmh(num(rep.wind?.speed), rep.wind?.unit),
          gustKmh: gust && gust > 0 ? toKmh(gust, rep.wind?.unit) : null,
          ceilingM,
          sky: ceilingM !== null ? sky : low || (hasClouds ? 'Clear' : ''),
          hasClouds,
          category: flightCategory(ceilingM, visM),
        };
      } catch (e) {
        if (signal?.aborted) throw e;
        return null;
      }
    }),
  );
  return out.filter((s): s is AviationStation => s !== null).slice(0, 6);
}
