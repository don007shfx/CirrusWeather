import { moonEclipticDeg } from './sky';

const SYNODIC_MONTH = 29.530588853;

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
  // True phase from the angle between the sun and the moon (the average-month
  // formula can be half a day out).
  const epoch = date.getTime() / 1000;
  const d = epoch / 86400 + 2440587.5 - 2451545.0;
  const g = (357.528 + 0.9856003 * d) * (Math.PI / 180);
  const sunLon = 280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
  const { lambda, beta } = moonEclipticDeg(epoch);
  const elong = (((lambda - sunLon) % 360) + 360) % 360;
  const phase = elong / 360;
  const age = phase * SYNODIC_MONTH;
  const cosPsi = Math.cos((beta * Math.PI) / 180) * Math.cos((elong * Math.PI) / 180);
  const illumination = (1 - cosPsi) / 2;
  const waxing = elong < 180;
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
