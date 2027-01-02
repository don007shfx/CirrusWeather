import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Cloud, CloudRain, Flame, MapPin, Pause, Play, Satellite as SatelliteIcon, Wind } from 'lucide-react';
import {
  ApiError,
  RADAR_SOURCES,
  fetchInfraredClouds,
  fetchRadarFrames,
  fetchWindGrid,
  infraredTileUrl,
  normaliseWindBounds,
  radarTileUrl,
  type ForecastData,
  type InfraredClouds,
  type RadarData,
  type RadarFrame,
  type RadarSource,
  type Units,
  type WindGrid,
} from '../lib/api';
import type { ForecastModel, ModelId } from '../lib/models';
import {
  loadRadarInfrared,
  loadRadarSatellite,
  loadRadarSource,
  loadWindMode,
  saveRadarInfrared,
  saveRadarSatellite,
  saveRadarSource,
  saveWindMode,
  type WindMode,
} from '../lib/storage';
import { AviationPanel } from './AviationPanel';
import { clamp, formatClockTime, type TimeFormat } from '../lib/weather';

interface RadarViewProps {
  data: ForecastData;
  model: ForecastModel;
  units: Units;
  /** Changes when the user pulls to refresh, so radar frames reload too. */
  refreshKey: number;
  timeFormat: TimeFormat;
  /** Pull in the device location and switch the app to it. */
  onLocate: () => void;
  locating: boolean;
}

type Layer = 'precip' | 'wind' | 'fire' | 'stack';
type StackKey = 'rain' | 'precip' | 'clouds' | 'wind' | 'fire' | 'smoke';
type StackState = Record<StackKey, { on: boolean; pct: number }>;
const STACK_KEY = 'cirrus.radar.stack.v1';
const STACK_ROWS: Array<{ key: StackKey; name: string; source: string }> = [
  { key: 'rain', name: 'Rain/Snow', source: 'RainViewer' },
  { key: 'precip', name: 'Precipitation', source: 'LibreWXR' },
  { key: 'clouds', name: 'Clouds', source: 'Infrared satellite' },
  { key: 'wind', name: 'Wind', source: 'Live flow' },
  { key: 'fire', name: 'Fire', source: 'NASA FIRMS' },
  { key: 'smoke', name: 'Smoke', source: 'FireSmoke Canada' },
];
function loadStack(): StackState {
  const base = {} as StackState;
  let saved: Partial<Record<StackKey, { on?: unknown; pct?: unknown }>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STACK_KEY) ?? '{}') ?? {};
  } catch {
    saved = {};
  }
  for (const row of STACK_ROWS) {
    const item = saved[row.key];
    base[row.key] = {
      on: typeof item?.on === 'boolean' ? item.on : true,
      pct: typeof item?.pct === 'number' ? Math.min(100, Math.max(10, item.pct)) : 100,
    };
  }
  return base;
}

/** Plays one radar source's frames as two cross-fading tile layers; seconds is the time into the loop. */
function createRadarAnimator(map: L.Map, radar: RadarData, zBase: number, getScale: () => number) {
  const list = radar.frames;
  const layerOffsets = buildOffsets(list);
  const total = layerOffsets[layerOffsets.length - 1] || 0;
  let baseIndex = -1;
  let nextIndex = -1;
  let baseLayer: L.TileLayer | null = null;
  let nextLayer: L.TileLayer | null = null;
  const create = (index: number, z: number) =>
    L.tileLayer(radarTileUrl(radar, list[index]), {
      opacity: 0,
      zIndex: z,
      // RainViewer draws a "Zoom Level Not Supported" tile above zoom 7; stretch zoom 7 tiles instead.
      maxNativeZoom: radar.source === 'rainviewer' ? 7 : 8,
      maxZoom: SATELLITE_MAX_ZOOM,
      className: 'radar-tiles',
      attribution: `Radar &copy; ${RADAR_SOURCES[radar.source].label}`,
    }).addTo(map);
  const drop = (l: L.TileLayer | null) => {
    if (l) map.removeLayer(l);
  };
  const apply = (seconds: number) => {
    const count = list.length;
    const pos = Math.min(positionForOffset(layerOffsets, seconds), Math.max(count - 1, 0));
    const base = Math.min(Math.floor(pos), count - 1);
    const blend = base < count - 1 ? pos - base : 0;
    const wantedNext = base < count - 1 ? base + 1 : -1;
    if (base !== baseIndex) {
      if (nextLayer && nextIndex === base) {
        drop(baseLayer);
        baseLayer = nextLayer;
        baseIndex = base;
        nextLayer = null;
        nextIndex = -1;
        baseLayer.setZIndex(zBase);
      } else {
        drop(baseLayer);
        drop(nextLayer);
        baseIndex = base;
        nextIndex = -1;
        baseLayer = create(base, zBase);
        nextLayer = null;
      }
    }
    if (wantedNext >= 0 && wantedNext !== nextIndex) {
      drop(nextLayer);
      nextIndex = wantedNext;
      nextLayer = create(wantedNext, zBase + 1);
    } else if (wantedNext < 0 && nextLayer) {
      drop(nextLayer);
      nextLayer = null;
      nextIndex = -1;
    }
    const scale = getScale();
    baseLayer?.setOpacity((1 - blend) * RADAR_OPACITY * scale);
    nextLayer?.setOpacity(blend * RADAR_OPACITY * scale);
  };
  return {
    total,
    apply,
    dispose: () => {
      drop(baseLayer);
      drop(nextLayer);
    },
  };
}
type FireRange = 'today' | '24hrs';
type FireMode = 'firms' | 'firesmoke';
type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface Particle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
}

// Esri's Dark Gray Canvas needs no API key and keeps the radar colours readable.
const BASE_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const LABEL_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a>, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OSM</a> contributors';

// Esri World Imagery: daylight satellite photos at the same place and zoom as the
// map, with a boundary and place-name layer on top. No API key needed.
const SATELLITE_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SATELLITE_LABEL_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const SATELLITE_ATTRIBUTION =
  'Satellite &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a>, Maxar, Earthstar Geographics';

const RADAR_OPACITY = 0.86;
/** Real time for one minute of radar animation; 10 minutes take about 1.6 s. */
const RADAR_MINUTE_MS = 160;

// NASA FIRMS active fire tiles (today or the last 24 hours), no key needed.
// The FIRMS tiles are plate carrée (EPSG:4326), not Web Mercator: 512 px per
// tile, 2^(z+1) columns and 2^z rows, with 90°N, 180°W at the top left. Each
// tile is drawn onto canvas map tiles at its true lat/lon bounds so the fire
// marks stay on the land instead of drifting out to sea.
const FIRMS_TILE_BASE = 'https://firms.modaps.eosdis.nasa.gov/mapserver/wmts/fires';
const FIRMS_MAX_NATIVE_ZOOM = 10;
const PLACE_ZOOM = 5;
/** Dark map stops at town level; satellite view zooms in to building level. */
const MAP_MAX_ZOOM = 12;
const SATELLITE_MAX_ZOOM = 18;
/** Infrared cloud tiles are native up to zoom 12 and are scaled above that. */
const INFRARED_MAX_NATIVE_ZOOM = 12;
const INFRARED_OPACITY = 0.62;
const FIRMS_ATTRIBUTION =
  'Fire data &copy; <a href="https://firms.modaps.eosdis.nasa.gov/map/" target="_blank" rel="noreferrer">NASA FIRMS</a>';

// FireSmoke Canada (BlueSky Canada, University of British Columbia) hourly
// smoke forecast. The site cannot be framed, so its forecast image is laid
// over the map at the forecast domain bounds.
const FIRESMOKE_BASE = 'https://firesmoke.ca/forecasts/current';
const FIRESMOKE_BOUNDS: [[number, number], [number, number]] = [[32.0, -160.0], [70.0, -52.0]];
const FIRESMOKE_ATTRIBUTION =
  'Smoke forecast &copy; <a href="https://firesmoke.ca/forecasts/current/" target="_blank" rel="noreferrer">FireSmoke.ca</a> (BlueSky Canada, UBC)';
const SMOKE_COLOURS = ['#fff7bc', '#fee391', '#fec44f', '#fe9929', '#cc4c02', '#662506'];
const SMOKE_TICKS = ['1', '10', '28', '60', '120', '250+'];

function firmsTileUrl(range: FireRange, z: number, y: number, x: number): string {
  return `${FIRMS_TILE_BASE}/${range}/${z}/${y}/${x}`;
}

