import { addDays, equatorialAltAz, nightFor, type Night, type PlaceCtx } from './milkyWay';

export interface Shower {
  id: string;
  name: string;
  /** Peak night, month (1-12) and day. The night is named by its evening date. */
  month: number;
  day: number;
  /** Radiant right ascension and declination, degrees. */
  ra: number;
  dec: number;
  /** Zenithal hourly rate under a perfect sky. */
  zhr: number;
  /** Entry speed, km/s. */
  speed: number;
  parent: string;
  note: string;
  /** Share of bright, long-lasting meteors (0 to 1), used by the animation. */
  bright: number;
}

export const SHOWERS: Shower[] = [
  { id: 'qua', name: 'Quadrantids', month: 1, day: 3, ra: 230, dec: 49, zhr: 80, speed: 41, parent: 'Asteroid 2003 EH1', note: 'A sharp peak of only a few hours. Best from the north.', bright: 0.25 },
  { id: 'lyr', name: 'Lyrids', month: 4, day: 22, ra: 271, dec: 34, zhr: 18, speed: 49, parent: 'Comet Thatcher', note: 'Fast meteors, some with glowing trains.', bright: 0.3 },
  { id: 'eta', name: 'Eta Aquariids', month: 5, day: 6, ra: 338, dec: -1, zhr: 50, speed: 66, parent: "Halley's Comet", note: 'Best before dawn, and strongest from the tropics and the south.', bright: 0.35 },
  { id: 'sda', name: 'Southern Delta Aquariids', month: 7, day: 30, ra: 340, dec: -16, zhr: 25, speed: 41, parent: 'Comet 96P/Machholz', note: 'Long and low from the north, much better from the south.', bright: 0.15 },
  { id: 'per', name: 'Perseids', month: 8, day: 12, ra: 48, dec: 58, zhr: 100, speed: 59, parent: 'Comet Swift-Tuttle', note: 'The favourite: warm nights, many bright meteors and fireballs.', bright: 0.4 },
  { id: 'dra', name: 'Draconids', month: 10, day: 8, ra: 262, dec: 54, zhr: 10, speed: 20, parent: 'Comet 21P/Giacobini-Zinner', note: 'Very slow meteors, best in the evening. Occasional outbursts.', bright: 0.1 },
  { id: 'ori', name: 'Orionids', month: 10, day: 21, ra: 95, dec: 16, zhr: 20, speed: 66, parent: "Halley's Comet", note: 'Fast meteors that often leave glowing trails.', bright: 0.3 },
  { id: 'tau', name: 'Southern Taurids', month: 11, day: 5, ra: 52, dec: 14, zhr: 5, speed: 27, parent: 'Comet Encke', note: 'Few meteors, but many slow, bright fireballs.', bright: 0.6 },
  { id: 'leo', name: 'Leonids', month: 11, day: 17, ra: 152, dec: 22, zhr: 15, speed: 71, parent: 'Comet Tempel-Tuttle', note: 'The fastest of the year, with a rare storm every 33 years.', bright: 0.3 },
  { id: 'gem', name: 'Geminids', month: 12, day: 14, ra: 112, dec: 33, zhr: 150, speed: 35, parent: 'Asteroid 3200 Phaethon', note: 'The strongest shower, with bright, colourful meteors.', bright: 0.3 },
  { id: 'urs', name: 'Ursids', month: 12, day: 22, ra: 217, dec: 76, zhr: 10, speed: 33, parent: 'Comet 8P/Tuttle', note: 'A quiet shower for the far north, always high there.', bright: 0.15 },
];

const pad = (n: number) => String(n).padStart(2, '0');

/** Evening date of the peak night in a given year. */
export function peakDate(s: Shower, year: number): string {
  return `${year}-${pad(s.month)}-${pad(s.day)}`;
}

