const SYNODIC_MONTH = 29.530588853;
/** Reference new moon: 6 January 2000, 18:14 UTC. */
const REFERENCE_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

export interface MoonInfo {
  /** Days since the last new moon (0 … 29.53). */
  age: number;
  /** 0 = new moon, 0.5 = full moon, 1 = new moon again. */
  phase: number;
  /** Illuminated fraction of the disc, 0 … 1. */
  illumination: number;
  waxing: boolean;
  name: string;
  percentLit: number;
  /** Whole days until the next full moon. */
  daysToFull: number;
}

const PHASE_NAMES: Array<{ limit: number; name: string }> = [
  { limit: 1.84566, name: 'New Moon' },
  { limit: 5.53699, name: 'Waxing Crescent' },
  { limit: 9.22831, name: 'First Quarter' },
  { limit: 12.91963, name: 'Waxing Gibbous' },
  { limit: 16.61096, name: 'Full Moon' },
  { limit: 20.30228, name: 'Waning Gibbous' },
  { limit: 23.99361, name: 'Last Quarter' },
  { limit: 27.68493, name: 'Waning Crescent' },
];

function phaseName(age: number): string {
  for (const entry of PHASE_NAMES) {
    if (age < entry.limit) return entry.name;
  }
  return 'New Moon';
}

/** Current moon phase for a moment in time. Pure local maths, no network. */
export function moonInfo(date: Date): MoonInfo {
  const days = (date.getTime() - REFERENCE_NEW_MOON) / 86400000;
  const age = ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
  const phase = age / SYNODIC_MONTH;
  const illumination = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const waxing = age < SYNODIC_MONTH / 2;
  let toFull = SYNODIC_MONTH / 2 - age;
  if (toFull < 0) toFull += SYNODIC_MONTH;
  return {
    age,
    phase,
    illumination,
    waxing,
    name: phaseName(age),
    percentLit: Math.round(illumination * 100),
    daysToFull: Math.round(toFull),
  };
}
