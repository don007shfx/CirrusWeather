import { gmstDegrees, moonEclipticDeg } from './sky';

/*
 * How the moon looks from one place at one moment: which way is up, which
 * edge is lit, and which part of the lunar surface faces you (libration).
 * Everything is worked out in "screen" coordinates: x to the right, y up
 * (toward the zenith), z toward the viewer.
 */

const RAD = Math.PI / 180;
type Vec = [number, number, number];

export interface MoonFrame {
  /** Rows: selenographic X (prime meridian), Y (east), Z (north pole), in screen coordinates. */
  sel: [Vec, Vec, Vec];
  /** Direction of the sun in screen coordinates. */
  sun: Vec;
}

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const wrap360 = (v: number): number => ((v % 360) + 360) % 360;

/** Ecliptic unit vector rotated into equatorial coordinates. */
function eclToEq(lonDeg: number, latDeg: number, eps: number): Vec {
  const x = Math.cos(latDeg * RAD) * Math.cos(lonDeg * RAD);
  const y = Math.cos(latDeg * RAD) * Math.sin(lonDeg * RAD);
  const z = Math.sin(latDeg * RAD);
  return [x, y * Math.cos(eps) - z * Math.sin(eps), y * Math.sin(eps) + z * Math.cos(eps)];
}

/** Standard north-up moon with the sun on the right or left (used when no place or time is known). */
export function flatFrame(illumination: number, waxing: boolean): MoonFrame {
  const k = Math.min(1, Math.max(0, illumination));
  const cosI = 2 * k - 1;
  const sinI = Math.sqrt(Math.max(0, 1 - cosI * cosI));
  return {
    sel: [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    sun: [(waxing ? 1 : -1) * sinI, 0, cosI],
  };
}

/** The moon as seen from a place on Earth at one moment (epoch seconds). */
export function moonFrame(epochSeconds: number, latitude: number, longitude: number): MoonFrame {
  const d = epochSeconds / 86400 + 2440587.5 - 2451545.0;
  const eps = (23.4392911 - 0.0000004 * d) * RAD;
  const { lambda, beta } = moonEclipticDeg(epochSeconds);

  // Optical libration (Meeus ch. 53): which lunar longitude and latitude face Earth.
  const incl = 1.54242 * RAD;
  const node = wrap360(125.0445479 - 0.05295377 * d);
  const F = wrap360(93.272095 + 13.22935024 * d);
  const W = (lambda - node) * RAD;
  const b = beta * RAD;
  const A = Math.atan2(Math.sin(W) * Math.cos(b) * Math.cos(incl) - Math.sin(b) * Math.sin(incl), Math.cos(W) * Math.cos(b));
  const lPrime = A - F * RAD;

  // Directions in equatorial coordinates.
  const M = eclToEq(lambda, beta, eps);
  const E: Vec = scale(M, -1); // from the moon toward Earth
  const pole = eclToEq(node + 90, 90 - 1.54242, eps);

  // Lunar axes: Z north pole, X prime meridian, Y east.
  const eHor = norm(sub(E, scale(pole, dot(E, pole))));
  const zCrossE = cross(pole, eHor);
  const X = norm(sub(scale(eHor, Math.cos(lPrime)), scale(zCrossE, Math.sin(lPrime))));
  const Y = cross(pole, X);

  // Sun direction (low-precision solar longitude).
  const g = (357.528 + 0.9856003 * d) * RAD;
  const lSun = 280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
  const S = eclToEq(lSun, 0, eps);

  // Screen frame for the observer: up toward the zenith.
  const lst = (gmstDegrees(epochSeconds) + longitude) * RAD;
  const lat = latitude * RAD;
  const zen: Vec = [Math.cos(lat) * Math.cos(lst), Math.cos(lat) * Math.sin(lst), Math.sin(lat)];
  const up = norm(sub(zen, scale(M, dot(zen, M))));
  const right = cross(M, up);
  const toViewer = scale(M, -1);
  const toScreen = (v: Vec): Vec => [dot(v, right), dot(v, up), dot(v, toViewer)];

  return { sel: [toScreen(X), toScreen(Y), toScreen(pole)], sun: toScreen(S) };
}
