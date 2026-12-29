/**
 * Major moon events for 2026–2028: every full moon with its folk name, super / micro / blue
 * tags, plus lunar and solar eclipses. Full-moon moments use Meeus' "Astronomical Algorithms"
 * (chapter 49), accurate to about a minute. Eclipse moments are catalogue values (UTC).
 */
const RAD = Math.PI / 180;
const DELTA_T_SECONDS = 69.5; // TT minus UT, around 2026–2028

export type MoonEventKind = 'full' | 'solar';

export interface MoonEvent {
  /** Moment of the event, epoch milliseconds (UTC). */
  t: number;
  kind: MoonEventKind;
  title: string;
  tags: string[];
  detail: string;
  /** Moment of greatest eclipse when the event is an eclipse. */
  eclipseT?: number;
  eclipse?: 'lunar-total' | 'lunar-partial' | 'lunar-penumbral' | 'solar';
  distanceKm?: number;
  /** Why the moon has this name or tag. */
  reasons: string[];
}

interface Eclipse {
  utc: string;
  type: 'lunar-total' | 'lunar-partial' | 'lunar-penumbral' | 'solar-total' | 'solar-annular' | 'solar-partial' | 'solar-hybrid';
  where: string;
}

// Greatest-eclipse times (UTC) from the NASA eclipse catalogue.
const ECLIPSES: Eclipse[] = [
  { utc: '2026-02-17T12:12Z', type: 'solar-annular', where: 'Antarctica; partial from southern Africa and South America' },
  { utc: '2026-03-03T11:33Z', type: 'lunar-total', where: 'Pacific, Australia, the Americas and eastern Asia' },
  { utc: '2026-08-12T17:46Z', type: 'solar-total', where: 'Greenland, Iceland, Spain; partial across Europe and northern North America' },
  { utc: '2026-08-28T04:13Z', type: 'lunar-partial', where: 'the Americas, Europe and Africa' },
  { utc: '2027-02-06T15:59Z', type: 'solar-annular', where: 'Chile, Argentina, Atlantic, west Africa; partial from South America and Africa' },
  { utc: '2027-02-20T23:13Z', type: 'lunar-penumbral', where: 'the Americas, Europe, Africa and Asia' },
  { utc: '2027-07-18T16:03Z', type: 'lunar-penumbral', where: 'Asia, Australia and the Pacific' },
  { utc: '2027-08-02T10:07Z', type: 'solar-total', where: 'Morocco, Spain, Egypt, Saudi Arabia, Somalia; partial across Europe and Africa' },
  { utc: '2027-08-17T07:14Z', type: 'lunar-penumbral', where: 'the Americas, Africa and Europe' },
  { utc: '2028-01-12T04:13Z', type: 'lunar-partial', where: 'the Americas, Europe and Africa' },
  { utc: '2028-01-26T15:08Z', type: 'solar-annular', where: 'Ecuador, Peru, Brazil, Spain, Portugal; partial across the Americas and Europe' },
  { utc: '2028-07-06T18:20Z', type: 'lunar-partial', where: 'Europe, Africa, Asia and Australia' },
  { utc: '2028-07-22T02:56Z', type: 'solar-total', where: 'Australia and New Zealand' },
  { utc: '2028-12-31T16:52Z', type: 'lunar-total', where: 'Asia, Australia, Europe and Africa' },
];

// September equinox (UTC) — the Harvest Moon is the full moon closest to it.
const SEPT_EQUINOX: Record<number, number> = {
  2026: Date.UTC(2026, 8, 23, 0, 5),
  2027: Date.UTC(2027, 8, 23, 6, 2),
  2028: Date.UTC(2028, 8, 22, 11, 45),
};