/** Hourly FireSmoke Canada forecast image for a UTC hour (epoch ms). */
function smokeImageUrl(hourMs: number): string {
  const d = new Date(hourMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${FIRESMOKE_BASE}/images/hourly_${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}00.png`;
}

/** True for places in the United States, Canada or Mexico. */
function isNorthAmerica(place: { countryCode?: string; latitude: number; longitude: number }): boolean {
  const code = (place.countryCode ?? '').toUpperCase();
  if (code === 'US' || code === 'CA' || code === 'MX') return true;
  if (code) return false;
  return place.latitude >= 14 && place.latitude <= 84 && place.longitude >= -170 && place.longitude <= -50;
}

interface FirmsTileLayerOptions extends L.GridLayerOptions {
  range: FireRange;
  mapRef: L.Map;
  onTileLoaded: () => void;
  onTileFailed: () => void;
}

/** Draws the plate carrée FIRMS tiles at their true lat/lon place on the Web Mercator map. */
class FirmsTileLayer extends L.GridLayer {
  private firmsOptions: FirmsTileLayerOptions;
  private images: HTMLImageElement[] = [];
  private removed = false;

  constructor(options: FirmsTileLayerOptions) {
    super(options);
    this.firmsOptions = options;
  }

  onRemove(map: L.Map): this {
    this.removed = true;
    for (const image of this.images) image.src = '';
    this.images = [];
    return super.onRemove(map);
  }

  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;
    const ctx = tile.getContext('2d');
    if (!ctx) {
      done();
      return tile;
    }
    const map = this.firmsOptions.mapRef;
    const origin = coords.scaleBy(size);
    const nw = map.unproject(origin, coords.z);
    const se = map.unproject(origin.add(size), coords.z);
    const north = Math.min(85.051129, nw.lat);
    const south = Math.max(-85.051129, se.lat);
    const west = nw.lng;
    const east = se.lng;

    // A 512 px FIRMS tile at zoom f covers the same ground as Leaflet zoom f + 2.
    const firmsZoom = Math.max(0, Math.min(FIRMS_MAX_NATIVE_ZOOM, coords.z - 2));
    const cols = 2 ** (firmsZoom + 1);
    const rows = 2 ** firmsZoom;
    const lonSpan = 360 / cols;
    const latSpan = 180 / rows;
    const rowDeg = latSpan / 512;
    const startX = Math.floor((west + 180) / lonSpan);
    const endX = Math.floor((east + 180) / lonSpan);
    // Map latitude to the canvas tile y (pixels). The FIRMS image is linear in
    // latitude, but the map is Web Mercator: each image row must go to its own
    // Mercator y. Stretching the whole image between its top and bottom edges
    // pushes fires away from the equator, out over the sea.
    const yFor = (lat: number) => {
      const safeLat = Math.max(-85.051129, Math.min(85.051129, lat));
      return map.project(L.latLng(safeLat, 0), coords.z).y - origin.y;
    };

    let pending = 0;
    let loaded = 0;
    const finish = () => {
      if (pending > 0 || this.removed) return;
      if (loaded === 0) this.firmsOptions.onTileFailed();
      done(undefined, tile);
    };

    for (let tx = startX; tx <= endX; tx += 1) {
      const wrappedX = ((tx % cols) + cols) % cols;
      const tileWest = -180 + tx * lonSpan;
      const dx = map.project(L.latLng(0, tileWest), coords.z).x - origin.x;
      const dw = map.project(L.latLng(0, tileWest + lonSpan), coords.z).x - origin.x - dx;
      for (let ty = 0; ty < rows; ty += 1) {
        const tileNorth = 90 - ty * latSpan;
        const tileSouth = tileNorth - latSpan;
        // Only the part of this FIRMS tile that falls inside the canvas tile.
        const topLat = Math.min(tileNorth, north);
        const bottomLat = Math.max(tileSouth, south);
        if (topLat <= bottomLat) continue;
        const firstRow = Math.max(0, Math.ceil((tileNorth - topLat) / rowDeg) - 1);
        const lastRow = Math.min(511, Math.floor((tileNorth - bottomLat) / rowDeg));
        if (firstRow > lastRow) continue;
        pending += 1;
        const image = new Image();
        this.images.push(image);
        image.onload = () => {
          pending -= 1;
          loaded += 1;
          if (this.removed) return;
          for (let sy = firstRow; sy <= lastRow; sy += 1) {
            const rowNorth = tileNorth - sy * rowDeg;
            const rowSouth = rowNorth - rowDeg;
            const y0 = yFor(rowNorth);
            const y1 = yFor(rowSouth);
            if (y1 <= y0) continue;
            ctx.drawImage(image, 0, sy, 512, 1, dx, y0, dw, y1 - y0);
          }
          this.firmsOptions.onTileLoaded();
          finish();
        };
        image.onerror = () => {
          pending -= 1;
          finish();
        };
        image.src = firmsTileUrl(this.firmsOptions.range, firmsZoom, ty, wrappedX);
      }
    }
    if (pending === 0) done(undefined, tile);
    return tile;
  }
}

/** Seconds from the first frame to each frame. Gaps fall back to 10 minutes. */
function buildOffsets(frames: RadarFrame[]): number[] {
  const offsets = [0];
  for (let i = 1; i < frames.length; i += 1) {
    const gap = frames[i].time - frames[i - 1].time;
    offsets.push(offsets[i - 1] + (gap > 0 ? gap : 600));
  }
  return offsets;
}

/** Fractional frame position (0 = first frame, n - 1 = last frame) for a time offset. */
function positionForOffset(offsets: number[], seconds: number): number {
  const count = offsets.length;
  if (count <= 1) return 0;
  const clamped = Math.min(Math.max(seconds, 0), offsets[count - 1]);
  for (let i = 0; i < count - 1; i += 1) {
    if (clamped <= offsets[i + 1]) {
      const span = offsets[i + 1] - offsets[i] || 1;
      return i + (clamped - offsets[i]) / span;
    }
  }
  return count - 1;
}

/** Interpolated frame time (epoch seconds) for a time offset. */
function timeForOffset(frames: RadarFrame[], offsets: number[], seconds: number): number {
  const count = frames.length;
  if (!count) return Date.now() / 1000;
  if (count === 1) return frames[0].time;
  const clamped = Math.min(Math.max(seconds, 0), offsets[count - 1]);
  for (let i = 0; i < count - 1; i += 1) {
    if (clamped <= offsets[i + 1]) {
      const span = offsets[i + 1] - offsets[i] || 1;
      return frames[i].time + ((clamped - offsets[i]) / span) * (frames[i + 1].time - frames[i].time);
    }
  }
  return frames[count - 1].time;
}

function frameClock(epochSeconds: number, timeZone: string, timeFormat: TimeFormat): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(epochSeconds * 1000));
    return formatClockTime(formatted, timeFormat);
  } catch {
    return formatClockTime(new Date(epochSeconds * 1000).toISOString().slice(11, 16), timeFormat);
  }
}

function relativeFrameLabel(epochSeconds: number, nowSeconds: number): string {
  const minutes = Math.round((epochSeconds - nowSeconds) / 60);
  if (minutes >= 1) return `+${minutes} min`;
  if (minutes > -10) return 'Now';
  const ago = Math.abs(minutes);
  if (ago >= 60) {
    const hours = Math.floor(ago / 60);
    const rest = ago % 60;
    return rest ? `${hours}h ${rest}m ago` : `${hours}h ago`;
  }
  return `${ago} min ago`;
}

function spanLabel(epochSeconds: number, nowSeconds: number): string {
  const minutes = Math.max(0, Math.round((nowSeconds - epochSeconds) / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours && !rest) return 'Now';
  if (!hours) return `${rest} min ago`;
  if (!rest) return `${hours}h ago`;
  return `${hours}h ${rest}m ago`;
}

function windColor(speed: number): string {
  if (speed < 4) return 'rgba(125, 211, 252, 0.8)';
  if (speed < 9) return 'rgba(110, 231, 208, 0.84)';
  if (speed < 15) return 'rgba(253, 230, 138, 0.88)';
  if (speed < 24) return 'rgba(251, 146, 60, 0.9)';
  return 'rgba(251, 113, 133, 0.92)';
}

/** Windy.com forecast product that matches the selected model where one exists. */
const WINDY_PRODUCTS: Partial<Record<ModelId, string>> = {
  gfs_seamless: 'gfs',
  icon_seamless: 'icon',
  jma_seamless: 'jma',
  ukmo_seamless: 'ukv',
  meteofrance_seamless: 'arome',
};

function windyEmbedUrl(latitude: number, longitude: number, zoom: number, modelId: ModelId, units: Units): string {
  const params = new URLSearchParams({
    lat: latitude.toFixed(3),
    lon: longitude.toFixed(3),
    detailLat: latitude.toFixed(3),
    detailLon: longitude.toFixed(3),
    width: '650',
    height: '450',
    zoom: String(Math.round(zoom * 10) / 10),
    level: 'surface',
    overlay: 'wind',
    product: WINDY_PRODUCTS[modelId] ?? 'ecmwf',
    menu: '',
    message: 'true',
    marker: 'true',
    calendar: 'now',
    pressure: 'true',
    type: 'map',
    location: 'coordinates',
    detail: '',
    metricWind: units === 'imperial' ? 'mph' : 'default',
    metricTemp: 'default',
    radarRange: '-1',
  });
  return `https://embed.windy.com/embed2.html?${params.toString()}`;
}

// Remembered while the app is open, so a location change (which remounts the radar) keeps the same view.
let rememberedLayer: Layer = 'precip';

export function RadarView({ data, model, units, refreshKey, timeFormat, onLocate, locating }: RadarViewProps) {
  const { place, timezone } = data;

  const [layer, setLayer] = useState<Layer>(rememberedLayer);
  const [stack, setStack] = useState<StackState>(() => loadStack());
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const layerRef = useRef<Layer>(rememberedLayer);
  layerRef.current = layer;
  rememberedLayer = layer;
  const lastSingleLayerRef = useRef<Layer>('precip');
  const [stackRadar, setStackRadar] = useState<Partial<Record<'rain' | 'precip', RadarData>>>({});
  const fireLayerRef = useRef<L.Layer | null>(null);
  const smokeOverlayRef = useRef<L.ImageOverlay | null>(null);
  const isStack = layer === 'stack';
  const [windMode, setWindModeState] = useState<WindMode>(() => loadWindMode());
  const setWindMode = (mode: WindMode) => {
    setWindModeState(mode);
    saveWindMode(mode);
  };
  const [radarSource, setRadarSourceState] = useState<RadarSource>(() => loadRadarSource());
  const setRadarSource = (source: RadarSource) => {
    setRadarSourceState(source);
    saveRadarSource(source);
  };
  const [infrared, setInfraredState] = useState<boolean>(() => loadRadarInfrared());
  const setInfrared = (on: boolean) => {
    setInfraredState(on);
    saveRadarInfrared(on);
  };
  const [satellite, setSatelliteState] = useState<boolean>(() => loadRadarSatellite());
  const setSatellite = (on: boolean) => {
    setSatelliteState(on);
    saveRadarSatellite(on);
  };
  const otherRadarSource: RadarSource = radarSource === 'rainviewer' ? 'librewxr' : 'rainviewer';
  const switchRadarSource = (source: RadarSource) => {
    if (source === radarSource) return;
    setPlaying(true);
    setRadarSource(source);
  };
  const mapElRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onLocateRef = useRef(onLocate);
  onLocateRef.current = onLocate;
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLabelLayerRef = useRef<L.TileLayer | null>(null);
  // Exact centre the map should keep while zooming. Leaflet rounds the centre to
  // whole pixels on each zoom, which drifts far off the place when zooming from
  // the wide opening view down to street level. Keeping the anchor avoids that.
  const centerAnchorRef = useRef<L.LatLng | null>(null);
  const [mapZoom, setMapZoom] = useState(PLACE_ZOOM);
  const [mapMaxZoom, setMapMaxZoom] = useState(MAP_MAX_ZOOM);
  const [mapReady, setMapReady] = useState(false);

  const [radar, setRadar] = useState<RadarData | null>(null);
  const [radarStatus, setRadarStatus] = useState<LoadStatus>('loading');
  const [radarError, setRadarError] = useState('');
  const [radarReloadKey, setRadarReloadKey] = useState(0);
  // Infrared satellite cloud layer for the Weather radar maps.
  const [clouds, setClouds] = useState<InfraredClouds | null>(null);
  const [cloudStatus, setCloudStatus] = useState<LoadStatus>('idle');
  const [cloudError, setCloudError] = useState('');
  const [cloudReloadKey, setCloudReloadKey] = useState(0);
  const lastCloudRefreshRef = useRef(refreshKey);
  // Playhead position on the radar timeline, in minutes from the first frame.
  const [playMinutes, setPlayMinutes] = useState(0);
  const playSecondsRef = useRef(0);
  const applyOpacityRef = useRef<(seconds: number) => void>(() => {});
  // Radar and cloud opacity, 20 to 100 percent of the normal strength.
  const [opacityPct, setOpacityPct] = useState(100);
  const opacityScaleRef = useRef(1);
  const cloudLayerRef = useRef<L.TileLayer | null>(null);
  // The loop starts by itself and keeps going until the user stops it.
  const [playing, setPlaying] = useState(true);

  const [windStatus, setWindStatus] = useState<LoadStatus>('idle');
  const [windError, setWindError] = useState('');
  const [windReloadKey, setWindReloadKey] = useState(0);
  const [windTime, setWindTime] = useState('');
  const [windFallback, setWindFallback] = useState(false);
  // Windy.com is an iframe, so it is given the current map view when it opens.
  const [windyView, setWindyView] = useState<{ lat: number; lon: number; zoom: number }>(() => ({
    lat: place.latitude,
    lon: place.longitude,
    zoom: PLACE_ZOOM,
  }));
  const [windyReloadKey, setWindyReloadKey] = useState(0);

  // Fire Smoke layer: NASA FIRMS everywhere, plus the FireSmoke Canada smoke
  // forecast in North America (press Fire Smoke again to switch between them).
  const northAmerica = isNorthAmerica(place);
  const [fireMode, setFireMode] = useState<FireMode>('firms');
  const smokeActive = layer === 'fire' && northAmerica && fireMode === 'firesmoke';
  const [fireRange, setFireRange] = useState<FireRange>('today');
  const [fireStatus, setFireStatus] = useState<LoadStatus>('idle');
  const [fireError, setFireError] = useState('');
  const [fireReloadKey, setFireReloadKey] = useState(0);
  const [smokeStatus, setSmokeStatus] = useState<LoadStatus>('idle');
  const [smokeHour, setSmokeHour] = useState<number | null>(null);
  const [smokeReloadKey, setSmokeReloadKey] = useState(0);
  const cloudsActive = (layer === 'precip' && infrared) || (isStack && stack.clouds.on);
  const windLiveActive = (layer === 'wind' && windMode === 'live') || (isStack && stack.wind.on);
  const fireTilesActive = (layer === 'fire' && !smokeActive) || (isStack && stack.fire.on);
  const smokeOverlayActive = smokeActive || (isStack && northAmerica && stack.smoke.on);

  const placeRef = useRef(place);
  placeRef.current = place;

  /* ---------------- Base map ---------------- */
  useEffect(() => {
    const container = mapElRef.current;
    if (!container) return;
    const startingPlace = placeRef.current;
    const map = L.map(container, {
      center: [startingPlace.latitude, startingPlace.longitude],
      zoom: PLACE_ZOOM,
      minZoom: 2,
      maxZoom: MAP_MAX_ZOOM,
      zoomControl: false,
      scrollWheelZoom: false,
      attributionControl: false,
      zoomSnap: 0.5,
      // Skip Leaflet's CSS zoom/fade animations. On slow devices the fade cleanup
      // can run late and leave old label tiles under the new ones, which looks
      // like doubled city names. Instant zoom keeps the tile layers in sync.
      zoomAnimation: false,
      fadeAnimation: false,
    });
    baseLayerRef.current = L.tileLayer(BASE_TILES, {
      maxZoom: 16,
      attribution: MAP_ATTRIBUTION,
      className: 'base-tiles',
      zIndex: 1,
    }).addTo(map);
    labelLayerRef.current = L.tileLayer(LABEL_TILES, {
      maxZoom: 16,
      className: 'label-tiles',
      zIndex: 4,
    }).addTo(map);
    satelliteLayerRef.current = L.tileLayer(SATELLITE_TILES, {
      maxZoom: SATELLITE_MAX_ZOOM,
      attribution: SATELLITE_ATTRIBUTION,
      className: 'satellite-tiles',
      zIndex: 1,
    });
    satelliteLabelLayerRef.current = L.tileLayer(SATELLITE_LABEL_TILES, {
      maxZoom: SATELLITE_MAX_ZOOM,
      className: 'satellite-label-tiles',
      zIndex: 4,
    });
    L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);
    centerAnchorRef.current = L.latLng(startingPlace.latitude, startingPlace.longitude);
    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
      // After a zoom around a point (double tap or pinch), keep that new centre.
      centerAnchorRef.current = map.getCenter();
    });
    map.on('dragend', () => {
      centerAnchorRef.current = map.getCenter();
    });

    const markerIcon = L.divIcon({
      className: 'radar-marker-wrap',
      html: '<div class="radar-marker"><span class="radar-marker-ring"></span><span class="radar-marker-dot"></span></div>',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    markerRef.current = L.marker([startingPlace.latitude, startingPlace.longitude], {
      icon: markerIcon,
      keyboard: false,
      interactive: true,
      zIndexOffset: 500,
      title: 'Use my current location',
    }).addTo(map);
    markerRef.current.on('click', () => onLocateRef.current());

    mapRef.current = map;
    setMapReady(true);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      markerRef.current = null;
      baseLayerRef.current = null;
      labelLayerRef.current = null;
      satelliteLayerRef.current = null;
      satelliteLabelLayerRef.current = null;
      centerAnchorRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  /* ---------------- Recentre when the place changes ----------------
     All maps share this one view: switching layers never changes the centre or zoom. */
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    centerAnchorRef.current = L.latLng(place.latitude, place.longitude);
    marker.setLatLng([place.latitude, place.longitude]);
    map.setView([place.latitude, place.longitude], map.getZoom(), { animate: true });
  }, [place.latitude, place.longitude, mapReady]);

  /* ---------------- Satellite daylight base map ----------------
     One Leaflet map serves all three radar layers, so the toggle switches the
     base map under Weather radar, Wind radar (live flow) and Fire Smoke alike.
     Satellite view zooms in further (to building level) and stays at the same
     centre and zoom as the dark map. */
  useEffect(() => {
    const map = mapRef.current;
    const base = baseLayerRef.current;
    const labels = labelLayerRef.current;
    const sat = satelliteLayerRef.current;
    const satLabels = satelliteLabelLayerRef.current;
    if (!map || !mapReady || !base || !labels || !sat || !satLabels) return;
    setMapMaxZoom(satellite ? SATELLITE_MAX_ZOOM : MAP_MAX_ZOOM);
    if (satellite) {
      if (map.hasLayer(base)) map.removeLayer(base);
      if (map.hasLayer(labels)) map.removeLayer(labels);
      map.setMaxZoom(SATELLITE_MAX_ZOOM);
      if (!map.hasLayer(sat)) sat.addTo(map);
      if (!map.hasLayer(satLabels)) satLabels.addTo(map);
    } else {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (map.hasLayer(satLabels)) map.removeLayer(satLabels);
      map.setMaxZoom(MAP_MAX_ZOOM);
      if (!map.hasLayer(base)) base.addTo(map);
      if (!map.hasLayer(labels)) labels.addTo(map);
      if (map.getZoom() > MAP_MAX_ZOOM) map.setZoom(MAP_MAX_ZOOM, { animate: false });
    }
  }, [satellite, mapReady]);

  /* ---------------- Windy.com starts at the current map view ---------------- */
  useEffect(() => {
    if (layer !== 'wind' || windMode !== 'windy') return;
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    setWindyView({ lat: center.lat, lon: center.lng, zoom: map.getZoom() });
  }, [layer, windMode, mapReady, place.latitude, place.longitude]);

  /* ---------------- A place outside North America cannot show FireSmoke Canada ---------------- */
  useEffect(() => {
    if (!northAmerica) setFireMode('firms');
  }, [northAmerica]);

  /* ---------------- NASA FIRMS fire tiles ---------------- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !fireTilesActive) return;
    let disposed = false;
    let loaded = false;
    let loadedTiles = 0;
    let failedTiles = 0;
    setFireStatus('loading');
    setFireError('');
    const markReady = () => {
      if (disposed || loaded) return;
      loaded = true;
      setFireStatus('ready');
    };
    const markError = () => {
      if (disposed || loaded) return;
      loaded = true;
      setFireStatus('error');
      setFireError('NASA FIRMS fire data is unavailable right now.');
    };
    const fireLayer = new FirmsTileLayer({
      range: fireRange,
      mapRef: map,
      tileSize: 256,
      minZoom: 2,
      maxZoom: SATELLITE_MAX_ZOOM,
      zIndex: 25,
      opacity: layerRef.current === 'stack' ? 0.95 * (stackRef.current.fire.pct / 100) : 0.95,
      className: 'fire-tiles',
      attribution: FIRMS_ATTRIBUTION,
      onTileLoaded: () => {
        loadedTiles += 1;
        markReady();
      },
      onTileFailed: () => {
        if (loadedTiles === 0) failedTiles += 1;
      },
    });
    fireLayer.addTo(map);
    fireLayerRef.current = fireLayer;
    // Keep the loading note from staying on screen if no tile answers.
    const timer = window.setTimeout(() => {
      if (loadedTiles === 0 && failedTiles > 0) markError();
      else markReady();
    }, 7000);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      fireLayerRef.current = null;
      map.removeLayer(fireLayer);
    };
  }, [mapReady, fireTilesActive, fireRange, fireReloadKey, refreshKey]);

  /* ---------------- FireSmoke Canada smoke forecast overlay ---------------- */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !smokeOverlayActive) return;
    let disposed = false;
    let overlay: L.ImageOverlay | null = null;
    setSmokeStatus('loading');
    setSmokeHour(null);

    const probe = (url: string) =>
      new Promise<boolean>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      });

    void (async () => {
      // Use the current UTC hour; try nearby hours in case the run starts or ends now.
      const nowHour = Math.floor(Date.now() / 3600000) * 3600000;
      let hour = nowHour;
      let url = '';
      let found = false;
      for (const offset of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
        const candidateHour = nowHour + offset * 3600000;
        const candidateUrl = smokeImageUrl(candidateHour);
        const ok = await probe(candidateUrl);
        if (disposed) return;
        if (ok) {
          hour = candidateHour;
          url = candidateUrl;
          found = true;
          break;
        }
      }
      if (disposed) return;
      if (!found) {
        setSmokeStatus('error');
        return;
      }
      overlay = L.imageOverlay(url, FIRESMOKE_BOUNDS, {
        opacity: layerRef.current === 'stack' ? 0.72 * (stackRef.current.smoke.pct / 100) : 0.72,
        zIndex: 24,
        className: 'smoke-image',
        attribution: FIRESMOKE_ATTRIBUTION,
      }).addTo(map);
      smokeOverlayRef.current = overlay;
      setSmokeHour(hour);
      setSmokeStatus('ready');
    })();

    return () => {
      disposed = true;
      smokeOverlayRef.current = null;
      if (overlay) map.removeLayer(overlay);
    };
  }, [mapReady, smokeOverlayActive, smokeReloadKey, refreshKey]);

  /* ---------------- Radar frames ---------------- */
  const lastRefreshRef = useRef(refreshKey);
  useEffect(() => {
    if (layer !== 'precip') return;
    const controller = new AbortController();
    const force = lastRefreshRef.current !== refreshKey;
    lastRefreshRef.current = refreshKey;
    setRadarStatus('loading');
    setRadarError('');
    setRadar(null);
    fetchRadarFrames(radarSource, controller.signal, force)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setRadar(payload);
        let lastPast = 0;
        payload.frames.forEach((frame, index) => {
          if (!frame.forecast) lastPast = index;
        });
        const offsets = buildOffsets(payload.frames);
        const startSeconds = offsets[lastPast] ?? 0;
        playSecondsRef.current = startSeconds;
        setPlayMinutes(Math.round(startSeconds / 60));
        setRadarStatus('ready');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setRadarError(error instanceof Error ? error.message : 'Could not load radar frames.');
        setRadarStatus('error');
      });
    return () => controller.abort();
  }, [radarReloadKey, layer, refreshKey, radarSource]);

  /* ---------------- Infrared satellite clouds (Weather radar) ---------------- */
  useEffect(() => {
    if (!cloudsActive) return;
    const controller = new AbortController();
    const force = lastCloudRefreshRef.current !== refreshKey;
    lastCloudRefreshRef.current = refreshKey;
    setCloudStatus('loading');
    setCloudError('');
    fetchInfraredClouds(controller.signal, force)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setClouds(payload);
        setCloudStatus('ready');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setCloudError(error instanceof Error ? error.message : 'Infrared clouds are unavailable right now.');
        setCloudStatus('error');
      });
    return () => controller.abort();
  }, [cloudsActive, cloudReloadKey, refreshKey]);

  /* ---------------- Infrared cloud tile layer ----------------
     The latest hourly infrared image shows the current cloud cover. It sits
     above the base map and labels and below the radar frames, so rain echoes
     stay readable over the clouds. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !cloudsActive || !clouds || clouds.frames.length === 0) return;
    const latest = clouds.frames.reduce((a, b) => (b.time > a.time ? b : a));
    const cloudLayer = L.tileLayer(infraredTileUrl(clouds, latest), {
      opacity: INFRARED_OPACITY * (layerRef.current === 'stack' ? stackRef.current.clouds.pct / 100 : opacityScaleRef.current),
      zIndex: 3,
      maxNativeZoom: INFRARED_MAX_NATIVE_ZOOM,
      maxZoom: SATELLITE_MAX_ZOOM,
      className: 'infrared-tiles',
      attribution: `Infrared clouds &copy; ${RADAR_SOURCES[clouds.source].label}`,
    }).addTo(map);
    cloudLayerRef.current = cloudLayer;
    return () => {
      cloudLayerRef.current = null;
      map.removeLayer(cloudLayer);
    };
  }, [mapReady, cloudsActive, clouds]);

  const frames = radar?.frames ?? [];
  const offsets = useMemo(() => buildOffsets(frames), [frames]);
  const totalSeconds = offsets.length ? offsets[offsets.length - 1] : 0;
  const totalMinutes = Math.round(totalSeconds / 60);
  const clampedMinutes = Math.min(Math.max(playMinutes, 0), totalMinutes);
  const playSeconds = clampedMinutes * 60;
  const currentTime = timeForOffset(frames, offsets, playSeconds);
  const cloudFrame = useMemo(() => {
    if (!clouds || clouds.frames.length === 0) return null;
    return clouds.frames.reduce((a, b) => (b.time > a.time ? b : a));
  }, [clouds]);

  // The playhead moves minute by minute; each minute takes RADAR_MINUTE_MS.
  useEffect(() => {
    if (!playing || layer !== 'precip' || frames.length < 2 || totalSeconds <= 0) return;
    let rafId = 0;
    let last = performance.now();
    let lastShown = Math.round(playSecondsRef.current / 60);
    const tick = (now: number) => {
      const elapsed = Math.min(now - last, 250);
      last = now;
      let seconds = playSecondsRef.current + (elapsed / RADAR_MINUTE_MS) * 60;
      if (seconds >= totalSeconds) seconds %= totalSeconds;
      playSecondsRef.current = seconds;
      applyOpacityRef.current(seconds);
      const shown = Math.round(seconds / 60);
      if (shown !== lastShown) {
        lastShown = shown;
        setPlayMinutes(shown);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, layer, frames.length, totalSeconds]);

  // When the loop is stopped, keep the map on the exact minute the slider shows.
  useEffect(() => {
    if (playing && layer === 'precip') return;
    playSecondsRef.current = playMinutes * 60;
    applyOpacityRef.current(playMinutes * 60);
  }, [playMinutes, playing, layer, frames.length, totalSeconds, mapReady, radar]);

  /* ---------------- Resume the loop when the radar is focused again ---------------- */
  useEffect(() => {
    const resume = () => {
      if (layer === 'precip' && document.visibilityState === 'visible') setPlaying(true);
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    };
  }, [layer]);

  /* ---------------- Precipitation tile layers ----------------
     Two tile layers are stacked: the current frame fades out while the next
     frame fades in, so both radar sources change smoothly minute by minute. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !radar || layer !== 'precip' || !mapReady || radar.frames.length === 0) return;
    const list = radar.frames;
    const layerOffsets = buildOffsets(list);
    let baseIndex = -1;
    let nextIndex = -1;
    let baseLayer: L.TileLayer | null = null;
    let nextLayer: L.TileLayer | null = null;

    const createLayer = (index: number, zIndex: number) =>
      L.tileLayer(radarTileUrl(radar, list[index]), {
        opacity: 0,
        zIndex,
        maxNativeZoom: 8,
        maxZoom: SATELLITE_MAX_ZOOM,
        className: 'radar-tiles',
        attribution: `Radar &copy; ${RADAR_SOURCES[radar.source].label}`,
      }).addTo(map);

    const removeLayer = (tileLayer: L.TileLayer | null) => {
      if (tileLayer) map.removeLayer(tileLayer);
    };

    const apply = (seconds: number) => {
      const count = list.length;
      const pos = Math.min(positionForOffset(layerOffsets, seconds), Math.max(count - 1, 0));
      const base = Math.min(Math.floor(pos), count - 1);
      const blend = base < count - 1 ? pos - base : 0;
      const wantedNext = base < count - 1 ? base + 1 : -1;

      if (base !== baseIndex) {
        if (nextLayer && nextIndex === base) {
          // The faded-in layer becomes the current one; reuse its tiles.
          removeLayer(baseLayer);
          baseLayer = nextLayer;
          baseIndex = base;
          nextLayer = null;
          nextIndex = -1;
          baseLayer.setZIndex(10);
        } else {
          removeLayer(baseLayer);
          removeLayer(nextLayer);
          baseIndex = base;
          nextIndex = -1;
          baseLayer = createLayer(base, 10);
          nextLayer = null;
        }
      }
      if (wantedNext >= 0 && wantedNext !== nextIndex) {
        removeLayer(nextLayer);
        nextIndex = wantedNext;
        nextLayer = createLayer(wantedNext, 11);
      } else if (wantedNext < 0 && nextLayer) {
        removeLayer(nextLayer);
        nextLayer = null;
        nextIndex = -1;
      }
      baseLayer?.setOpacity((1 - blend) * RADAR_OPACITY * opacityScaleRef.current);
      if (nextLayer) nextLayer.setOpacity(blend * RADAR_OPACITY * opacityScaleRef.current);
    };

    applyOpacityRef.current = apply;
    apply(playSecondsRef.current);
    return () => {
      applyOpacityRef.current = () => {};
      removeLayer(baseLayer);
      removeLayer(nextLayer);
    };
  }, [mapReady, radar, layer]);

  /* ---------------- Stacked Radar: frames, animation and live opacity ---------------- */
  useEffect(() => {
    if (!isStack) return;
    const controller = new AbortController();
    (['rain', 'precip'] as const).forEach((key) => {
      if (!stack[key].on || stackRadar[key]) return;
      fetchRadarFrames(key === 'rain' ? 'rainviewer' : 'librewxr', controller.signal, false)
        .then((payload) => {
          if (!controller.signal.aborted) setStackRadar((prev) => ({ ...prev, [key]: payload }));
        })
        .catch(() => {});
    });
    return () => controller.abort();
  }, [isStack, stack.rain.on, stack.precip.on, stackRadar.rain, stackRadar.precip]);

  useEffect(() => {
    // New data when the app refreshes.
    setStackRadar({});
  }, [refreshKey, radarReloadKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isStack) return;
    const animators: Array<ReturnType<typeof createRadarAnimator>> = [];
    if (stack.rain.on && stackRadar.rain && stackRadar.rain.frames.length)
      animators.push(createRadarAnimator(map, stackRadar.rain, 10, () => stackRef.current.rain.pct / 100));
    if (stack.precip.on && stackRadar.precip && stackRadar.precip.frames.length)
      animators.push(createRadarAnimator(map, stackRadar.precip, 12, () => stackRef.current.precip.pct / 100));
    if (animators.length === 0) return;
    const periodMs = Math.max(...animators.map((a) => (a.total / 60) * RADAR_MINUTE_MS), 1000);
    let rafId = 0;
    let startedAt = performance.now();
    const tick = (now: number) => {
      const p = ((now - startedAt) % periodMs) / periodMs;
      animators.forEach((a) => a.apply(p * a.total));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      animators.forEach((a) => a.dispose());
    };
  }, [mapReady, isStack, stack.rain.on, stack.precip.on, stackRadar.rain, stackRadar.precip]);

  useEffect(() => {
    try {
      localStorage.setItem(STACK_KEY, JSON.stringify(stack));
    } catch {
      /* storage may be unavailable */
    }
    if (layerRef.current !== 'stack') return;
    cloudLayerRef.current?.setOpacity(INFRARED_OPACITY * (stack.clouds.pct / 100));
    (fireLayerRef.current as L.GridLayer | null)?.setOpacity(0.95 * (stack.fire.pct / 100));
    smokeOverlayRef.current?.setOpacity(0.72 * (stack.smoke.pct / 100));
  }, [stack]);

  /* ---------------- Wind particle layer ---------------- */
  useEffect(() => {
    const map = mapRef.current;
    const canvas = canvasRef.current;
    if (!map || !canvas || !windLiveActive) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let disposed = false;
    let grid: WindGrid | null = null;
    let particles: Particle[] = [];
    let rafId = 0;
    let controller: AbortController | null = null;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const makeParticle = (): Particle => ({
      x: Math.random() * width,
      y: Math.random() * height,
      age: Math.random() * 60,
      maxAge: 60 + Math.random() * 100,
    });

    const seed = () => {
      const count = Math.round(clamp((width * height) / 780, 140, 540));
      particles = Array.from({ length: count }, makeParticle);
    };

    const clearCanvas = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      clearCanvas();
      seed();
    };

    const sample = (x: number, y: number): { u: number; v: number; speed: number } => {
      if (!grid) return { u: 0, v: 0, speed: 0 };
      const latlng = map.containerPointToLatLng([x, y]);
      let relLng = latlng.lng - grid.west;
      const spanLng = grid.east - grid.west;
      if (relLng < -spanLng / 2) relLng += 360;
      if (relLng > spanLng + spanLng / 2) relLng -= 360;
      const fx = clamp(relLng / spanLng, 0, 1) * (grid.cols - 1);
      const fy = clamp((grid.north - latlng.lat) / (grid.north - grid.south), 0, 1) * (grid.rows - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(x0 + 1, grid.cols - 1);
      const y1 = Math.min(y0 + 1, grid.rows - 1);
      const wx = fx - x0;
      const wy = fy - y0;
      const i00 = y0 * grid.cols + x0;
      const i10 = y0 * grid.cols + x1;
      const i01 = y1 * grid.cols + x0;
      const i11 = y1 * grid.cols + x1;
      const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
      const u = lerp(lerp(grid.u[i00], grid.u[i10], wx), lerp(grid.u[i01], grid.u[i11], wx), wy);
      const v = lerp(lerp(grid.v[i00], grid.v[i10], wx), lerp(grid.v[i01], grid.v[i11], wx), wy);
      const speed = lerp(lerp(grid.speed[i00], grid.speed[i10], wx), lerp(grid.speed[i01], grid.speed[i11], wx), wy);
      return { u, v, speed };
    };

    const stop = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };

    const draw = () => {
      if (disposed) return;
      rafId = 0;
      if (!grid) return;
      // Fade old streaks instead of clearing, which leaves soft trails.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.3;

      for (const particle of particles) {
        const { u, v, speed } = sample(particle.x, particle.y);
        const nx = particle.x + u * 0.2;
        const ny = particle.y - v * 0.2;
        particle.age += 1;
        if (nx < -6 || nx > width + 6 || ny < -6 || ny > height + 6 || particle.age > particle.maxAge) {
          Object.assign(particle, makeParticle());
          continue;
        }
        ctx.strokeStyle = windColor(speed);
        ctx.beginPath();
        ctx.moveTo(particle.x, particle.y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        particle.x = nx;
        particle.y = ny;
      }
      rafId = requestAnimationFrame(draw);
    };

    const start = () => {
      if (!rafId && grid && !disposed) rafId = requestAnimationFrame(draw);
    };

    const load = async () => {
      stop();
      controller?.abort();
      const request = new AbortController();
      controller = request;
      grid = null;
      clearCanvas();
      setWindStatus('loading');
      setWindError('');
      setWindFallback(false);

      const b = map.getBounds();
      const c = map.getCenter();
      const bounds = normaliseWindBounds(
        { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() },
        c.lat,
        c.lng,
      );

      try {
        let result: WindGrid;
        try {
          result = await fetchWindGrid(bounds, model.id, units, request.signal);
        } catch (firstError) {
          if (request.signal.aborted) return;
          if (model.id !== 'best_match' && firstError instanceof ApiError && firstError.status === 400) {
            result = await fetchWindGrid(bounds, 'best_match', units, request.signal);
            if (!request.signal.aborted) setWindFallback(true);
          } else {
            throw firstError;
          }
        }
        if (request.signal.aborted || disposed) return;
        grid = result;
        setWindTime(result.time);
        setWindStatus('ready');
        start();
      } catch (error) {
        if (request.signal.aborted || disposed) return;
        setWindError(error instanceof Error ? error.message : 'Wind data is unavailable.');
        setWindStatus('error');
      }
    };

    resize();
    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (grid) start();
    });
    resizeObserver.observe(canvas);

    const onMoveStart = () => {
      stop();
      clearCanvas();
    };
    const onMoveEnd = () => {
      void load();
    };
    map.on('movestart', onMoveStart);
    map.on('moveend', onMoveEnd);
    void load();

    return () => {
      disposed = true;
      stop();
      controller?.abort();
      resizeObserver.disconnect();
      map.off('movestart', onMoveStart);
      map.off('moveend', onMoveEnd);
      clearCanvas();
    };
  }, [mapReady, windLiveActive, model.id, units, windReloadKey, refreshKey]);

  /* ---------------- Derived labels ---------------- */
  const nowSeconds = Date.now() / 1000;
  const frameInfo = useMemo(() => {
    if (!frames.length) return null;
    const framePos = Math.min(positionForOffset(offsets, playSeconds), Math.max(frames.length - 1, 0));
    const baseFrame = frames[Math.min(Math.floor(framePos), frames.length - 1)];
    return {
      clock: frameClock(currentTime, timezone, timeFormat),
      relative: relativeFrameLabel(currentTime, nowSeconds),
      forecast: baseFrame?.forecast ?? false,
    };
  }, [frames, offsets, playSeconds, currentTime, timezone, nowSeconds, timeFormat]);

  const sliderStart = frames.length ? spanLabel(frames[0].time, nowSeconds) : '';
  const endMinutes = frames.length ? Math.round((frames[frames.length - 1].time - nowSeconds) / 60) : 0;
  const sliderEnd = frames.length ? (endMinutes > 0 ? `+${endMinutes} min` : 'Now') : '';
  const progress = totalSeconds > 0 ? (playSeconds / totalSeconds) * 100 : 100;
  const sliderMax = Math.max(totalMinutes, 0);

  const togglePlay = () => {
    if (!frames.length) return;
    if (playing) {
      setPlaying(false);
    } else {
      if (playSeconds >= totalSeconds) {
        playSecondsRef.current = 0;
        setPlayMinutes(0);
      }
      setPlaying(true);
    }
  };

  const windUnit = units === 'imperial' ? 'mph' : 'km/h';
  const windTicks = units === 'imperial' ? ['0', '10', '20', '30+'] : ['0', '15', '30', '45+'];

  const windyActive = layer === 'wind' && windMode === 'windy';

  // Zoom the map around its exact centre point (no drift at high zoom).
  const zoomBy = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getZoom();
    const next = Math.max(2, Math.min(map.getMaxZoom(), current + delta));
    if (next === current) return;
    map.setView(centerAnchorRef.current ?? map.getCenter(), next, { animate: false });
  };

  // Press the location chip: centre the displayed map on the place without changing the zoom.
  const centerOnPlace = () => {
    const map = mapRef.current;
    if (!map) return;
    const zoom = map.getZoom();
    centerAnchorRef.current = L.latLng(place.latitude, place.longitude);
    if (windyActive) {
      setWindyView({ lat: place.latitude, lon: place.longitude, zoom });
      setWindyReloadKey((key) => key + 1);
    }
    map.setView([place.latitude, place.longitude], zoom, { animate: !windyActive });
  };

  return (
    <div className="tab-view radar-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Maps</span>
          <h1>Radar</h1>
        </div>
        <button
          type="button"
          className="place-chip place-chip-btn"
          onClick={() => {
            centerOnPlace();
            onLocate();
          }}
          disabled={locating}
          aria-label={`Use my current location (now ${place.name})`}
          title="Tap to use my current location"
        >
          {locating ? <span className="spinner small" /> : <MapPin size={13} />}
          {place.name}
        </button>
      </div>

      <label className="stack-switch">
        <input
          type="checkbox"
          role="switch"
          checked={isStack}
          onChange={(e) => {
            if (e.target.checked) {
              if (layer !== 'stack') lastSingleLayerRef.current = layer;
              setLayer('stack');
            } else {
              setLayer(lastSingleLayerRef.current);
            }
          }}
        />
        <span className="stack-switch-track" aria-hidden="true" />
        <span>
          <strong>Stacked Radar</strong>
          <small>Rain, clouds, wind, fire and smoke on one map</small>
        </span>
      </label>

      {!isStack && <div className="layer-tabs" role="tablist" aria-label="Radar layer">
        <button
          type="button"
          role="tab"
          aria-selected={layer === 'precip'}
          className={`layer-tab ${layer === 'precip' ? 'is-active' : ''}`}
          onClick={() => {
            setPlaying(true);
            if (layer === 'precip') {
              switchRadarSource(otherRadarSource);
            } else {
              setLayer('precip');
            }
          }}
        >
          <span className="layer-tab-icon precip">
            <CloudRain size={17} />
          </span>
          <span>
            <strong>Weather radar</strong>
            <small>{RADAR_SOURCES[radarSource].label}</small>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={layer === 'wind'}
          className={`layer-tab ${layer === 'wind' ? 'is-active' : ''}`}
          onClick={() => {
            setPlaying(false);
            if (layer === 'wind') {
              setWindMode(windMode === 'live' ? 'windy' : 'live');
            } else {
              setLayer('wind');
            }
          }}
        >
          <span className="layer-tab-icon wind">
            <Wind size={17} />
          </span>
          <span>
            <strong>Wind radar</strong>
            <small>{windMode === 'live' ? 'Live flow' : 'Windy.com'}</small>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={layer === 'fire'}
          className={`layer-tab ${layer === 'fire' ? 'is-active' : ''}`}
          onClick={() => {
            setPlaying(false);
            if (layer === 'fire') {
              if (northAmerica) {
                setFireMode((mode) => (mode === 'firms' ? 'firesmoke' : 'firms'));
              } else {
                setFireRange((range) => (range === 'today' ? '24hrs' : 'today'));
              }
            } else {
              setLayer('fire');
            }
          }}
        >
          <span className="layer-tab-icon fire">
            <Flame size={17} />
          </span>
          <span>
            <strong>Fire Smoke</strong>
            <small>
              {northAmerica && fireMode === 'firesmoke'
                ? 'FireSmoke Canada'
                : `FIRMS · ${fireRange === 'today' ? 'Today' : '24 h'}`}
            </small>
          </span>
        </button>
      </div>}

      <div className={`radar-map-wrap ${layer === 'wind' && windMode === 'windy' ? 'is-windy' : ''}`}>
        <div ref={mapElRef} className="radar-map" aria-label={`Map centred on ${place.name}`} />
        <canvas
          ref={canvasRef}
          className={`wind-canvas ${windLiveActive ? 'is-visible' : ''}`}
          style={isStack ? { opacity: stack.wind.pct / 100 } : undefined}
          aria-hidden="true"
        />
        {layer === 'wind' && windMode === 'windy' && (
          <iframe
            key={`${windyView.lat.toFixed(3)}-${windyView.lon.toFixed(3)}-${windyView.zoom}-${model.id}-${units}-${windyReloadKey}`}
            className="windy-frame"
            src={windyEmbedUrl(windyView.lat, windyView.lon, windyView.zoom, model.id, units)}
            title={`Windy.com wind map for ${place.name}`}
            allowFullScreen
          />
        )}
        <div
          className={`map-place-tag ${layer === 'fire' ? 'is-fire' : 'is-tap'}`}
          {...(layer === 'fire'
            ? {}
            : {
                role: 'button',
                tabIndex: 0,
                title: 'Tap to use my current location',
                'aria-label': `Use my current location (now ${place.name})`,
                onClick: () => onLocate(),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') onLocate();
                },
              })}
        >
          {layer === 'fire' ? <Flame size={12} /> : <MapPin size={12} />}
          <span>
            {layer === 'fire'
              ? smokeActive
                ? 'Smoke forecast · FireSmoke Canada'
                : 'Fire map · NASA FIRMS'
              : place.name}
          </span>
        </div>
        {!windyActive && (
          <>
            <button
              type="button"
              className={`map-sat-toggle ${satellite ? 'is-active' : ''}`}
              aria-pressed={satellite}
              aria-label={satellite ? 'Show dark map' : 'Show satellite daylight view'}
              onClick={() => setSatellite(!satellite)}
            >
              <SatelliteIcon size={13} />
              <span>Satellite</span>
            </button>
            <div className="map-zoom" role="group" aria-label="Map zoom">
              <button
                type="button"
                onClick={() => zoomBy(1)}
                disabled={mapZoom >= mapMaxZoom}
                aria-label="Zoom in"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => zoomBy(-1)}
                disabled={mapZoom <= 2}
                aria-label="Zoom out"
              >
                −
              </button>
            </div>
          </>
        )}

        {layer === 'wind' && windMode === 'live' && windStatus === 'loading' && (
          <div className="map-status" role="status">
            <span className="spinner" /> Mapping the wind field…
          </div>
        )}
        {layer === 'wind' && windMode === 'live' && windStatus === 'error' && (
          <div className="map-status error" role="alert">
            <span>{windError || 'Wind data is unavailable.'}</span>
            <button type="button" onClick={() => setWindReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        )}
        {layer === 'precip' && radarStatus === 'error' && (
          <div className="map-status error" role="alert">
            <span>{radarError || 'Radar is unavailable.'}</span>
            <button type="button" onClick={() => setRadarReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        )}
        {layer === 'fire' && !smokeActive && fireStatus === 'loading' && (
          <div className="map-status" role="status">
            <span className="spinner" /> Loading NASA FIRMS fire detections…
          </div>
        )}
        {layer === 'fire' && !smokeActive && fireStatus === 'error' && (
          <div className="map-status error" role="alert">
            <span>{fireError || 'NASA FIRMS fire data is unavailable.'}</span>
            <button type="button" onClick={() => setFireReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        )}
        {smokeActive && smokeStatus === 'loading' && (
          <div className="map-status" role="status">
            <span className="spinner" /> Loading FireSmoke Canada smoke forecast…
          </div>
        )}
        {smokeActive && smokeStatus === 'error' && (
          <div className="map-status error" role="alert">
            <span>The FireSmoke Canada smoke forecast is unavailable right now.</span>
            <button type="button" onClick={() => setSmokeReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        )}
      </div>

      {isStack ? (
        <section className="panel radar-controls stack-controls">
          <span className="eyebrow small">Stacked Radar · layers and opacity</span>
          {STACK_ROWS.map((row) => {
            const item = stack[row.key];
            const unavailable = row.key === 'smoke' && !northAmerica;
            return (
              <div key={row.key} className={`stack-row ${item.on && !unavailable ? '' : 'is-off'}`}>
                <label className="stack-row-name">
                  <input
                    type="checkbox"
                    checked={item.on && !unavailable}
                    disabled={unavailable}
                    onChange={(e) =>
                      setStack((prev) => ({ ...prev, [row.key]: { ...prev[row.key], on: e.target.checked } }))
                    }
                  />
                  <span>
                    <strong>{row.name}</strong>
                    <small>{unavailable ? 'North America only' : row.source}</small>
                  </span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={item.pct}
                  aria-label={`${row.name} opacity`}
                  disabled={!item.on || unavailable}
                  onChange={(e) =>
                    setStack((prev) => ({ ...prev, [row.key]: { ...prev[row.key], pct: Number(e.target.value) } }))
                  }
                />
                <span className="stack-pct">{item.pct}%</span>
              </div>
            );
          })}
          <p className="radar-hint">
            All six layers share this one map, so zoom and position stay the same as the other radar views. Use the
            Satellite button on the map for a daylight base. Rain and precipitation loop through the latest frames.
          </p>
        </section>
      ) : layer === 'precip' ? (
        <section className="panel radar-controls">
          <div className="radar-now-row">
            <div className="radar-now-copy">
              <span className="eyebrow small">Precipitation · {RADAR_SOURCES[radarSource].label}</span>
              {frameInfo ? (
                <div className="radar-frame-time">
                  <strong>{frameInfo.relative}</strong>
                  <span>
                    {frameInfo.forecast ? 'Forecast' : 'Radar'} · {frameInfo.clock} local
                  </span>
                </div>
              ) : (
                <div className="radar-frame-time">
                  <strong>{radarStatus === 'error' ? 'Unavailable' : 'Loading radar…'}</strong>
                  <span>{radarStatus === 'error' ? 'Try again above' : 'Fetching the latest frames'}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              className="play-btn"
              onClick={togglePlay}
              disabled={!frames.length}
              aria-label={playing ? 'Pause radar animation' : 'Play radar animation'}
            >
              {radar ? playing ? <Pause size={20} /> : <Play size={20} /> : <span className="spinner" />}
            </button>
          </div>

          <div className="mini-seg wind-mode-seg radar-source-seg" role="group" aria-label="Weather radar source">
            <button
              type="button"
              className={radarSource === 'rainviewer' ? 'is-active' : ''}
              aria-pressed={radarSource === 'rainviewer'}
              onClick={() => switchRadarSource('rainviewer')}
            >
              RainViewer
            </button>
            <button
              type="button"
              className={radarSource === 'librewxr' ? 'is-active' : ''}
              aria-pressed={radarSource === 'librewxr'}
              onClick={() => switchRadarSource('librewxr')}
            >
              LibreWXR
            </button>
          </div>

          <div className="radar-ir-row">
            <button
              type="button"
              className={`radar-ir-toggle ${infrared ? 'is-active' : ''}`}
              aria-pressed={infrared}
              onClick={() => setInfrared(!infrared)}
            >
              <Cloud size={14} />
              <span>Infrared clouds</span>
              <span className="radar-ir-state">{infrared ? 'On' : 'Off'}</span>
            </button>
            {infrared && cloudStatus === 'loading' && (
              <span className="radar-ir-note" role="status">
                <span className="spinner small" /> Loading current clouds…
              </span>
            )}
            {infrared && cloudStatus === 'error' && (
              <span className="radar-ir-note error" role="alert">
                <span>{cloudError || 'Infrared clouds are unavailable right now.'}</span>
                <button type="button" onClick={() => setCloudReloadKey((key) => key + 1)}>
                  Retry
                </button>
              </span>
            )}
            {infrared && cloudStatus === 'ready' && cloudFrame && (
              <span className="radar-ir-note">
                Latest cloud image ·{' '}
                {formatClockTime(new Date(cloudFrame.time * 1000).toISOString().slice(11, 16), timeFormat)} UTC
              </span>
            )}
          </div>

          <input
            type="range"
            className="radar-slider"
            min={0}
            max={sliderMax}
            step={1}
            value={clampedMinutes}
            disabled={!frames.length || sliderMax === 0}
            onChange={(event) => {
              const minutes = Number(event.target.value);
              setPlaying(false);
              playSecondsRef.current = minutes * 60;
              setPlayMinutes(minutes);
              applyOpacityRef.current(minutes * 60);
            }}
            aria-label="Radar time in minutes"
            aria-valuetext={`${clampedMinutes} minutes`}
            style={{ '--fill': `${progress}%` } as React.CSSProperties}
          />
          <div className="slider-labels">
            <span>{sliderStart || (radarStatus === 'error' ? 'Offline' : '—')}</span>
            <span>{frames.length ? `${clampedMinutes} / ${sliderMax} min` : ''}</span>
            <span>{sliderEnd}</span>
          </div>

          <div className="legend-row">
            <span>Light</span>
            <i className="legend-bar precip" />
            <span>Heavy</span>
          </div>
          <label className="opacity-row">
            <span>Opacity</span>
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={opacityPct}
              aria-label="Radar and cloud opacity"
              onChange={(event) => {
                const pct = Number(event.target.value);
                setOpacityPct(pct);
                opacityScaleRef.current = pct / 100;
                applyOpacityRef.current(playSecondsRef.current);
                cloudLayerRef.current?.setOpacity(INFRARED_OPACITY * opacityScaleRef.current);
              }}
            />
            <span>{opacityPct}%</span>
          </label>
          <p className="radar-hint">
            Radar tiles from {RADAR_SOURCES[radarSource].label}. The radar moves minute by minute and fades between the
            10-minute frames. Press Weather radar again for the {RADAR_SOURCES[otherRadarSource].label} radar. The last
            radar you looked at is used next time. Infrared clouds show the current cloud cover over both weather radar
            maps and update hourly. Use the Satellite button on the map for a daylight satellite view; zoom in for closer
            detail.
          </p>
        </section>
      ) : layer === 'wind' ? (
        <section className="panel radar-controls">
          <div className="radar-now-row">
            <div className="radar-now-copy">
              <span className="eyebrow small">Wind at 10 m</span>
              {windMode === 'live' ? (
                <div className="radar-frame-time">
                  <strong>Animated wind flow</strong>
                  <span>{model.name} · {windTime ? `${formatClockTime(windTime.slice(11, 16), timeFormat)} UTC` : 'live field'}</span>
                </div>
              ) : (
                <div className="radar-frame-time">
                  <strong>Windy.com wind map</strong>
                  <span>{model.name} · Windy.com forecast</span>
                </div>
              )}
            </div>
            {windMode === 'live' ? (
              <span className="live-pill">
                <i className="live-dot" /> Live
              </span>
            ) : (
              <span className="live-pill">Windy.com</span>
            )}
          </div>

          <div className="mini-seg wind-mode-seg" role="group" aria-label="Wind radar view">
            <button
              type="button"
              className={windMode === 'live' ? 'is-active' : ''}
              aria-pressed={windMode === 'live'}
              onClick={() => setWindMode('live')}
            >
              Live flow
            </button>
            <button
              type="button"
              className={windMode === 'windy' ? 'is-active' : ''}
              aria-pressed={windMode === 'windy'}
              onClick={() => setWindMode('windy')}
            >
              Windy.com
            </button>
          </div>

          {windMode === 'live' ? (
            <>
              <div className="wind-legend">
                <i className="legend-bar wind" />
                <div className="wind-ticks">
                  {windTicks.map((tick) => (
                    <span key={tick}>
                      {tick}
                      {tick.includes('+') ? ` ${windUnit}` : ''}
                    </span>
                  ))}
                </div>
              </div>
              <p className="radar-hint">
                Lines drift with the wind at 10 m above ground; brighter, warmer lines mean stronger wind. Drag or zoom
                the map to reload the field. Use the Satellite button for a daylight satellite view and zoom in for
                closer detail. Press Wind radar again for the Windy.com map.
                {windFallback && ` ${model.name} was unavailable here, so Open-Meteo is shown.`}
              </p>
            </>
          ) : (
            <p className="radar-hint">
              Wind map from Windy.com with the wind layer. Press Wind radar again to go back to the live flow, where
              the Satellite button works. The forecast model matches your selection where Windy supports it.
            </p>
          )}
        </section>
      ) : smokeActive ? (
        <section className="panel radar-controls">
          <div className="radar-now-row">
            <div className="radar-now-copy">
              <span className="eyebrow small">Smoke forecast · FireSmoke Canada</span>
              <div className="radar-frame-time">
                <strong>
                  {smokeStatus === 'error'
                    ? 'Smoke forecast unavailable'
                    : smokeStatus === 'ready' && smokeHour != null
                      ? `Hourly forecast · ${frameClock(smokeHour / 1000, timezone, timeFormat)} local`
                      : 'Loading smoke forecast…'}
                </strong>
                <span>
                  {smokeStatus === 'error'
                    ? 'Try again above'
                    : smokeStatus === 'ready' && smokeHour != null
                      ? `${new Date(smokeHour).toISOString().slice(11, 16)} UTC · PM2.5 near the ground`
                      : 'Fetching the current FireSmoke Canada run'}
                </span>
              </div>
            </div>
            <span className="live-pill fire">
              <Flame size={12} /> Smoke
            </span>
          </div>

          <div className="smoke-key">
            <div className="smoke-scale" aria-hidden="true">
              {SMOKE_COLOURS.map((colour) => (
                <i key={colour} style={{ background: colour }} />
              ))}
            </div>
            <div className="smoke-ticks" aria-hidden="true">
              {SMOKE_TICKS.map((tick) => (
                <span key={tick}>{tick}</span>
              ))}
            </div>
            <span>PM2.5 smoke forecast near the ground (µg/m³)</span>
          </div>

          <p className="radar-hint">
            Hourly smoke forecast from FireSmoke.ca (BlueSky Canada, University of British Columbia). Colours show
            forecast fine smoke near the ground; the forecast covers Canada and the northern United States. Press Fire
            Smoke again to return to NASA FIRMS fire detections. Switch to Today or Last 24 h there.
          </p>
        </section>
      ) : (
        <section className="panel radar-controls">
          <div className="radar-now-row">
            <div className="radar-now-copy">
              <span className="eyebrow small">Active fires · NASA FIRMS</span>
              <div className="radar-frame-time">
                <strong>{fireRange === 'today' ? 'Fires detected today' : 'Fires in the last 24 hours'}</strong>
                <span>
                  {fireRange === 'today'
                    ? 'Satellite hotspots since 00:00 UTC today'
                    : 'Rolling 24 hours, updated as satellites pass'}
                </span>
              </div>
            </div>
            <span className="live-pill fire">
              <Flame size={12} /> {fireRange === 'today' ? 'Today' : '24 h'}
            </span>
          </div>

          <div className="mini-seg wind-mode-seg" role="group" aria-label="Fire time range">
            <button
              type="button"
              className={fireRange === 'today' ? 'is-active' : ''}
              aria-pressed={fireRange === 'today'}
              onClick={() => setFireRange('today')}
            >
              Today
            </button>
            <button
              type="button"
              className={fireRange === '24hrs' ? 'is-active' : ''}
              aria-pressed={fireRange === '24hrs'}
              onClick={() => setFireRange('24hrs')}
            >
              Last 24 h
            </button>
          </div>

          <div className="fire-key">
            <i className="fire-swatch" />
            <span>
              Red and orange marks are active fires and hot smoke found by satellite. They can also come from
              agriculture, flares or other hot sources, and clouds can hide fires.
            </span>
          </div>
          <p className="radar-hint">
            Fire and hot-smoke detections come from NASA FIRMS (MODIS and VIIRS satellites) and cover the whole world.
            All maps share one view, so switching layers keeps the same place and zoom. Press the location chip to centre
            the map on {place.name} again. Use the Satellite button on the map for a daylight satellite view and zoom in
            for closer detail.{' '}
            {northAmerica
              ? 'Press Fire Smoke again for the FireSmoke Canada smoke forecast.'
              : 'Press Fire Smoke again to switch between today and the last 24 hours.'}
          </p>
        </section>
      )}

      <AviationPanel latitude={place.latitude} longitude={place.longitude} units={units} />

      <p className="data-credit">
        Radar tiles by RainViewer &amp; LibreWXR · Infrared clouds by LibreWXR · Wind by Open-Meteo &amp; Windy.com ·
        Fires by NASA FIRMS · Smoke by FireSmoke.ca · Base map © Esri, HERE, Garmin, OSM · Satellite © Esri, Maxar,
        Earthstar Geographics
      </p>
    </div>
  );
}
