import { isFrontendPlace } from './placeGuard';
import type { ForecastData, Place, RadarSource, Units } from './api';
import { DEFAULT_MODEL, isModelId, type ModelId } from './models';
import type { WeatherSensor } from './sensors';
import type { TimeFormat } from './weather';

export type ThemePreference = 'light' | 'auto' | 'dark';
export type UnitPreference = Units | 'auto';

const KEYS = {
  place: 'cirrus.place.v1',
  model: 'cirrus.model.v1',
  autoModel: 'cirrus.autoModel.v1',
  units: 'cirrus.units.v1',
  theme: 'cirrus.theme.v1',
  recents: 'cirrus.recents.v1',
  popular: 'cirrus.popular.v1',
  timeFormat: 'cirrus.timeFormat.v1',
  motionOpacity: 'cirrus.motionOpacity.v1',
  forecastCache: 'cirrus.cache.forecast.v1',
  windMode: 'cirrus.radar.windMode.v1',
  radarSource: 'cirrus.radar.source.v1',
  radarSatellite: 'cirrus.radar.satellite.v1',
  radarInfrared: 'cirrus.radar.infrared.v1',
  sensors: 'cirrus.sensor.v1',
};

export type WindMode = 'live' | 'windy';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable in private mode — the app still works in memory.
  }
}

export function loadPlace(): Place | null {
  const stored = read<unknown>(KEYS.place, null);
  return isFrontendPlace(stored) ? stored : null;
}

export function savePlace(place: Place): void {
  write(KEYS.place, place);
}

export function loadModel(): ModelId {
  const stored = read<unknown>(KEYS.model, DEFAULT_MODEL);
  return isModelId(stored) ? stored : DEFAULT_MODEL;
}

export function saveModel(model: ModelId): void {
  write(KEYS.model, model);
}

export function loadUnits(): UnitPreference {
  const stored = read<unknown>(KEYS.units, 'metric');
  if (stored === 'imperial' || stored === 'auto') return stored;
  return 'metric';
}

export function saveUnits(units: UnitPreference): void {
  write(KEYS.units, units);
}

/** Light, Auto (follow the device) or Dark; dark is the first default. */
export function loadTheme(): ThemePreference {
  const stored = read<unknown>(KEYS.theme, 'dark');
  if (stored === 'light' || stored === 'auto') return stored;
  return 'dark';
}

export function saveTheme(theme: ThemePreference): void {
  write(KEYS.theme, theme);
}