const NAME_REASON: Record<string, string> = {
  Wolf: 'Wolf Moon: hungry wolf packs were heard howling outside villages in the depths of midwinter.',
  Snow: 'Snow Moon: February usually brings the heaviest snowfall, so many Native American and colonial calendars named it for snow.',
  Worm: 'Worm Moon: the ground thaws in March and earthworms and their casts reappear, drawing the first robins.',
  Pink: 'Pink Moon: named for wild ground phlox, one of the first spring flowers. The moon itself is not pink.',
  Flower: 'Flower Moon: May is when flowers bloom across the northern hemisphere.',
  Strawberry: 'Strawberry Moon: the Algonquin named it for the short June strawberry harvest.',
  Buck: 'Buck Moon: male deer (bucks) grow new antlers in July.',
  Sturgeon: 'Sturgeon Moon: Great Lakes fishing tribes caught lake sturgeon most easily in August.',
  Corn: 'Corn Moon: September is the corn harvest.',
  "Hunter's": "Hunter's Moon: it follows the Harvest Moon, when fields were cleared and hunters stocked food for winter.",
  Beaver: 'Beaver Moon: November is when beavers build lodges and dams for winter, and when trappers set beaver traps.',
  Cold: 'Cold Moon: December brings the long nights and the cold of early winter.',
};

const FULL_NAMES = ['Wolf', 'Snow', 'Worm', 'Pink', 'Flower', 'Strawberry', 'Buck', 'Sturgeon', 'Corn', "Hunter's", 'Beaver', 'Cold'];

/** Distance at or under this (km) at full moon is called a supermoon; over MICRO_KM a micromoon. */
export const SUPER_KM = 363300;
export const MICRO_KM = 405000;

function sinD(deg: number): number {
  return Math.sin(deg * RAD);
}

/** Julian ephemeris day of the full moon with index k + 0.5 (k = whole lunation number). */
function fullMoonJDE(k: number): { jde: number; m: number; mp: number; f: number; d: number } {
  const T = k / 1236.85;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T - 0.00000015 * T ** 3 + 0.00000000073 * T ** 4;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T * T - 0.00000011 * T ** 3;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T ** 3 - 0.000000058 * T ** 4;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T ** 3 + 0.000000011 * T ** 4;
  const O = 124.7746 - 1.56375588 * k + 0.0020672 * T * T + 0.00000215 * T ** 3;
  const terms =
    -0.40614 * sinD(Mp) +
    0.17302 * E * sinD(M) +
    0.01614 * sinD(2 * Mp) +
    0.01043 * sinD(2 * F) +
    0.00734 * E * sinD(Mp - M) -
    0.00515 * E * sinD(Mp + M) +
    0.00209 * E * E * sinD(2 * M) -
    0.00111 * sinD(Mp - 2 * F) -
    0.00057 * sinD(Mp + 2 * F) +
    0.00056 * E * sinD(2 * Mp + M) -
    0.00042 * sinD(3 * Mp) +
    0.00042 * E * sinD(M + 2 * F) +
    0.00038 * E * sinD(M - 2 * F) -
    0.00024 * E * sinD(2 * Mp - M) -
    0.00017 * sinD(O) -
    0.00007 * sinD(Mp + 2 * M) +
    0.00004 * sinD(2 * Mp - 2 * F) +
    0.00004 * sinD(3 * M) +
    0.00003 * sinD(Mp + M - 2 * F) +
    0.00003 * sinD(2 * Mp + 2 * F) -
    0.00003 * sinD(Mp + M + 2 * F) +
    0.00003 * sinD(Mp - M + 2 * F) -
    0.00002 * sinD(Mp - M - 2 * F) -
    0.00002 * sinD(3 * Mp + M) +
    0.00002 * sinD(4 * Mp);
  const A: Array<[number, number, number]> = [
    [299.77 + 0.107408 * k - 0.009173 * T * T, 0, 0.000325],
    [251.88 + 0.016321 * k, 0, 0.000165],
    [251.83 + 26.651886 * k, 0, 0.000164],
    [349.42 + 36.412478 * k, 0, 0.000126],
    [84.66 + 18.206239 * k, 0, 0.00011],
    [141.74 + 53.303771 * k, 0, 0.000062],
    [207.14 + 2.453732 * k, 0, 0.00006],
    [154.84 + 7.30686 * k, 0, 0.000056],
    [34.52 + 27.261239 * k, 0, 0.000047],
    [207.19 + 0.121824 * k, 0, 0.000042],
    [291.34 + 1.844379 * k, 0, 0.00004],
    [161.72 + 24.198154 * k, 0, 0.000037],
    [239.56 + 25.513099 * k, 0, 0.000035],
    [331.55 + 3.592518 * k, 0, 0.000023],
  ];
  jde += terms + A.reduce((s, [a, , c]) => s + c * sinD(a), 0);
  // Mean elongation for the distance series.
  const D = 297.8501921 + 445267.1114034 * ((jde - 2451545) / 36525);
  return { jde, m: M, mp: Mp, f: F, d: D };
}

