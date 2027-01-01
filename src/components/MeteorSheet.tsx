import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, LocateFixed, MapPin, Search, X } from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import { clock, directionWord, equatorialAltAz, visibilityOfPlace } from '../lib/milkyWay';
import { dayMonthLabel, MONTH_NAMES, placeCtx, tonightDate } from '../lib/milkyWaySummary';
import { cachedGlow, findDarkPlaces, glowBand, loadGlow, type DarkPlace } from '../lib/lightPollution';
import { moonAltAz } from '../lib/sky';
import { ASTEROID_LINKS, ASTEROID_TIPS, asteroidDistance, asteroidSize, loadAsteroids, type Asteroid } from '../lib/asteroids';
import { METEOR_LINKS, METEOR_TIPS, daysUntil, meteorView, showersOfYear } from '../lib/meteors';
import { MeteorSky } from './MeteorSky';
import { usePopup } from '../lib/usePopup';
import { formatClockTime, type TimeFormat } from '../lib/weather';

interface Props {
  open: boolean;
  data: ForecastData;
  timeFormat: TimeFormat;
  units: Units;
  onClose: () => void;
  onSearch?: () => void;
  onLocate?: () => void;
  locating?: boolean;
}

type Mode = 'sky' | 'asteroids' | 'places' | 'photo';
const RATING_CLASS = ['excellent', 'good', 'fair', 'poor'];

