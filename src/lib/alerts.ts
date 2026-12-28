/*
 * Weather alerts for the Now tab.
 *
 * Canada: Environment and Climate Change Canada (MSC GeoMet weather-alerts).
 * ECCC issues advisories, watches and warnings, colour-coded yellow, orange
 * or red by expected impact (moderate, significant, extreme). Special
 * weather statements are shown as the lowest stage.
 *
 * United States: National Weather Service (api.weather.gov alerts).
 * Five stages: Statement (blue), Advisory (yellow), Watch (orange),
 * Warning (red), Emergency (purple/magenta).
 *
 * Other countries have no alert feed in the app yet.
 */

export type AlertSystem = 'eccc' | 'nws';
export type AlertLevel = 'statement' | 'advisory' | 'watch' | 'warning' | 'emergency';
export type AlertColour = 'blue' | 'yellow' | 'orange' | 'red' | 'magenta';

export interface WeatherAlert {
  title: string;
  level: AlertLevel;
  levelLabel: string;
  colour: AlertColour;
  /** Expected impact from ECCC ("Moderate", "High", ...); null when not given. */
  impact: string | null;
  ends: string | null;
}

export interface WeatherAlertsInfo {
  /** 'eccc' or 'nws'; null when this country has no alert feed. */
  system: AlertSystem | null;
  alerts: WeatherAlert[];
  top: WeatherAlert | null;
}

export const ALERT_SYSTEM_LABEL: Record<AlertSystem, string> = {
  eccc: 'ECCC',
  nws: 'NWS',
};

export const ALERT_COLOUR_HEX: Record<AlertColour, string> = {
  blue: '#6fb2ff',
  yellow: '#ffd166',
  orange: '#ffa24d',
  red: '#ff6b6b',
  magenta: '#e07bff',
};

const LEVEL_LABEL: Record<AlertLevel, string> = {
  statement: 'Statement',
  advisory: 'Advisory',
  watch: 'Watch',
  warning: 'Warning',
  emergency: 'Emergency',
};

const LEVEL_RANK: Record<AlertLevel, number> = {
  statement: 1,
  advisory: 2,
  watch: 3,
  warning: 4,
  emergency: 5,
};

const NWS_LEVEL_COLOUR: Record<AlertLevel, AlertColour> = {
  statement: 'blue',
  advisory: 'yellow',
  watch: 'orange',
  warning: 'red',
  emergency: 'magenta',
};

const ECCC_DEFAULT_COLOUR: Record<AlertLevel, AlertColour> = {
  statement: 'blue',
  advisory: 'yellow',
  watch: 'orange',
  warning: 'red',
  emergency: 'red',
};

const NWS_HEADERS = { Accept: 'application/geo+json' };
const NWS_ALERTS_ENDPOINT = 'https://api.weather.gov/alerts/active';
const ECCC_ALERTS_ENDPOINT = 'https://api.weather.gc.ca/collections/weather-alerts/items';

/** Which alert system covers this place, or null when the app has no feed. */
export function alertSystemFor(
  countryCode: string | undefined,
  latitude: number,
  longitude: number,
): AlertSystem | null {
  const code = (countryCode ?? '').toUpperCase();
  if (code === 'CA') return 'eccc';
  if (['US', 'PR', 'VI', 'GU', 'AS', 'MP'].includes(code)) return 'nws';
  if (code) return null;
  // No country code: fall back to rough national bounds.
  if (latitude > 41 && latitude < 84 && longitude > -141 && longitude < -52) return 'eccc';
  if (latitude >= 24 && latitude <= 50 && longitude >= -125 && longitude <= -66) return 'nws';
  return null;
}

/** NWS five levels from the event name (Statement, Advisory, Watch, Warning, Emergency). */
function nwsLevel(event: string, headline: string): AlertLevel {
  const name = event.toLowerCase();
  const full = headline.toLowerCase();
  if (/\bemergency\b/.test(name) || /\bemergency\b/.test(full)) return 'emergency';
  if (name.includes('warning')) return 'warning';
  if (name.includes('watch')) return 'watch';
  if (name.includes('advisory')) return 'advisory';
  return 'statement';
}

/** ECCC three alert types (advisory, watch, warning) plus statements. */
function ecccLevel(alertType: string): AlertLevel {
  const type = alertType.toLowerCase();
  if (type.includes('warning')) return 'warning';
  if (type.includes('watch')) return 'watch';
  if (type.includes('advisory')) return 'advisory';
  return 'statement';
}