export function loadRecents(): Place[] {
  const stored = read<unknown>(KEYS.recents, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter(isFrontendPlace).slice(0, 8);
}

export function saveRecent(place: Place): Place[] {
  const current = loadRecents();
  const next = [place, ...current.filter((item) => item.id !== place.id)].slice(0, 8);
  write(KEYS.recents, next);
  return next;
}

export function removeRecent(id: string): Place[] {
  const next = loadRecents().filter((item) => item.id !== id);
  write(KEYS.recents, next);
  return next;
}

export function clearRecents(): void {
  write(KEYS.recents, []);
}

/** User-ordered popular places. Null means the user has not saved a list yet. */
export function loadPopular(): Place[] | null {
  const stored = read<unknown>(KEYS.popular, null);
  if (!Array.isArray(stored)) return null;
  return stored.filter(isFrontendPlace).slice(0, 24);
}

export function savePopular(places: Place[]): void {
  write(KEYS.popular, places.slice(0, 24));
}

export function loadTimeFormat(): TimeFormat {
  return read<unknown>(KEYS.timeFormat, '24') === '12' ? '12' : '24';
}

export function saveTimeFormat(format: TimeFormat): void {
  write(KEYS.timeFormat, format);
}

/** Last wind radar view the user looked at; 'live' is the first default. */
export function loadWindMode(): WindMode {
  return read<unknown>(KEYS.windMode, 'live') === 'windy' ? 'windy' : 'live';
}

export function saveWindMode(mode: WindMode): void {
  write(KEYS.windMode, mode);
}

/** Last weather radar source the user looked at; RainViewer is the first default. */
export function loadRadarSource(): RadarSource {
  return read<unknown>(KEYS.radarSource, 'rainviewer') === 'librewxr' ? 'librewxr' : 'rainviewer';
}

export function saveRadarSource(source: RadarSource): void {
  write(KEYS.radarSource, source);
}

/** Satellite daylight base map on the Radar maps; dark map is the first default. */
export function loadRadarSatellite(): boolean {
  return read<unknown>(KEYS.radarSatellite, false) === true;
}

export function saveRadarSatellite(on: boolean): void {
  write(KEYS.radarSatellite, on);
}

/** Infrared cloud layer on the Weather radar map; it starts switched on. */
export function loadRadarInfrared(): boolean {
  return read<unknown>(KEYS.radarInfrared, true) !== false;
}

export function saveRadarInfrared(on: boolean): void {
  write(KEYS.radarInfrared, on);
}

/** Last successful forecast, kept so the app can show it straight away and offline. */
export function loadCachedForecast(placeId: string): ForecastData | null {
  const stored = read<Partial<ForecastData> | null>(KEYS.forecastCache, null);
  if (!stored || typeof stored !== 'object') return null;
  if (!isFrontendPlace(stored.place) || stored.place.id !== placeId) return null;
  if (typeof stored.fetchedAt !== 'number' || !Number.isFinite(stored.fetchedAt)) return null;
  if (!stored.hourly || !Array.isArray(stored.hourly.time) || stored.hourly.time.length === 0) return null;
  if (!stored.daily || !Array.isArray(stored.daily.time) || stored.daily.time.length === 0) return null;
  if (!Number.isFinite(stored.currentHourIndex) || !Number.isFinite(stored.todayIndex)) return null;
  if (typeof stored.timezone !== 'string' || typeof stored.localDate !== 'string') return null;
  return stored as ForecastData;
}

export function saveCachedForecast(data: ForecastData): void {
  write(KEYS.forecastCache, data);
}

/** Last sensor picked for each place, keyed by place id. */
export function loadSensor(placeId: string): WeatherSensor | null {
  if (!placeId) return null;
  const stored = read<Record<string, unknown> | null>(KEYS.sensors, null);
  if (!stored || typeof stored !== 'object') return null;
  const item = stored[placeId] as Partial<WeatherSensor> | undefined;
  if (!item || typeof item !== 'object') return null;
  if (typeof item.id !== 'string' || typeof item.tempC !== 'number' || !Number.isFinite(item.tempC)) return null;
  if (typeof item.name !== 'string') return null;
  return item as WeatherSensor;
}

export function saveSensor(placeId: string, sensor: WeatherSensor): void {
  if (!placeId) return;
  const stored = read<Record<string, WeatherSensor> | null>(KEYS.sensors, null);
  const next: Record<string, WeatherSensor> = stored && typeof stored === 'object' ? { ...stored } : {};
  next[placeId] = sensor;
  write(KEYS.sensors, next);
}

/** Go back to the forecast model for a place. */
export function clearSensor(placeId: string): void {
  if (!placeId) return;
  const stored = read<Record<string, WeatherSensor> | null>(KEYS.sensors, null);
  if (!stored || typeof stored !== 'object') return;
  const next: Record<string, WeatherSensor> = { ...stored };
  delete next[placeId];
  write(KEYS.sensors, next);
}

// ---- Milky Way camera gear ----
export interface MilkyWayGear {
  sensor: 'full' | 'apsc' | 'mft' | 'phone';
  focal: number;
  aperture: number;
}

export function loadMilkyWayGear(): MilkyWayGear {
  const s = read<Partial<MilkyWayGear> | null>('cirrus.milkyway.gear.v1', null);
  const sensors = ['full', 'apsc', 'mft', 'phone'];
  if (!s || typeof s !== 'object') return { sensor: 'full', focal: 20, aperture: 2.8 };
  return {
    sensor: sensors.includes(s.sensor as string) ? (s.sensor as MilkyWayGear['sensor']) : 'full',
    focal: typeof s.focal === 'number' && s.focal >= 4 && s.focal <= 200 ? s.focal : 20,
    aperture: typeof s.aperture === 'number' && s.aperture >= 0.95 && s.aperture <= 8 ? s.aperture : 2.8,
  };
}

export function saveMilkyWayGear(gear: MilkyWayGear): void {
  write('cirrus.milkyway.gear.v1', gear);
}

/** The model the Most Accurate Model last picked. */
export function loadAutoModel(): ModelId {
  const stored = read<unknown>(KEYS.autoModel, DEFAULT_MODEL);
  return isModelId(stored) && stored !== 'current_accurate' ? stored : DEFAULT_MODEL;
}

export function saveAutoModel(model: ModelId): void {
  write(KEYS.autoModel, model);
}

/** Opacity of the animated weather graphic on Now (both simple and detailed views), 0.1 to 1. */
export const DEFAULT_MOTION_OPACITY = 0.62;

export function loadMotionOpacity(): number {
  const v = Number(read<unknown>(KEYS.motionOpacity, DEFAULT_MOTION_OPACITY));
  return Number.isFinite(v) ? Math.min(1, Math.max(0.1, v)) : DEFAULT_MOTION_OPACITY;
}

export function saveMotionOpacity(value: number): void {
  write(KEYS.motionOpacity, value);
}

export function applyMotionOpacity(value: number): void {
  document.documentElement.style.setProperty('--motion-opacity', String(value));
  document.documentElement.style.setProperty('--motion-opacity-drag', String(Math.min(1, value * 1.45)));
}