/** Moon–Earth distance in km (main terms of Meeus chapter 47, good to a few hundred km). */
function moonDistanceKm(jde: number): number {
  const T = (jde - 2451545) / 36525;
  const D = 297.8501921 + 445267.1114034 * T;
  const M = 357.5291092 + 35999.0502909 * T;
  const Mp = 134.9633964 + 477198.8675055 * T;
  const F = 93.272095 + 483202.0175233 * T;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const c = (deg: number) => Math.cos(deg * RAD);
  const sum =
    -20905355 * c(Mp) -
    3699111 * c(2 * D - Mp) -
    2955968 * c(2 * D) -
    569925 * c(2 * Mp) +
    48888 * E * c(M) -
    3149 * c(2 * F) +
    246158 * c(2 * D - 2 * Mp) -
    152138 * E * c(2 * D - M - Mp) -
    170733 * c(2 * D + Mp) -
    204586 * E * c(2 * D - M) -
    129620 * E * c(Mp - M) +
    108743 * c(D) +
    104755 * E * c(Mp + M) +
    10321 * c(2 * D - 2 * F) +
    79661 * c(Mp - 2 * F) -
    34782 * c(4 * D - Mp) -
    23210 * c(3 * Mp) -
    21636 * c(4 * D - 2 * Mp) +
    24208 * E * c(2 * D + M - Mp) +
    30824 * E * c(2 * D + M) -
    8379 * c(D - Mp) -
    16675 * E * c(D + M) -
    12831 * E * c(2 * D - M - 2 * Mp) -
    10445 * c(2 * D + 2 * Mp) -
    11650 * c(4 * D) +
    14403 * c(2 * D - 3 * Mp) -
    7003 * E * c(M - 2 * Mp) +
    10056 * E * c(2 * D - M + Mp) +
    6322 * c(D + Mp);
  return (385000560 + sum) / 1000;
}

function jdeToMs(jde: number): number {
  return (jde - 2440587.5) * 86400000 - DELTA_T_SECONDS * 1000;
}

const ECLIPSE_LABEL: Record<Eclipse['type'], string> = {
  'lunar-total': 'Total lunar eclipse',
  'lunar-partial': 'Partial lunar eclipse',
  'lunar-penumbral': 'Penumbral lunar eclipse',
  'solar-total': 'Total solar eclipse',
  'solar-annular': 'Annular solar eclipse',
  'solar-partial': 'Partial solar eclipse',
  'solar-hybrid': 'Hybrid solar eclipse',
};