function ecccColour(level: AlertLevel, riskColour: string | null | undefined): AlertColour {
  const risk = (riskColour ?? '').toLowerCase();
  if (risk === 'yellow' || risk === 'orange' || risk === 'red' || risk === 'blue' || risk === 'magenta') {
    return risk;
  }
  return ECCC_DEFAULT_COLOUR[level];
}

function sortAlerts(list: WeatherAlert[]): WeatherAlert[] {
  return [...list].sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
}

function sentenceCase(raw: string): string {
  const text = raw.trim();
  if (!text) return 'Weather alert';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function levelLabel(level: AlertLevel): string {
  return LEVEL_LABEL[level];
}

interface NwsFeature {
  properties?: {
    event?: string | null;
    headline?: string | null;
    status?: string | null;
    ends?: string | null;
    expires?: string | null;
  };
}

async function fetchNwsAlerts(lat: number, lon: number, signal?: AbortSignal): Promise<WeatherAlert[] | null> {
  const params = new URLSearchParams({ point: `${lat.toFixed(4)},${lon.toFixed(4)}` });
  const res = await fetch(`${NWS_ALERTS_ENDPOINT}?${params.toString()}`, { signal, headers: NWS_HEADERS });
  if (!res.ok) return null;
  const raw = (await res.json()) as { features?: NwsFeature[] };
  const features = Array.isArray(raw.features) ? raw.features : [];
  const alerts: WeatherAlert[] = [];
  for (const feature of features) {
    const p = feature.properties;
    const event = (p?.event ?? '').trim();
    if (!event) continue;
    // Ignore test messages; keep actual alerts.
    if ((p?.status ?? 'Actual') !== 'Actual') continue;
    const level = nwsLevel(event, p?.headline ?? '');
    alerts.push({
      title: event,
      level,
      levelLabel: levelLabel(level),
      colour: NWS_LEVEL_COLOUR[level],
      impact: null,
      ends: p?.ends ?? p?.expires ?? null,
    });
  }
  return sortAlerts(alerts);
}

interface EcccFeature {
  properties?: {
    alert_code?: string | null;
    alert_type?: string | null;
    alert_name_en?: string | null;
    risk_colour_en?: string | null;
    impact_en?: string | null;
    status_en?: string | null;
    expiration_datetime?: string | null;
    publication_datetime?: string | null;
  };
}

async function fetchEcccAlerts(lat: number, lon: number, signal?: AbortSignal): Promise<WeatherAlert[] | null> {
  // A small box around the place: the service returns alerts whose polygons touch it.
  const span = 0.01;
  const bbox = [lon - span, lat - span, lon + span, lat + span].map((v) => v.toFixed(4)).join(',');
  const params = new URLSearchParams({ f: 'json', bbox, limit: '50' });
  const res = await fetch(`${ECCC_ALERTS_ENDPOINT}?${params.toString()}`, { signal });
  if (!res.ok) return null;
  const raw = (await res.json()) as { features?: EcccFeature[] };
  const features = Array.isArray(raw.features) ? raw.features : [];
  const now = Date.now();
  const alerts: WeatherAlert[] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const p = feature.properties;
    if (!p) continue;
    if ((p.status_en ?? '').toLowerCase() === 'ended') continue;
    const expires = p.expiration_datetime ? Date.parse(p.expiration_datetime) : NaN;
    if (Number.isFinite(expires) && expires < now) continue;
    const level = ecccLevel(p.alert_type ?? '');
    const name = (p.alert_name_en ?? '').trim();
    const key = `${p.alert_code ?? ''}|${name}|${p.publication_datetime ?? ''}|${level}`;
    if (seen.has(key)) continue;
    seen.add(key);
    alerts.push({
      title: sentenceCase(name),
      level,
      levelLabel: levelLabel(level),
      colour: ecccColour(level, p.risk_colour_en),
      impact: p.impact_en?.trim() || null,
      ends: p.expiration_datetime ?? null,
    });
  }
  return sortAlerts(alerts);
}

/**
 * Active alerts for a place. Returns null when the lookup fails, or
 * `{ system: null, alerts: [], top: null }` when the country is not covered.
 */
export async function fetchWeatherAlerts(
  latitude: number,
  longitude: number,
  countryCode: string | undefined,
  signal?: AbortSignal,
): Promise<WeatherAlertsInfo | null> {
  const system = alertSystemFor(countryCode, latitude, longitude);
  if (!system) return { system: null, alerts: [], top: null };
  try {
    const alerts =
      system === 'nws'
        ? await fetchNwsAlerts(latitude, longitude, signal)
        : await fetchEcccAlerts(latitude, longitude, signal);
    if (alerts === null) return null;
    return { system, alerts, top: alerts[0] ?? null };
  } catch {
    return null;
  }
}
