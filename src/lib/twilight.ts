import type { ForecastData } from './api';
import { noonOf, sunAltitude, windowCloud, type PlaceCtx } from './milkyWay';
import { offsetSecondsForDate } from './sky';
import type { GoldenDay } from './weather';

/** The time the sun crosses a height (degrees, negative is below the horizon), rising or setting, on a local day. */
export function sunCrossing(date: string, ctx: PlaceCtx, altitude: number, rising: boolean): number | null {
  const noon = noonOf(date, ctx);
  const from = rising ? noon - 12 * 3600 : noon;
  const to = rising ? noon : noon + 12 * 3600;
  const step = 600;
  const f = (t: number) => sunAltitude(t, ctx.lat, ctx.lon) - altitude;
  let prev = from;
  let fp = f(prev);
  for (let t = from + step; t <= to + 1; t += step) {
    const ft = f(t);
    const crossed = rising ? fp < 0 && ft >= 0 : fp >= 0 && ft < 0;
    if (crossed) {
      let lo = prev;
      let hi = t;
      for (let i = 0; i < 14; i += 1) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        const below = rising ? fm < 0 : fm >= 0;
        if (below) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    }
    prev = t;
    fp = ft;
  }
  return null;
}

export type PhaseKey = 'astro' | 'nautical' | 'civil' | 'golden';

export interface TwilightPhase {
  key: PhaseKey;
  part: 'morning' | 'evening';
  name: string;
  /** Sun height range, in words. */
  sun: string;
  start: number | null;
  end: number | null;
  cloud: number | null;
  /** What it looks like. */
  what: string;
}

export interface TwilightDay {
  date: string;
  morning: TwilightPhase[];
  evening: TwilightPhase[];
  /** One-line verdict on the sky for the golden hours and twilights that day. */
  summary: string;
}

const WHAT: Record<PhaseKey, string> = {
  astro: 'Sky still dark enough for faint stars; the Milky Way fades as it grows lighter.',
  nautical: 'The horizon is faint at sea; bright stars and planets are easy to see.',
  civil: 'Bright enough to see without lights; the brightest planets and stars show.',
  golden: 'Low, warm, soft light. The best time for photos.',
};

export function skyWord(cloud: number | null): string {
  if (cloud === null) return 'No forecast yet';
  if (cloud <= 20) return 'Clear';
  if (cloud <= 40) return 'Mostly clear';
  if (cloud <= 60) return 'Partly cloudy';
  if (cloud <= 80) return 'Mostly cloudy';
  return 'Overcast';
}

export function skyTone(cloud: number | null): 'good' | 'mid' | 'bad' | 'none' {
  if (cloud === null) return 'none';
  if (cloud <= 40) return 'good';
  if (cloud <= 70) return 'mid';
  return 'bad';
}

/** A plain comment on what the cloud means for this kind of light. */
export function skyComment(key: PhaseKey, cloud: number | null): string {
  if (cloud === null) return 'The forecast does not reach this far yet.';
  const dark = key === 'astro' || key === 'nautical';
  if (cloud <= 20) return dark ? 'Clear: stars will show.' : 'Clear sky: strong, clean colour at the horizon.';
  if (cloud <= 40) return dark ? 'Mostly clear: most stars will show.' : 'Mostly clear: good light, a little cloud can add colour.';
  if (cloud <= 60) return dark ? 'Partly cloudy: stars come and go.' : 'Partly cloudy: broken cloud can light up with colour.';
  if (cloud <= 80) return dark ? 'Mostly cloudy: few stars.' : 'Mostly cloudy: muted colour, patchy light.';
  return dark ? 'Overcast: no stars.' : 'Overcast: flat grey light, little colour.';
}

function localEpoch(iso: string, ctx: PlaceCtx): number | null {
  if (!iso || iso.length < 16) return null;
  const off = offsetSecondsForDate(iso.slice(0, 10), ctx.tz, ctx.fallbackOffset);
  const ms = Date.parse(`${iso.slice(0, 16)}:00Z`);
  return Number.isFinite(ms) ? ms / 1000 - off : null;
}

export function twilightDay(
  date: string,
  ctx: PlaceCtx,
  data: ForecastData,
  dayIndex: number,
  golden: GoldenDay,
): TwilightDay | null {
  const rise = localEpoch(data.daily.sunrise[dayIndex] ?? '', ctx);
  const set = localEpoch(data.daily.sunset[dayIndex] ?? '', ctx);
  if (rise === null || set === null) return null;
  const gm = [localEpoch(`${date}T${golden.morning.start}`, ctx), localEpoch(`${date}T${golden.morning.end}`, ctx)];
  const ge = [localEpoch(`${date}T${golden.evening.start}`, ctx), localEpoch(`${date}T${golden.evening.end}`, ctx)];
  const cl = (s: number | null, e: number | null) => (s !== null && e !== null && e > s ? windowCloud(data.hourly.time, data.hourly.cloud_cover, ctx, s, e) : null);
  const mk = (key: PhaseKey, part: 'morning' | 'evening', name: string, sun: string, start: number | null, end: number | null): TwilightPhase => ({
    key, part, name, sun, start, end, cloud: cl(start, end), what: WHAT[key],
  });
  const up18 = sunCrossing(date, ctx, -18, true);
  const up12 = sunCrossing(date, ctx, -12, true);
  const up6 = sunCrossing(date, ctx, -6, true);
  const dn6 = sunCrossing(date, ctx, -6, false);
  const dn12 = sunCrossing(date, ctx, -12, false);
  const dn18 = sunCrossing(date, ctx, -18, false);
  const morning = [
    mk('astro', 'morning', 'Astronomical twilight', '18° to 12° below the horizon', up18, up12),
    mk('nautical', 'morning', 'Nautical twilight', '12° to 6° below the horizon', up12, up6),
    mk('civil', 'morning', 'Civil twilight', '6° below to sunrise', up6, rise),
    mk('golden', 'morning', 'Golden hour', 'Sunrise until the sun is 6° up', gm[0], gm[1]),
  ];
  const evening = [
    mk('golden', 'evening', 'Golden hour', 'Sun 6° up until sunset', ge[0], ge[1]),
    mk('civil', 'evening', 'Civil twilight', 'Sunset to 6° below', set, dn6),
    mk('nautical', 'evening', 'Nautical twilight', '6° to 12° below the horizon', dn6, dn12),
    mk('astro', 'evening', 'Astronomical twilight', '12° to 18° below the horizon', dn12, dn18),
  ];
  const gMorn = morning[3].cloud;
  const gEve = evening[0].cloud;
  const vals = [gMorn, gEve].filter((v): v is number => v !== null);
  let summary = 'The forecast does not reach this day yet.';
  if (vals.length) {
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    summary = avg <= 20 ? 'Clear skies: a strong golden hour and bright twilight colour.'
      : avg <= 40 ? 'Mostly clear: a good day for golden light.'
        : avg <= 60 ? 'Partly cloudy: some colour is likely where the cloud breaks.'
          : avg <= 80 ? 'Mostly cloudy: muted light.'
            : 'Overcast: flat light and little colour.';
  }
  return { date, morning, evening, summary };
}
