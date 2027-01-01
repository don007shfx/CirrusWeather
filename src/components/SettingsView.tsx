import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, X } from 'lucide-react';
import { compareVersions, fetchAppReleases, installAppRelease, isAndroidApp, pickerChoices, type AppRelease } from '../lib/appUpdate';
import { usePopup } from '../lib/usePopup';
import { applyMotionOpacity, loadMotionOpacity, saveMotionOpacity, type ThemePreference, type UnitPreference } from '../lib/storage';

interface SettingsViewProps {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  units: UnitPreference;
  onUnitsChange: (units: UnitPreference) => void;
  onClose: () => void;
}

export const APP_VERSION = '2.3.16';
export const APP_RELEASE_DATE = 'December 30, 2026';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'auto', label: 'Auto' },
  { value: 'dark', label: 'Dark' },
];

const UNIT_OPTIONS: Array<{ value: UnitPreference; label: string }> = [
  { value: 'metric', label: 'Metric' },
  { value: 'auto', label: 'Auto' },
  { value: 'imperial', label: 'Imperial' },
];

interface CreditSource {
  name: string;
  href: string;
  note: string;
}

const CREDITS: Array<{ section: string; sources: CreditSource[] }> = [
  {
    section: 'Now',
    sources: [
      {
        name: 'Open-Meteo Forecast API',
        href: 'https://open-meteo.com/',
        note: 'current weather, hourly details, temperatures, wind, rain, UV, pressure, visibility, cloud cover, snow, sunrise and sunset, and moonrise and moonset.',
      },
      {
        name: 'Open-Meteo Air Quality API',
        href: 'https://open-meteo.com/en/docs/air-quality-api',
        note: 'air quality (CAMS) and pollen.',
      },
      {
        name: 'NOAA Space Weather Prediction Center',
        href: 'https://www.swpc.noaa.gov/',
        note: 'aurora forecast and planetary K-index.',
      },
      {
        name: 'Open-Meteo Historical Weather API (ERA5)',
        href: 'https://open-meteo.com/en/docs/historical-weather-api',
        note: 'last year high and low, and record high and low.',
      },
      {
        name: 'Open-Meteo Previous Runs API',
        href: 'https://open-meteo.com/en/docs/previous-runs-api',
        note: 'forecast model accuracy.',
      },
      {
        name: 'National Weather Service API',
        href: 'https://www.weather.gov/documentation/services-web-api',
        note: 'United States weather alerts, station observations and cloud ceiling.',
      },
      {
        name: 'NASA GIBS / Black Marble',
        href: 'https://earthdata.nasa.gov/gibs',
        note: 'night-time lights used to estimate sky darkness for the Milky Way core planner.',
      },
      {
        name: 'ESO / S. Brunier, Milky Way panorama (CC BY 4.0)',
        href: 'https://commons.wikimedia.org/wiki/File:ESO_-_Milky_Way.jpg',
        note: 'the real photograph of the Milky Way used in the Galactic core views.',
      },
      {
        name: 'Aurora photos, U.S. National Park Service (Glacier) and U.S. Air Force (Eielson), public domain',
        href: 'https://commons.wikimedia.org/wiki/Category:Aurora_borealis',
        note: 'example aurora pictures on the Aurora forecast page and tile.',
      },
      {
        name: '© OpenStreetMap contributors',
        href: 'https://www.openstreetmap.org/copyright',
        note: 'names of nearby protected areas, through the Overpass API.',
      },
      {
        name: 'Environment and Climate Change Canada, MSC GeoMet',
        href: 'https://api.weather.gc.ca/',
        note: 'Canadian weather alerts and SWOB station observations.',
      },
      {
        name: 'metars.eu',
        href: 'https://metars.eu/learn/api',
        note: 'METAR reports for cloud ceiling and weather sensors outside the United States.',
      },
      {
        name: 'OurAirports',
        href: 'https://ourairports.com/data/',
        note: 'airport list for the nearest cloud ceiling report.',
      },
      {
        name: 'OpenStreetMap Overpass API',
        href: 'https://overpass-api.de/',
        note: 'nearby aerodromes for the weather sensor picker.',
      },
      {
        name: 'Open-Meteo Geocoding API',
        href: 'https://open-meteo.com/en/docs/geocoding-api',
        note: 'place search.',
      },
      {
        name: 'BigDataCloud',
        href: 'https://www.bigdatacloud.com/',
        note: 'reverse geocoding for the device location.',
      },
      {
        name: 'ipwho.is',
        href: 'https://ipwho.is/',
        note: 'approximate location when device location is unavailable.',
      },
    ],
  },
  {
    section: 'Forecast',
    sources: [
      {
        name: 'Open-Meteo Forecast API',
        href: 'https://open-meteo.com/',
        note: 'hourly and 16-day forecasts and the forecast models (ECMWF, GFS, ICON, GEM, JMA, UKMO, Météo-France and more), with past days for Look back.',
      },
      {
        name: 'Open-Meteo Seasonal Forecast API',
        href: 'https://open-meteo.com/en/docs/seasonal-forecast-api',
        note: 'Long-Range Outlook (ECMWF SEAS5 and EC46 with 50 ensemble members).',
      },
      {
        name: 'Open-Meteo Historical Weather API (ERA5)',
        href: 'https://open-meteo.com/en/docs/historical-weather-api',
        note: 'Long-Range Outlook normals (last 10 years) and last year comparison.',
      },
      {
        name: 'Open-Meteo Previous Runs API',
        href: 'https://open-meteo.com/en/docs/previous-runs-api',
        note: 'forecast accuracy beside the selected model.',
      },
    ],
  },
  {
    section: 'Radar',
    sources: [
      {
        name: 'RainViewer',
        href: 'https://www.rainviewer.com/api.html',
        note: 'precipitation radar tiles (RainViewer source) and infrared cloud frames when available.',
      },
      {
        name: 'LibreWXR',
        href: 'https://librewxr.net/',
        note: 'precipitation radar tiles (LibreWXR source) and the infrared satellite cloud layer.',
      },
      {
        name: 'Open-Meteo Forecast API',
        href: 'https://open-meteo.com/',
        note: 'live wind grid for the animated wind flow.',
      },
      {
        name: 'Windy.com',
        href: 'https://www.windy.com/',
        note: 'embedded wind map (Windy.com view).',
      },
      {
        name: 'NASA FIRMS',
        href: 'https://firms.modaps.eosdis.nasa.gov/map/',
        note: 'active fire and hot-smoke detections.',
      },
      {
        name: 'FireSmoke Canada (BlueSky Canada, University of British Columbia)',
        href: 'https://firesmoke.ca/forecasts/current/',
        note: 'hourly smoke forecast.',
      },
      {
        name: 'Esri ArcGIS',
        href: 'https://www.arcgis.com/',
        note: 'dark base map, satellite imagery and place labels.',
      },
      {
        name: 'OpenStreetMap contributors',
        href: 'https://www.openstreetmap.org/copyright',
        note: 'map data used in the base map.',
      },
      {
        name: 'Leaflet',
        href: 'https://leafletjs.com/',
        note: 'map library.',
      },
    ],
  },
  {
    section: 'App',
    sources: [
      {
        name: 'Lucide',
        href: 'https://lucide.dev/',
        note: 'interface icons.',
      },
      {
        name: 'Fontsource',
        href: 'https://fontsource.org/',
        note: 'DM Sans and Instrument Serif fonts.',
      },
      {
        name: 'React',
        href: 'https://react.dev/',
        note: 'app framework.',
      },
      {
        name: 'Vite',
        href: 'https://vite.dev/',
        note: 'web build tool.',
      },
      {
        name: 'Capacitor',
        href: 'https://capacitorjs.com/',
        note: 'Android app shell.',
      },
    ],
  },
];