/** Every major moon event from 1 Jan 2026 to 31 Dec 2028, in date order (times are UTC instants). */
export function moonEvents(timeZone: string): MoonEvent[] {
  const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const localYM = (t: number) => dateFmt.format(new Date(t)).slice(0, 7);
  const localMonth = (t: number) => Number(dateFmt.format(new Date(t)).slice(5, 7)) - 1;
  const lunar = ECLIPSES.filter((e) => e.type.startsWith('lunar'));

  const fulls: Array<{ t: number; km: number }> = [];
  const start = Date.UTC(2025, 11, 15);
  const end = Date.UTC(2029, 0, 15);
  for (let k = 318; k < 420; k += 1) {
    const p = fullMoonJDE(k + 0.5);
    const t = jdeToMs(p.jde);
    if (t < start || t > end) continue;
    fulls.push({ t, km: moonDistanceKm(p.jde) });
  }
  const inRange = fulls.filter((f) => {
    const y = Number(localYM(f.t).slice(0, 4));
    return y >= 2026 && y <= 2028;
  });

  // Harvest Moon per year: full moon nearest the September equinox.
  const harvest = new Set<number>();
  [2026, 2027, 2028].forEach((y) => {
    let best: number | null = null;
    inRange.forEach((f) => {
      if (best === null || Math.abs(f.t - SEPT_EQUINOX[y]) < Math.abs(best - SEPT_EQUINOX[y])) best = f.t;
    });
    if (best !== null) harvest.add(best);
  });

  // Blue Moon: the second full moon in one calendar month.
  const seenInMonth: Record<string, number> = {};
  const events: MoonEvent[] = [];
  let afterHarvest = false;
  inRange.forEach((f) => {
    const ym = localYM(f.t);
    seenInMonth[ym] = (seenInMonth[ym] ?? 0) + 1;
    const isBlue = seenInMonth[ym] === 2;
    const tags: string[] = [];
    const reasons: string[] = [NAME_REASON[FULL_NAMES[localMonth(f.t)]]];
    let title = `${FULL_NAMES[localMonth(f.t)]} Moon`;
    if (afterHarvest) {
      title = "Hunter's Moon";
      tags.push("Hunter's Moon");
      reasons.length = 0;
      reasons.push(NAME_REASON["Hunter's"]);
    }
    afterHarvest = harvest.has(f.t);
    if (harvest.has(f.t)) {
      title = 'Harvest Moon';
      tags.push('Harvest Moon');
      reasons.length = 0;
      reasons.push('Harvest Moon: the full moon closest to the September equinox. It rises soon after sunset for several evenings in a row, giving farmers extra light to bring in crops.');
    }
    if (isBlue) {
      title = 'Blue Moon';
      tags.push('Blue Moon');
      reasons.push(`Blue Moon: the second full moon in one calendar month (the month's usual name would be ${FULL_NAMES[localMonth(f.t)]} Moon). The moon is not blue; the phrase "once in a blue moon" comes from how rare this is.`);
    }
    if (f.km <= SUPER_KM) {
      tags.push('Supermoon');
      reasons.push('Supermoon: a full moon within 90% of its closest approach to Earth (perigee), so it looks up to about 14% wider and 30% brighter than a smallest full moon.');
    } else if (f.km >= MICRO_KM) {
      tags.push('Micromoon');
      reasons.push('Micromoon: a full moon near its farthest point from Earth (apogee), so it looks a little smaller and dimmer than average.');
    }
    let eclipse: MoonEvent['eclipse'];
    let eclipseT: number | undefined;
    const ec = lunar.find((e) => Math.abs(Date.parse(e.utc) - f.t) < 36 * 3600 * 1000);
    if (ec) {
      eclipse = ec.type as MoonEvent['eclipse'];
      eclipseT = Date.parse(ec.utc);
      tags.push(ECLIPSE_LABEL[ec.type]);
      if (ec.type === 'lunar-total') {
        tags.unshift('Blood Moon');
        reasons.push('Blood Moon: during a total lunar eclipse Earth blocks direct sunlight, and the only light reaching the moon is bent through Earth\'s atmosphere, which filters it to a coppery red.');
      } else {
        reasons.push(`${ECLIPSE_LABEL[ec.type]}: the moon passes ${ec.type === 'lunar-partial' ? 'partly through Earth\'s dark shadow' : 'through the faint outer part of Earth\'s shadow, a subtle dimming'}.`);
      }
    }
    const eclipseWhere = ec ? ` Eclipse seen from ${ec.where}.` : '';
    events.push({
      t: f.t,
      kind: 'full',
      title: `${title}`,
      tags: Array.from(new Set(tags)).filter((x) => x !== title),
      detail: `Full moon, ${(Math.round(f.km / 100) * 100).toLocaleString('en-US')} km from Earth.${eclipseWhere}`,
      eclipse,
      eclipseT,
      distanceKm: f.km,
      reasons,
    });
  });

  ECLIPSES.filter((e) => e.type.startsWith('solar')).forEach((e) => {
    const t = Date.parse(e.utc);
    events.push({
      t,
      kind: 'solar',
      title: ECLIPSE_LABEL[e.type],
      tags: [e.type === 'solar-total' ? 'Total' : e.type === 'solar-annular' ? 'Ring of fire' : 'Solar eclipse'],
      detail: `New moon. Seen from ${e.where}. Eye protection needed.`,
      eclipse: 'solar',
      eclipseT: t,
      reasons: [
        e.type === 'solar-total'
          ? 'Total solar eclipse: the new moon passes exactly between Earth and the sun and fully covers it along a narrow path.'
          : e.type === 'solar-annular'
            ? 'Annular solar eclipse: the moon is far enough away that it cannot cover the whole sun, leaving a bright "ring of fire".'
            : 'Solar eclipse: the new moon passes in front of the sun.',
      ],
    });
  });

  return events.sort((a, b) => a.t - b.t);
}
