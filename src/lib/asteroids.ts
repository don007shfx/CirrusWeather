/** Near-Earth asteroid close approaches, from NASA NeoWs (CORS-enabled, free DEMO_KEY). */
export interface Asteroid {
  id: string;
  name: string;
  epoch: number; // seconds
  lunar: number; // miss distance in Moon distances
  km: number;
  minM: number;
  maxM: number;
  kms: number;
  hazardous: boolean;
  url: string;
}

const CACHE_KEY = 'cirrus.asteroids.v1';
const TTL = 6 * 3600 * 1000;

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Close approaches in the next 7 days (UTC), soonest first. Cached for 6 hours. */
export async function loadAsteroids(): Promise<Asteroid[]> {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (raw) {
      const c = JSON.parse(raw) as { at: number; list: Asteroid[] };
      if (Date.now() - c.at < TTL && Array.isArray(c.list)) return c.list.filter((a) => a.epoch * 1000 > Date.now() - 3600_000);
    }
  } catch { /* ignore */ }
  const stale = (): Asteroid[] | null => {
    try {
      const raw = window.localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const c = JSON.parse(raw) as { list: Asteroid[] };
      return Array.isArray(c.list) ? c.list.filter((a) => a.epoch * 1000 > Date.now() - 3600_000) : null;
    } catch { return null; }
  };
  try {
    return await fetchFresh();
  } catch (e) {
    // Limit reached or offline: show the last saved list without comment.
    const old = stale();
    if (old) return old;
    throw e;
  }
}

async function fetchFresh(): Promise<Asteroid[]> {
  const start = new Date(Date.now() - 86400_000);
  const end = new Date(start.getTime() + 7 * 86400_000);
  const res = await fetch(`https://api.nasa.gov/neo/rest/v1/feed?start_date=${ymd(start)}&end_date=${ymd(end)}&api_key=DEMO_KEY`);
  if (!res.ok) throw new Error(`neo ${res.status}`);
  const json = (await res.json()) as { near_earth_objects: Record<string, Array<any>> };
  const list: Asteroid[] = [];
  for (const day of Object.values(json.near_earth_objects)) {
    for (const o of day) {
      const ca = o.close_approach_data?.[0];
      if (!ca) continue;
      list.push({
        id: String(o.id),
        name: String(o.name).replace(/[()]/g, '').trim(),
        epoch: Number(ca.epoch_date_close_approach) / 1000,
        lunar: Number(ca.miss_distance.lunar),
        km: Number(ca.miss_distance.kilometers),
        minM: Number(o.estimated_diameter.meters.estimated_diameter_min),
        maxM: Number(o.estimated_diameter.meters.estimated_diameter_max),
        kms: Number(ca.relative_velocity.kilometers_per_second),
        hazardous: !!o.is_potentially_hazardous_asteroid,
        url: String(o.nasa_jpl_url || ''),
      });
    }
  }
  list.sort((a, b) => a.epoch - b.epoch);
  try { window.localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), list })); } catch { /* ignore */ }
  return list.filter((a) => a.epoch * 1000 > Date.now() - 3600_000);
}

/** Closest upcoming approach, for the tile. */
export function closestAsteroid(list: Asteroid[]): Asteroid | null {
  const up = list.filter((a) => a.epoch * 1000 > Date.now());
  return up.reduce<Asteroid | null>((b, a) => (b === null || a.lunar < b.lunar ? a : b), null);
}

export function asteroidSize(a: Asteroid, imperial: boolean): string {
  const m = (a.minM + a.maxM) / 2;
  return imperial ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;
}

export function asteroidDistance(a: Asteroid, imperial: boolean): string {
  const ld = a.lunar >= 10 ? Math.round(a.lunar) : Math.round(a.lunar * 10) / 10;
  const d = imperial ? `${Math.round(a.km * 0.621371).toLocaleString()} mi` : `${Math.round(a.km).toLocaleString()} km`;
  return `${ld} Moon distances (${d})`;
}

export const ASTEROID_LINKS = [
  { title: 'NASA Near Earth Object Program', url: 'https://cneos.jpl.nasa.gov/ca/', note: 'Official close approach tables' },
  { title: 'NASA Asteroid Watch', url: 'https://www.jpl.nasa.gov/asteroid-watch', note: 'Upcoming flybys and news' },
  { title: 'Virtual Telescope Project', url: 'https://www.virtualtelescope.eu/', note: 'Live online views of passing asteroids' },
];

export const ASTEROID_TIPS: Array<{ title: string; items: string[] }> = [
  {
    title: 'Seeing an asteroid',
    items: [
      'Almost every flyby is far too faint to see by eye. Only a few a year reach binocular or small telescope brightness.',
      'An asteroid moves across the stars in minutes. In a long exposure it shows as a short streak, not a dot.',
      'Use a star chart app with the object name, or JPL Horizons, to get its exact position for your location and time.',
    ],
  },
  {
    title: 'Photographing it',
    items: [
      'You need a telescope or a 200 mm or longer lens on a tracking mount.',
      'Take many 10 to 30 second frames and stack or blink them to show its motion.',
      'Dark sky and no Moon matter just as much as for meteor showers.',
    ],
  },
];
