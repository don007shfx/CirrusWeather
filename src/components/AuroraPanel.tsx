import { useMemo, useState } from 'react';
import { Camera, Compass } from 'lucide-react';
import { auroraActivity, auroraChance } from '../lib/extras';
import quiet from '../assets/aurora/quiet.webp';
import green from '../assets/aurora/green.webp';
import active from '../assets/aurora/active.webp';
import strong from '../assets/aurora/strong.webp';

/** Example photographs, one for each strength of aurora (Glacier National Park, U.S. National Park Service, public domain). */
const TIERS = [
  { src: quiet, name: 'Faint glow low on the horizon' },
  { src: green, name: 'Green arc along the horizon' },
  { src: active, name: 'Bright green band with rays' },
  { src: strong, name: 'Strong, bright green and rays reaching high' },
];

function tierFor(kp: number): number {
  return kp < 2 ? 0 : kp < 4 ? 1 : kp < 6 ? 2 : 3;
}

interface ViewProps {
  /** Kp points (measured and forecast) with their times. */
  points: Array<{ t: number; v: number }>;
  latitude: number;
}

const STRETCH_H = 72;
const FIRST = -2; // first stretch starts 6 days ago
const STOPS = 11; // 6 days ago up to about 27 days ahead

/** A photo of the aurora to expect in each 3-day stretch, chosen by a slider from the past week to the 27-day outlook. */
export function AuroraView({ points, latitude }: ViewProps) {
  const t0 = useMemo(() => Date.now(), []);
  const stops = useMemo(
    () =>
      Array.from({ length: STOPS }, (_, i) => {
        const from = t0 + (FIRST + i) * STRETCH_H * 3600000;
        const to = from + STRETCH_H * 3600000;
        const vals = points.filter((p) => p.t >= from && p.t < to).map((p) => p.v);
        return { from, to, kp: vals.length ? Math.max(...vals) : null };
      }),
    [points, t0],
  );
  const best = useMemo(() => {
    let bi = 0;
    stops.forEach((s, i) => { if ((s.kp ?? -1) > (stops[bi].kp ?? -1)) bi = i; });
    return bi;
  }, [stops]);
  const [pick, setPick] = useState<number | null>(null);
  const idx = pick ?? best;
  const cur = stops[idx];
  const kp = cur.kp;
  const tier = kp === null ? 0 : tierFor(kp);
  const dir = latitude >= 0 ? 'North' : 'South';
  const here = kp === null ? '' : auroraChance(kp, latitude);
  const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const span = `${fmt(cur.from)} to ${fmt(cur.to - 1)}`;
  const when = cur.to <= t0 ? 'Measured' : cur.from > t0 ? 'Forecast' : 'Now and next 3 days';
  return (
    <section className="au-panel" aria-label="Best aurora view">
      <div className="au-view" role="img" aria-label={`Example photo of the aurora for ${span}: ${TIERS[tier].name}, looking ${dir.toLowerCase()}`}>
        {TIERS.map((t, i) => (
          <img key={t.src} src={t.src} alt="" className={i === tier ? 'is-on' : ''} loading="lazy" decoding="async" />
        ))}
        <span className="au-dir"><Compass size={12} aria-hidden="true" /> Look {dir}</span>
        <span className="au-kp">{kp === null ? 'No data' : `Best Kp ${kp.toFixed(1)} · ${auroraActivity(kp)}`}</span>
      </div>
      <input
        type="range"
        min={0}
        max={STOPS - 1}
        step={1}
        value={idx}
        onChange={(e) => setPick(Number(e.target.value))}
        aria-label="Slide through time to see the aurora photo change"
        aria-valuetext={span}
        className="au-slider"
      />
      <div className="au-ticks au-ticks--ends">
        <span>{fmt(stops[0].from)}</span>
        <strong>{span}</strong>
        <span>{fmt(stops[STOPS - 1].to - 1)}</span>
      </div>
      <p className="au-note">
        {when}: {TIERS[tier].name.toLowerCase()}, looking {dir.toLowerCase()} toward the pole{here ? `. ${here}` : ''}.
        {kp !== null && tier >= 2 && ' Strong activity can also fill the sky overhead and to the sides.'}
        {' '}The slider starts on the best stretch. Example photographs matched to the Kp level, not a live view.
      </p>
    </section>
  );
}

const CAMERAS = [
  {
    name: 'Full frame',
    lens: '14 to 24 mm, f/1.4 to f/2.8',
    iso: 'ISO 1600 to 3200 (6400 for a faint glow)',
    shutter: '5 to 10 s; 2 to 4 s when the rays are moving fast',
    extra: 'Best low light. Stay under 500 ÷ focal length seconds so stars stay dots.',
  },
  {
    name: 'APS-C',
    lens: '10 to 16 mm, f/1.8 to f/2.8',
    iso: 'ISO 1600 to 3200',
    shutter: '4 to 8 s; 2 to 4 s for fast rays',
    extra: 'Use the widest and fastest lens you have. Keep ISO under 6400 to limit noise.',
  },
  {
    name: 'Micro Four Thirds',
    lens: '7 to 12 mm, f/1.7 to f/2.8',
    iso: 'ISO 1600 to 3200',
    shutter: '4 to 6 s; 2 to 3 s for fast rays',
    extra: 'Shorter shutter and a fast prime. Take several frames and pick the sharpest.',
  },
  {
    name: 'Phone',
    lens: 'Main camera, 1x (or ultra-wide if it is fast)',
    iso: 'Night or Astro mode; in Pro mode ISO 800 to 1600',
    shutter: 'Auto 10 to 30 s, or Pro mode 3 to 8 s',
    extra: 'Lean the phone on a tripod or a solid rock. Tap the sky to focus, then set focus to infinity. Turn the flash off.',
  },
];

const METHODS = [
  'Use a sturdy tripod and a 2 second timer or a remote, so nothing shakes.',
  'Focus manually on a bright star or a far light at maximum magnification, then do not touch the ring.',
  'Shoot RAW. White balance about 3500 to 4200 K, then fine tune later.',
  'Face the best direction (toward the pole) and put a tree, hill or lake in the foreground.',
  'Start at the settings above, check the screen, then change ISO first, then shutter.',
  'Shorter exposures keep the rays and curtains sharp; longer ones show more colour and faint arcs.',
  'For a time-lapse, take a frame every 3 to 5 seconds at the same settings.',
  'Cold drains batteries. Keep a spare in a warm pocket, and wipe the lens before it fogs.',
  'Get away from town lights, and let your eyes adapt for 15 minutes with a red light only.',
  'Check cloud cover as well as Kp, and a Moon below the horizon for the darkest sky.',
];

/** Camera settings for the four camera types and general methods, shown under the graph. */
export function AuroraTips() {
  return (
    <section className="au-tips" aria-label="Aurora camera tips">
      <h3 className="au-h"><Camera size={15} aria-hidden="true" /> Camera tips for the aurora</h3>
      <div className="au-cams">
        {CAMERAS.map((c) => (
          <div key={c.name} className="au-cam">
            <strong>{c.name}</strong>
            <dl>
              <div><dt>Lens</dt><dd>{c.lens}</dd></div>
              <div><dt>ISO</dt><dd>{c.iso}</dd></div>
              <div><dt>Shutter</dt><dd>{c.shutter}</dd></div>
            </dl>
            <small>{c.extra}</small>
          </div>
        ))}
      </div>
      <h3 className="au-h">Methods for the best photos</h3>
      <ul className="au-list">
        {METHODS.map((m) => <li key={m}>{m}</li>)}
      </ul>
    </section>
  );
}