/** Showers of one year, in calendar order, each with its peak night date. */
export function showersOfYear(year: number): Array<{ shower: Shower; date: string }> {
  return SHOWERS.map((shower) => ({ shower, date: peakDate(shower, year) })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Index in this year's list of the next peak on or after the given date (the last one wraps to index 0 of the next year). */
export function nextShowerIndex(list: Array<{ date: string }>, today: string): number {
  const i = list.findIndex((x) => x.date >= today);
  return i < 0 ? 0 : i;
}

export interface MeteorView {
  /** Radiant height and bearing at the viewing moment. */
  radiantAlt: number;
  radiantAz: number;
  night: Night;
  /** Start and end of the time slider. */
  from: number;
  to: number;
  /** Time with the radiant highest inside the dark window. */
  best: number;
  /** Rate you could expect to count, per hour, for a clear dark sky. */
  rate: number;
  quality: 0 | 1 | 2 | 3;
  rating: 'Excellent' | 'Good' | 'Fair' | 'Poor';
  reason: string;
}

/** Rate factor from the radiant height: meteors drop off steeply when it is low. */
export function heightFactor(alt: number): number {
  return alt <= 0 ? 0 : Math.sin((Math.min(alt, 90) * Math.PI) / 180);
}

/** Moon wash factor: a bright moon in the sky hides the fainter meteors. */
export function moonFactor(moonLit: number, moonAlt: number): number {
  if (moonAlt <= 0) return 1;
  return Math.max(0.2, 1 - 0.8 * (moonLit / 100) * Math.min(1, (moonAlt + 5) / 25));
}

export function meteorView(s: Shower, date: string, ctx: PlaceCtx, twilight: boolean, moonAltAt: (epoch: number) => number): MeteorView {
  const night = nightFor(date, ctx, twilight);
  const from = night.start ?? Date.parse(`${date}T12:00:00Z`) / 1000 - ctx.fallbackOffset + 8 * 3600;
  const to = night.end ?? from + 6 * 3600;
  let best = from;
  let bestScore = -1;
  for (let t = from; t <= to; t += 1200) {
    const alt = equatorialAltAz(s.ra, s.dec, t, ctx.lat, ctx.lon).altitude;
    const score = heightFactor(alt) * moonFactor(night.moonLit, moonAltAt(t));
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  const pos = equatorialAltAz(s.ra, s.dec, best, ctx.lat, ctx.lon);
  const rate = Math.round(s.zhr * Math.max(0, bestScore));
  let quality: 0 | 1 | 2 | 3;
  if (night.start === null || pos.altitude < 5) quality = 3;
  else if (rate >= 40) quality = 0;
  else if (rate >= 15) quality = 1;
  else if (rate >= 6) quality = 2;
  else quality = 3;
  const rating = (['Excellent', 'Good', 'Fair', 'Poor'] as const)[quality];
  let reason: string;
  if (night.start === null) reason = 'No dark sky at this place on that night';
  else if (pos.altitude < 5) reason = 'The radiant stays below the horizon from here';
  else if (night.moonLit >= 70 && bestScore < 0.55) reason = `Bright moon (${night.moonLit}% lit) hides the fainter meteors`;
  else if (pos.altitude < 25) reason = `The radiant is low (${Math.round(pos.altitude)}°), so fewer but longer meteors`;
  else reason = `Radiant up to ${Math.round(pos.altitude)}°, moon ${night.moonLit}% lit`;
  return { radiantAlt: pos.altitude, radiantAz: pos.azimuth, night, from, to, best, rate, quality, rating, reason };
}

export { addDays };

/** Day-count label such as "in 12 days". */
export function daysUntil(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}

export const METEOR_LINKS = [
  { title: 'American Meteor Society', url: 'https://www.amsmeteors.org/meteor-showers/', note: 'Shower calendar and how to report fireballs' },
  { title: 'International Meteor Organization', url: 'https://www.imo.net/resources/calendar/', note: 'The yearly working calendar with exact peak times' },
  { title: 'NASA Meteor Watch', url: 'https://science.nasa.gov/solar-system/meteors-meteorites/', note: 'Forecasts, fireball maps and photo advice' },
  { title: 'Dark Site Finder', url: 'https://darksitefinder.com/', note: 'Light pollution map to plan a drive' },
];

export const METEOR_TIPS: Array<{ title: string; items: string[] }> = [
  {
    title: 'Camera settings',
    items: [
      'Widest lens you have, 14 to 24 mm, with the aperture wide open (f/1.4 to f/2.8).',
      'ISO 3200 to 6400, shutter 15 to 25 seconds. Stars should stay as dots.',
      'Manual focus on a bright star, at maximum magnification, then do not touch it.',
      'Shoot RAW, turn long exposure noise reduction off and image stabilisation off.',
      'Use an intervalometer for continuous shots with a 1 second gap. Stay out of the way and let it run for hours.',
    ],
  },
  {
    title: 'Where to point',
    items: [
      'Frame 30 to 45 degrees away from the radiant, not at it. Meteors near the radiant look short.',
      'Include some foreground such as trees, a barn or mountains. A meteor alone is a line on black.',
      'Aim at the darkest part of the sky and away from city glow and the moon.',
      'Lean the camera so the frame takes in as much sky as possible. Most meteors are only in a fraction of frames.',
    ],
  },
  {
    title: 'Getting the best shot',
    items: [
      'Peak night is best, but the nights either side are often nearly as good.',
      'Start after the radiant has risen and keep going into the early morning hours. Most showers are best after midnight.',
      'Take hundreds of frames. Keep the ones with a meteor, and blend them in an editor or with stacking software such as Sequator or StarStaX.',
      'Bring a tripod, a red light, spare batteries and a warm chair. Cold drains batteries fast.',
      'Check the forecast for cloud and a dark window before driving out.',
    ],
  },
  {
    title: 'Just watching',
    items: [
      'Give your eyes 20 minutes in the dark. Put your phone away or use red light.',
      'Lie back and look at the whole sky. You do not need binoculars or a telescope.',
      'Expect the rate in the table to be a best case. A fair sky gives about half.',
    ],
  },
];

export interface MeteorSummary {
  value: string;
  sub: string;
}

/** Next shower on or after the given evening date, with its peak date and how it looks from this place. */
export function nextShowerSummary(today: string, ctx: PlaceCtx, twilight: boolean, moonAltAt: (epoch: number) => number): MeteorSummary {
  const year = Number(today.slice(0, 4));
  let list = showersOfYear(year);
  let i = list.findIndex((x) => x.date >= today);
  if (i < 0) {
    list = showersOfYear(year + 1);
    i = 0;
  }
  const { shower, date } = list[i];
  const v = meteorView(shower, date, ctx, twilight, moonAltAt);
  const d = daysUntil(today, date);
  const when = d === 0 ? 'Tonight' : d === 1 ? 'Tomorrow' : `In ${d} days`;
  const label = `${Number(date.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]}`;
  return { value: shower.name, sub: `${when} · ${label} · ${v.rating}` };
}