export function SettingsView({ theme, onThemeChange, units, onUnitsChange, onClose }: SettingsViewProps) {
  usePopup(true, onClose, 'input, select, textarea, a');
  const [visitors, setVisitors] = useState<number | null>(null);
  const [motionOpacity, setMotionOpacity] = useState(() => loadMotionOpacity());
  const [updateNote, setUpdateNote] = useState('');
  const [updating, setUpdating] = useState(false);
  const [releases, setReleases] = useState<AppRelease[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickSel, setPickSel] = useState<string>('');
  const [checkFailed, setCheckFailed] = useState(false);
  const androidApp = isAndroidApp();
  const refreshReleases = () =>
    fetchAppReleases()
      .then((list) => {
        setReleases(list);
        setCheckFailed(false);
        return list;
      })
      .catch((err: unknown) => {
        setCheckFailed(true);
        setUpdateNote(err instanceof Error ? err.message : 'Could not check for an update.');
        return null;
      });
  useEffect(() => {
    if (!androidApp) return;
    refreshReleases();
    const onShow = () => {
      if (document.visibilityState === 'visible') refreshReleases();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [androidApp]);
  const latest = releases && releases[0] ? releases[0].version : null;
  const upToDate = latest !== null && compareVersions(latest, APP_VERSION) <= 0;
  const updateLabel = latest === null ? (checkFailed ? 'Update' : 'Checking…') : upToDate ? 'Updated' : `Update to: ${latest}`;
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    let alive = true;
    fetch('https://cirrusweather.360now.uk/visitors.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d && typeof d.count === 'number') setVisitors(d.count);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="settings-page" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="settings-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Back to weather">
          <ArrowLeft size={19} />
        </button>
        <div>
          <span className="eyebrow">Cirrus</span>
          <h1>Settings</h1>
        </div>
        <button type="button" className="icon-btn settings-close" onClick={onClose} aria-label="Close settings">
          <X size={19} />
        </button>
      </div>

      <div className="settings-body">
        <section className="panel settings-group">
          <h2>Appearance</h2>
          <p className="settings-desc">Light, Auto (follows your device) or Dark.</p>
          <div className="settings-seg" role="group" aria-label="Appearance">
            {THEME_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                className={theme === option.value ? 'is-active' : ''}
                aria-pressed={theme === option.value}
                onClick={() => onThemeChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <section className="panel settings-group">
          <h2>Motion graphics</h2>
          <p className="settings-desc">How bright the animated weather picture is on Now, in both the simple and detailed views.</p>
          <div className="settings-slider">
            <input
              type="range"
              min={10}
              max={100}
              step={1}
              value={Math.round(motionOpacity * 100)}
              aria-label="Motion graphics opacity"
              onChange={(event) => {
                const next = Number(event.target.value) / 100;
                setMotionOpacity(next);
                applyMotionOpacity(next);
                saveMotionOpacity(next);
              }}
            />
            <span>{Math.round(motionOpacity * 100)}%</span>
          </div>
        </section>

        <section className="panel settings-group">
          <h2>Units</h2>
          <p className="settings-desc">Auto uses °F in the United States and °C elsewhere.</p>
          <div className="settings-seg" role="group" aria-label="Units">
            {UNIT_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                className={units === option.value ? 'is-active' : ''}
                aria-pressed={units === option.value}
                onClick={() => onUnitsChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <section className="panel settings-group">
          <div className="about-head">
            <h2>About</h2>
            {visitors !== null && <span className="about-visitors">Visitors: {visitors.toLocaleString()}</span>}
            {androidApp && (
              <button
                type="button"
                className={`about-update${upToDate ? ' is-updated' : ''}`}
                disabled={updating || (latest === null && !checkFailed)}
                onClick={() => {
                  if (releases) {
                    setPickSel(releases[0]?.version ?? '');
                    setPickerOpen(true);
                  } else setUpdateNote('Checking…');
                  refreshReleases().then((list) => {
                    if (list) {
                      setUpdateNote('');
                      setPickSel(list[0]?.version ?? '');
                      setPickerOpen(true);
                    }
                  });
                }}
              >
                {updateLabel}
              </button>
            )}
          </div>
          {androidApp && updateNote && <p className="about-update-note">{updateNote}</p>}
          {androidApp && pickerOpen && releases && (
            <div className="ver-picker" role="dialog" aria-modal="true" aria-label="Choose a version" onClick={() => setPickerOpen(false)}>
              <div className="ver-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="ver-head">
                  <h3>Choose a version</h3>
                  <button type="button" className="icon-btn" aria-label="Close" onClick={() => setPickerOpen(false)}>
                    <X size={18} />
                  </button>
                </div>
                <p className="ver-warn">Installed: {APP_VERSION}. Android blocks going back to an older version over a newer one, so for an older version it may ask you to uninstall Cirrus first, which clears saved places and settings.</p>
                <ul className="ver-list">
                  {pickerChoices(releases, APP_VERSION).map((r, i) => {
                    const cmp = compareVersions(r.version, APP_VERSION);
                    const tag = cmp > 0 ? (i === 0 ? 'Latest' : 'Newer') : cmp === 0 ? 'Installed · reinstall' : 'Older';
                    return (
                      <li key={r.version}>
                        <button
                          type="button"
                          className={(cmp === 0 ? 'is-current ' : '') + (pickSel === r.version ? 'is-selected' : '')}
                          aria-pressed={pickSel === r.version}
                          disabled={updating}
                          onClick={() => setPickSel(r.version)}
                        >
                          <b>{r.version}</b>
                          <span>{tag}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {(() => {
                  const chosen = releases.find((r) => r.version === pickSel) ?? releases[0];
                  return (
                    <button
                      type="button"
                      className="ver-install"
                      disabled={updating || !chosen}
                      onClick={() => {
                        if (!chosen) return;
                        setUpdating(true);
                        setUpdateNote('Downloading ' + chosen.version + '…');
                        setPickerOpen(false);
                        installAppRelease(chosen)
                          .then((note) => setUpdateNote(note))
                          .catch((err: unknown) => setUpdateNote(err instanceof Error ? err.message : 'Could not download that version.'))
                          .finally(() => setUpdating(false));
                      }}
                    >
                      {chosen ? 'Install ' + chosen.version : 'Install'}
                    </button>
                  );
                })()}
              </div>
            </div>
          )}
          <h3 className="about-title">Cirrus Weather</h3>
          <dl className="about-list">
            <div className="about-row">
              <dt>Author:</dt>
              <dd>Don Abraham, vibe coded</dd>
            </div>
            <div className="about-row">
              <dt>Version:</dt>
              <dd>{APP_VERSION}</dd>
            </div>
            <div className="about-row">
              <dt>Live Mobile Website:</dt>
              <dd>
                <a href="https://cirrusweather.360now.uk" target="_blank" rel="noreferrer">
                  https://cirrusweather.360now.uk
                </a>
              </dd>
            </div>
            <div className="about-row">
              <dt>GitHub Repository:</dt>
              <dd>
                <a href="https://github.com/don007shfx/CirrusWeather" target="_blank" rel="noreferrer">
                  https://github.com/don007shfx/CirrusWeather
                </a>
              </dd>
            </div>
            <div className="about-row">
              <dt>Project Site:</dt>
              <dd>
                <a href="https://don007shfx.github.io/CirrusWeather/" target="_blank" rel="noreferrer">
                  https://don007shfx.github.io/CirrusWeather/
                </a>
              </dd>
            </div>
            <div className="about-row">
              <dt>Release Date:</dt>
              <dd>{APP_RELEASE_DATE}</dd>
            </div>
            <div className="about-row">
              <dt>Licence:</dt>
              <dd>MIT</dd>
            </div>
            <div className="about-blank" aria-hidden="true" />
            <div className="about-row">
              <dt>Android APK Download:</dt>
              <dd>
                <a
                  href="https://github.com/don007shfx/CirrusWeather/releases"
                  target="_blank"
                  rel="noreferrer"
                >
                  https://github.com/don007shfx/CirrusWeather/releases
                </a>
              </dd>
            </div>
            <div className="about-blank" aria-hidden="true" />
          </dl>
          <p className="about-coffee">If you like this app, feel free to buy me a coffee!</p>
          <div className="about-row">
            <dt>Donations:</dt>
            <dd>
              <a href="https://PayPal.me/DonAbraham334" target="_blank" rel="noreferrer">
                https://PayPal.me/DonAbraham334
              </a>
            </dd>
          </div>
          <div className="credits-gap" aria-hidden="true" />
          <h3 className="credits-title">Credits:</h3>
          {CREDITS.map((group) => (
            <div key={group.section} className="credits-group">
              <h4 className="credits-section">{group.section}</h4>
              <ul className="credits-list">
                {group.sources.map((source) => (
                  <li key={source.name}>
                    <a href={source.href} target="_blank" rel="noreferrer">
                      {source.name}
                    </a>{' '}
                    — {source.note}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