export function MeteorSheet({ open, data, timeFormat, units, onClose, onSearch, onLocate, locating }: Props) {
  usePopup(open, onClose, '.mw-stage, .mw-slider');
  const ctx = useMemo(() => placeCtx(data), [data]);
  const today = useMemo(() => (open ? tonightDate(data) : ''), [open, data]);
  const thisYear = Number(data.localDate.slice(0, 4));
  const [mode, setMode] = useState<Mode>('sky');
  const [year, setYear] = useState(thisYear);
  const [idx, setIdx] = useState(0);
  const [t, setT] = useState<number | null>(null);
  const [glow, setGlow] = useState<number | null>(null);
  const [places, setPlaces] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error' | 'timeout'; list: DarkPlace[] }>({ status: 'idle', list: [] });
  const [placeRetry, setPlaceRetry] = useState(0);
  const [rocks, setRocks] = useState<{ status: 'loading' | 'ok' | 'error'; list: Asteroid[] }>({ status: 'loading', list: [] });
  const [rockRetry, setRockRetry] = useState(0);
  const placeKey = `${ctx.lat.toFixed(3)},${ctx.lon.toFixed(3)}`;

  const list = useMemo(() => showersOfYear(year), [year]);
  const entry = list[Math.min(idx, list.length - 1)];
  const shower = entry.shower;
  const twilight = useMemo(() => (open ? visibilityOfPlace(ctx, data.localDate) === 'twilight' : false), [open, ctx, data.localDate]);

  // Open on the next shower.
  useEffect(() => {
    if (!open) return;
    const cur = showersOfYear(thisYear);
    const i = cur.findIndex((x) => x.date >= today);
    if (i >= 0) { setYear(thisYear); setIdx(i); } else { setYear(thisYear + 1); setIdx(0); }
    setMode('sky');
  }, [open, today, thisYear]);

  const moonAt = useMemo(() => (e: number) => moonAltAz(e, ctx.lat, ctx.lon).altitude, [ctx]);
  const view = useMemo(() => (open ? meteorView(shower, entry.date, ctx, twilight, moonAt) : null), [open, shower, entry.date, ctx, twilight, moonAt]);

  useEffect(() => {
    if (view) setT(view.best);
  }, [view?.best, entry.date, shower.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const c = cachedGlow(ctx.lat, ctx.lon);
    if (c !== null) { setGlow(c); return undefined; }
    setGlow(null);
    loadGlow(ctx.lat, ctx.lon).then((s) => live && setGlow(s)).catch(() => undefined);
    return () => { live = false; };
  }, [open, placeKey, ctx.lat, ctx.lon]);
  const band = glow !== null ? glowBand(glow) : null;

  useEffect(() => {
    if (!open || mode !== 'places' || glow === null || !view) return undefined;
    let live = true;
    setPlaces({ status: 'loading', list: [] });
    findDarkPlaces(ctx.lat, ctx.lon, glow, view.radiantAz)
      .then((l) => live && setPlaces({ status: 'ok', list: l }))
      .catch((e: Error) => live && setPlaces({ status: e.message === 'timeout' ? 'timeout' : 'error', list: [] }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, placeKey, glow, placeRetry, shower.id]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setRocks({ status: 'loading', list: [] });
    loadAsteroids().then((l) => live && setRocks({ status: 'ok', list: l })).catch(() => live && setRocks({ status: 'error', list: [] }));
    return () => { live = false; };
  }, [open, rockRetry]);

  if (!open || !view) return null;

  const now = t ?? view.best;
  const fmt = (e: number | null) => (e === null ? '–' : formatClockTime(clock(e, ctx), timeFormat));
  const dist = (km: number) => (units === 'imperial' ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`);
  const nowPos = moonAltAz(now, ctx.lat, ctx.lon);
  const radiantNow = equatorialAltAz(shower.ra, shower.dec, now, ctx.lat, ctx.lon);
  const moonNow = { altitude: nowPos.altitude, azimuth: nowPos.azimuth, lit: view.night.moonLit };
  const days = daysUntil(today, entry.date);
  const whenText = days === 0 ? 'tonight' : days === 1 ? 'tomorrow night' : days > 1 ? `in ${days} days` : days === -1 ? 'last night' : `${-days} days ago`;
  const shortDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTH_NAMES[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
  const rate = Math.round(view.rate * (radiantNow.altitude > 0 ? 1 : 0));

  return createPortal(
    <div className="overlay model-overlay history-overlay moon-overlay mw-overlay" role="dialog" aria-modal="true" aria-label="Asteroids and meteors">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet history-sheet moon-sheet mw-sheet">
        <div className="sheet-grabber" />
        <div className="history-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={20} /></button>
          <div className="history-title">
            <span className="eyebrow">Asteroids &amp; Meteors</span>
            <h2>{shower.name}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close asteroids and meteors"><X size={20} /></button>
        </div>

        <div className="hist-range moon-mode" role="tablist" aria-label="Asteroids and meteors view">
          {(['sky', 'asteroids', 'places', 'photo'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'is-active' : ''} onClick={() => setMode(m)}>
              {m === 'sky' ? 'Sky' : m === 'asteroids' ? 'Asteroids' : m === 'places' ? 'Places' : 'Photo'}
            </button>
          ))}
        </div>

        <div className="mw-scroll">
          {mode === 'sky' && (
            <>
              <div className="mt-years" role="group" aria-label="Year">
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
                  <button key={y} type="button" className={y === year ? 'is-active' : ''} aria-pressed={y === year} onClick={() => setYear(y)}>
                    {y === thisYear ? `This year ${y}` : y < thisYear ? `Last year ${y}` : `Next year ${y}`}
                  </button>
                ))}
              </div>
              <p className="mw-note">
                <strong>{shower.name}</strong> peak {dayMonthLabel(entry.date)} {year} ({whenText}). {shower.note}
              </p>
              <MeteorSky
                epoch={now}
                lat={ctx.lat}
                lon={ctx.lon}
                radiantAlt={radiantNow.altitude}
                radiantAz={radiantNow.azimuth}
                rate={rate}
                speed={shower.speed}
                bright={shower.bright}
                glow={band}
                moon={moonNow}
                showName={shower.name}
                label={`Simulated sky facing ${directionWord(radiantNow.azimuth)} with ${shower.name} meteors streaking away from the radiant`}
              />
              <div className="mw-slider">
                <input
                  type="range"
                  min={0}
                  max={list.length - 1}
                  step={1}
                  value={idx}
                  onChange={(e) => setIdx(Number(e.target.value))}
                  aria-label="Shower through the year"
                  aria-valuetext={`${shower.name}, ${dayMonthLabel(entry.date)}`}
                />
                <div className="mw-slider-row">
                  <span>{shortDate(list[0].date)}</span>
                  <strong>{shower.name} · {shortDate(entry.date)} {year}</strong>
                  <span>{shortDate(list[list.length - 1].date)}</span>
                </div>
              </div>
              <div className="mw-slider">
                <input
                  type="range"
                  min={Math.round(view.from)}
                  max={Math.round(view.to)}
                  step={300}
                  value={Math.round(now)}
                  onChange={(e) => setT(Number(e.target.value))}
                  aria-label="Time of night"
                />
                <div className="mw-slider-row">
                  <span>{fmt(view.from)}</span>
                  <button type="button" onClick={() => setT(view.best)}>Best time {fmt(view.best)}</button>
                  <span>{fmt(view.to)}</span>
                </div>
                <p className="mw-time"><strong>{fmt(now)}</strong> · radiant {radiantNow.altitude > 0 ? `${Math.round(radiantNow.altitude)}° up` : 'below the horizon'}</p>
              </div>
              <div className="mw-verdict">
                <span className={`mw-chip mw-chip-${RATING_CLASS[view.quality]}`}>{view.rating}</span>
                <span className="mw-verdict-main">{view.reason}</span>
              </div>
              <div className="hist-stats moon-stats mw-stats4">
                <div className="hist-stat"><span>Rate here</span><strong>{view.rate} / hour</strong></div>
                <div className="hist-stat"><span>Best rate</span><strong>{shower.zhr} / hour</strong></div>
                <div className="hist-stat"><span>Radiant</span><strong>{directionWord(radiantNow.azimuth)} · {Math.round(radiantNow.azimuth)}°</strong></div>
                <div className="hist-stat mw-loc">
                  <span>Location</span>
                  <button type="button" className="mw-loc-name" onClick={onSearch} aria-label={`Location ${data.place.name}. Search for another place`}>{data.place.name}</button>
                  <div className="mw-loc-btns">
                    <button type="button" onClick={onLocate} disabled={locating} aria-label="Use my current location">
                      {locating ? <span className="spinner small" /> : <LocateFixed size={16} />}
                    </button>
                    <button type="button" onClick={onSearch} aria-label="Search for a city"><Search size={16} /></button>
                  </div>
                </div>
              </div>
              <ul className="mw-check">
                <li><span>Dark window</span><strong>{view.night.start === null ? 'None' : `${fmt(view.night.start)} to ${fmt(view.night.end)}`}</strong></li>
                <li><span>Moon</span><strong>{view.night.moonLit}% lit</strong></li>
                <li><span>Speed</span><strong>{shower.speed} km/s</strong></li>
                <li><span>Source</span><strong>{shower.parent}</strong></li>
                <li><span>Sky darkness here</span><strong>{band ?? 'Loading…'}</strong></li>
              </ul>
              <p className="mw-legend">
                A simulated sky for {data.place.name}, facing the radiant. Meteors move away from it, so their direction and length follow the real geometry. The animation is faster than real life: a real shower at this rate shows about {Math.max(0, Math.round(view.rate / 60))} per minute. Radiant positions are the shower averages. Cloud is not included.
              </p>
            </>
          )}

          {mode === 'asteroids' && (
            <>
              <p className="mw-note">Asteroids passing Earth in the next 7 days, soonest first. One Moon distance is about {dist(384400)}. Times are for {data.place.name}.</p>
              {rocks.status === 'loading' && <p className="mw-note">Loading close approaches…</p>}
              {rocks.status === 'error' && <p className="mw-note">Could not load NASA's list. <button type="button" className="mw-link" onClick={() => setRockRetry((n) => n + 1)}>Try again</button></p>}
              {rocks.status === 'ok' && rocks.list.length === 0 && <p className="mw-note">No close approaches listed for the next 7 days.</p>}
              <ul className="mw-places">
                {rocks.list.map((a) => {
                  const when = new Date(a.epoch * 1000);
                  let day = '';
                  try { day = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tz, day: 'numeric', month: 'short' }).format(when); } catch { day = when.toISOString().slice(5, 10); }
                  return (
                    <li key={a.id + a.epoch}>
                      <div>
                        <strong>{a.name}{a.hazardous ? ' · watched by NASA' : ''}</strong>
                        <span>{day} {fmt(a.epoch)} · {asteroidDistance(a, units === 'imperial')}</span>
                        <span>About {asteroidSize(a, units === 'imperial')} wide · {a.kms.toFixed(1)} km/s</span>
                      </div>
                      {a.url && <a href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${a.name} at NASA`}><ExternalLink size={14} /></a>}
                    </li>
                  );
                })}
              </ul>
              <p className="mw-legend">Almost all of these are too faint to see without a telescope. "Watched by NASA" means it is large and comes within about 7.5 million km, not that it will hit us. Source: NASA NeoWs.</p>
            </>
          )}

          {mode === 'places' && (
            <>
              <p className="mw-note">Dark places for {shower.name} and asteroid watching, on the side of town away from the city glow. For the best view, pick a site with open sky toward the {directionWord(view.radiantAz)}.</p>
              <div className="mw-spotrow">
                <div className="mw-locbox">
                  <span><MapPin size={11} aria-hidden="true" /> Location</span>
                  <button type="button" className="mw-loc-name" onClick={onSearch}>{data.place.name}</button>
                  <div className="mw-loc-btns">
                    <button type="button" onClick={onLocate} disabled={locating} aria-label="Use my current location">
                      {locating ? <span className="spinner small" /> : <LocateFixed size={16} />}
                    </button>
                    <button type="button" onClick={onSearch} aria-label="Search for a city"><Search size={16} /></button>
                  </div>
                </div>
              </div>
              <p className="mw-legend">Estimated sky darkness here: {band ?? 'loading…'}.</p>
              {places.status === 'loading' && <p className="mw-note">Looking for darker places…</p>}
              {(places.status === 'error' || places.status === 'timeout') && (
                <p className="mw-note">{places.status === 'timeout' ? 'The map service took too long.' : 'Could not load nearby places.'} <button type="button" className="mw-link" onClick={() => setPlaceRetry((n) => n + 1)}>Try again</button></p>
              )}
              {places.status === 'ok' && places.list.length === 0 && <p className="mw-note">No named, darker protected areas found within 200 km.</p>}
              <ul className="mw-places">
                {places.list.map((p) => (
                  <li key={`${p.name}${p.lat}`}>
                    <div>
                      <strong>{p.name}</strong>
                      <span>{dist(p.km)} {directionWord(p.bearing)} · {p.band}</span>
                      {p.towardGlow && <span className="mw-warn">Strong city glow toward the radiant from there</span>}
                    </div>
                    <a href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`} target="_blank" rel="noopener noreferrer">Directions</a>
                  </li>
                ))}
              </ul>
              {places.list.length > 0 && <p className="mw-legend">Check opening hours, night access and safety before you go.</p>}
            </>
          )}

          {mode === 'photo' && (
            <>
              <p className="mw-note">Tips for photographing {shower.name}. The radiant will be {directionWord(view.radiantAz)}, about {Math.round(radiantNow.altitude)}° up at {fmt(now)}: point about 30 to 45° away from it.</p>
              {METEOR_TIPS.map((g) => (
                <div key={g.title} className="mt-tip">
                  <h3 className="mw-h">{g.title}</h3>
                  <ul className="mw-list">{g.items.map((i) => <li key={i}>{i}</li>)}</ul>
                </div>
              ))}
              {ASTEROID_TIPS.map((g) => (
                <div key={g.title} className="mt-tip">
                  <h3 className="mw-h">{g.title}</h3>
                  <ul className="mw-list">{g.items.map((i) => <li key={i}>{i}</li>)}</ul>
                </div>
              ))}
              <h3 className="mw-h">Links</h3>
              <ul className="mw-places mt-links">
                {[...METEOR_LINKS, ...ASTEROID_LINKS].map((l) => (
                  <li key={l.url}>
                    <div><strong>{l.title}</strong><span>{l.note}</span></div>
                    <a href={l.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${l.title}`}><ExternalLink size={14} /></a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <p className="sheet-foot">Showers: IMO and AMS averages · Asteroids: NASA NeoWs · Night lights: NASA GIBS · Places: © OpenStreetMap contributors · Times for {data.place.name}</p>
      </div>
    </div>,
    document.body,
  );
}

