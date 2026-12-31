// Photo-style night sky renderer for the Milky Way planner.
// The galaxy is a real photograph of the Milky Way (ESO/S. Brunier, CC BY 4.0) in galactic coordinates,
// with a drawn fallback (bulge, disc, Great Rift dust lanes, star clouds) if the photo cannot load. Each screen pixel is turned back into a direction in the
// sky, so the band always has the right shape and tilt for the place and time. 
import galaxyPhotoUrl from '../assets/milkyway/galaxy-photo.webp';
import { equatorialAltAz, galacticAltAz, sunAltitude } from './milkyWay';

const RAD = Math.PI / 180;
type V3 = [number, number, number];

export type SkyGlow = 'Excellent' | 'Dark' | 'Fair' | 'Bright' | 'City sky' | null;

export interface SkyMoon {
  altitude: number;
  azimuth: number;
  /** Percent lit, 0 to 100. */
  lit: number;
}

export interface SkyParams {
  epoch: number;
  lat: number;
  lon: number;
  /** Compass bearing at the middle of the picture. */
  facing: number;
  /** Height above the horizon at the middle of the picture. */
  pitch: number;
  glow: SkyGlow;
  moon: SkyMoon | null;
}

const vec = (alt: number, az: number): V3 => {
  const c = Math.cos(alt * RAD);
  return [c * Math.cos(az * RAD), c * Math.sin(az * RAD), Math.sin(alt * RAD)];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Stereographic view (like a wide-angle lens). Shared by the pixels and the labels drawn on top. */
export function makeProjector(w: number, h: number, facing: number, pitch: number, halfFov = 55) {
  const k = w / 2 / (2 * Math.tan((halfFov * RAD) / 2));
  const F = vec(pitch, facing);
  const R = vec(0, facing + 90);
  const U = vec(pitch + 90, facing);
  const toXY = (az: number, alt: number) => {
    const v = vec(alt, az);
    const d = dot(v, F);
    if (d < -0.9) return { x: -999, y: -999, ok: false };
    const s = (2 * k) / (1 + d);
    const x = w / 2 + s * dot(v, R);
    const y = h / 2 - s * dot(v, U);
    return { x, y, ok: x > -20 && x < w + 20 && y > -20 && y < h + 20 };
  };
  /** Pixels per degree around a point (for drawing a camera frame). */
  const scaleAt = (az: number, alt: number) => {
    const a = toXY(az, alt);
    const b = toXY(az, alt + 1);
    return Math.hypot(a.x - b.x, a.y - b.y) || k * 0.0175;
  };
  return { k, F, R, U, toXY, scaleAt, w, h };
}

// ---------- noise ----------
const hash2 = (x: number, y: number, s = 0): number => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const smooth = (t: number) => t * t * (3 - 2 * t);
const vnoise = (x: number, y: number, s: number): number => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash2(xi, yi, s);
  const b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s);
  const d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
};
const fbm = (x: number, y: number, s: number): number => {
  let v = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < 4; i += 1) {
    v += amp * vnoise(x * f, y * f, s + i * 17);
    f *= 2.07;
    amp *= 0.5;
  }
  return v / 0.9375;
};
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const gauss2 = (dl: number, db: number, sl: number, sb: number) => Math.exp(-(dl * dl) / (2 * sl * sl) - (db * db) / (2 * sb * sb));

// ---------- the galaxy texture (built once) ----------
const TW = 2160; // 1/6 degree per texel in longitude
const TH = 540; // 1/6 degree per texel in latitude, -45 to +45
const TB = 45;
let texture: Float32Array | null = null;
let texW = TW;
let texH = TH;

// The real Milky Way: ESO/S. Brunier all-sky panorama (CC BY 4.0), cut to +/-45 degrees of galactic latitude,
// 10 texels per degree, stored in the same order as the texture (longitude -180..180 left to right, latitude -45..45 top to bottom).
let photoPromise: Promise<void> | null = null;
export const PHOTO_GAIN = 2.6;
export function loadGalaxyPhoto(): Promise<void> {
  if (photoPromise) return photoPromise;
  photoPromise = new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) throw new Error('no canvas');
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, c.width, c.height).data;
        const lut = new Float32Array(256);
        for (let i = 0; i < 256; i += 1) lut[i] = (i / 255) ** 2.2 * PHOTO_GAIN;
        const out = new Float32Array(c.width * c.height * 3);
        for (let i = 0, n = c.width * c.height; i < n; i += 1) {
          out[i * 3] = lut[px[i * 4]];
          out[i * 3 + 1] = lut[px[i * 4 + 1]];
          out[i * 3 + 2] = lut[px[i * 4 + 2]];
        }
        texture = out;
        texW = c.width;
        texH = c.height;
      } catch {
        /* keep the drawn galaxy */
      }
      resolve();
    };
    img.onerror = () => resolve();
    img.src = galaxyPhotoUrl;
  });
  return photoPromise;
}

function buildTexture(): Float32Array {
  const tex = new Float32Array(TW * TH * 3);
  for (let j = 0; j < TH; j += 1) {
    const b = -TB + ((j + 0.5) / TH) * 2 * TB;
    for (let i = 0; i < TW; i += 1) {
      const l = -180 + ((i + 0.5) / TW) * 360;
      const al = Math.abs(l);
      const wob = 0.55 * Math.sin(l * 0.09) + 0.3 * Math.sin(l * 0.23 + 1);
      const bb = b - wob;
      const sig = 2.5 + 2.2 * Math.exp(-((al / 38) ** 2));
      const disc = Math.exp(-(bb * bb) / (2 * sig * sig)) * (0.17 + 0.5 * Math.exp(-((al / 75) ** 2)));
      const bulgeA = 2.1 * gauss2(l, b, 7, 4.2);
      const bulgeB = 0.6 * gauss2(l, b, 18, 8);
      const clouds =
        0.38 * gauss2(l - 25, b, 5, 3) + // Scutum star cloud
        0.3 * gauss2(l - 78, b, 9, 3.6) + // Cygnus
        0.32 * gauss2(l + 78, b, 8, 3.4) + // Carina
        0.2 * gauss2(l - 50, b, 6, 3); // Aquila
      const n1 = fbm(l * 0.35 + 11, b * 0.55 + 7, 3);
      const n2 = fbm(l * 1.1 + 50, b * 1.4 + 20, 9);
      const n3 = fbm(l * 2.6 + 5, b * 3.2 + 90, 21);
      const n4 = fbm(l * 7 + 40, b * 8 + 13, 63); // fine dust threads
      const rs = 0.95 * sstep(-40, -5, l) * (1 - sstep(65, 100, l)) + 0.25;
      const rc = 1.7 + 2.4 * (n1 - 0.5) + 0.5 * Math.sin(l * 0.12);
      const rw = 2.1 + 1.8 * n2;
      const rift = Math.min(0.82, rs * Math.exp(-((b - rc) ** 2) / (2 * rw * rw)) * (0.3 + 0.85 * n2 + 0.5 * n3 + 0.55 * (n4 - 0.5)));
      const mott = sstep(0.45, 0.8, n2) * 0.6 * Math.exp(-(b * b) / 50) * (0.35 + 0.65 * Math.exp(-((l / 70) ** 2)));
      const pipe = 0.8 * gauss2(l - 0.5, b - 4.8, 3, 2.6) + 0.55 * gauss2(l + 6, b - 6, 4, 2.4);
      const T = (1 - rift) * (1 - mott) * (1 - Math.min(0.9, pipe));
      const speck = 0.84 + 0.18 * hash2(i, j, 5) + 0.3 * (n4 - 0.5) + 0.15 * (n3 - 0.5);
      const L = (disc + bulgeA + bulgeB + clouds) * T * speck;
      const warm = Math.min(1, Math.max(0, (bulgeA + bulgeB * 0.6) / (disc + bulgeA + bulgeB + 0.02))) ** 0.8;
      // Colour of the starlight: blue-white, teal and violet patches in the arms, golden core.
      const hue = fbm(l * 0.5 + 30, b * 0.8 + 2, 55);
      const blueK = 0.1 * disc * (0.5 + hue);
      const violet = sstep(0.5, 0.72, hue);
      const teal = sstep(0.42, 0.25, hue);
      const cool: V3 = [0.6 + 0.2 * violet - 0.05 * teal, 0.76 - 0.1 * violet + 0.14 * teal, 1 - 0.02 * teal];
      const core: V3 = [1, 0.74 + 0.04 * hue, 0.34];
      let rr = (cool[0] + (core[0] - cool[0]) * warm) * L;
      let gg = (cool[1] + (core[1] - cool[1]) * warm) * L;
      let bbv = (cool[2] + (core[2] - cool[2]) * warm) * L;
      bbv += blueK * (1 - warm) * T;
      gg += blueK * 0.35 * (1 - warm) * T;
      // Dust lanes glow rust-orange where the core lights their edges, and are brown rather than black.
      const rustK = rift * (1 - rift) * 4 * (bulgeA * 0.9 + bulgeB + disc * 0.5 + 0.03);
      rr += rustK * 0.5;
      gg += rustK * 0.2;
      bbv += rustK * 0.05;
      // Glowing gas (hydrogen-alpha red and pink, oxygen teal, reflection-nebula blue).
      const fil = 0.35 + 1.1 * fbm(l * 1.9 + 3, b * 2.3 + 8, 33) * (0.6 + 0.8 * fbm(l * 5 + 9, b * 5.5 + 2, 41));
      const gasK = 0.4 + 0.6 * T;
      const addGas = (l0: number, b0: number, sl: number, sb: number, amp: number, c: V3) => {
        const g = gauss2(l - l0, b - b0, sl, sb) * amp * fil * gasK;
        if (g < 1e-4) return;
        rr += g * c[0];
        gg += g * c[1];
        bbv += g * c[2];
      };
      const HA: V3 = [1, 0.16, 0.26];
      const PINK: V3 = [1, 0.3, 0.55];
      const OIII: V3 = [0.1, 0.72, 0.85];
      const BLUE: V3 = [0.22, 0.45, 1];
      const GOLD: V3 = [1, 0.62, 0.2];
      // Wide band of red hydrogen glow through the inner galaxy and along the plane.
      addGas(0, 0, 45, 2.2, 0.07, HA);
      addGas(-70, -0.5, 16, 2.4, 0.09, HA); // Gum / Vela side
      addGas(70, 0, 14, 2.4, 0.09, HA); // Cygnus side
      // Sagittarius and Scorpius.
      addGas(6, -1.2, 1.2, 1.0, 1.3, HA); // Lagoon M8
      addGas(7, -0.3, 0.7, 0.6, 1.0, PINK); // Trifid M20
      addGas(7.5, 1.6, 1.3, 1.1, 0.5, BLUE); // Trifid reflection, blue
      addGas(15.1, -0.7, 1.1, 0.9, 1.0, PINK); // Omega M17
      addGas(17, 0.8, 1.3, 1.1, 0.8, HA); // Eagle M16
      addGas(-9.4, 0.7, 1.6, 1.2, 0.9, HA); // Cat's Paw NGC 6334
      addGas(-5, -2.5, 2.2, 1.5, 0.3, PINK); // Sagittarius star-forming
      addGas(-0.3, 17, 3.4, 2.4, 0.4, GOLD); // Rho Ophiuchi, golden
      addGas(-1.5, 16, 2.4, 1.8, 0.55, BLUE); // Rho Ophiuchi, blue reflection
      addGas(2, 19, 2, 1.4, 0.55, HA);
      addGas(-6.5, 15.5, 1.6, 1.2, 0.5, HA); // Antares region
      addGas(-3, 11, 3.5, 2, 0.5, BLUE); // Blue Horse Head
      // Carina and the southern Milky Way.
      addGas(-72.5, -0.6, 1.8, 1.2, 1.3, PINK); // Carina Nebula
      addGas(-71, -1.6, 1.0, 0.8, 0.6, OIII);
      addGas(-78, 1.5, 4, 2.2, 0.4, HA);
      addGas(-80, -33, 5, 4, 0.5, BLUE); // Large Magellanic Cloud
      // Cygnus and the north.
      addGas(85.5, -0.5, 3.2, 2.4, 1.0, HA); // North America
      addGas(79.5, 1.5, 3.5, 2.5, 0.7, PINK); // Gamma Cygni
      addGas(74.5, -8.5, 2.2, 1.8, 0.22, OIII); // Veil
      addGas(-154, -2, 3, 2.6, 0.6, HA); // Rosette
      addGas(-155, -16, 8, 6, 0.28, HA); // Orion / Barnard's Loop
      addGas(-146, -9, 2, 2, 0.4, BLUE); // Orion reflection
      const red = Math.min(1, rift * 0.9 + mott * 0.5);
      gg *= 1 - 0.14 * red;
      bbv *= 1 - 0.38 * red;
      const o = (j * TW + i) * 3;
      tex[o] = rr;
      tex[o + 1] = gg;
      tex[o + 2] = bbv;
    }
  }
  // Unsharp mask: brings out the dust lanes and star-cloud edges without adding noise.
  const src = tex.slice();
  const at = (x: number, y: number, c: number) => src[(Math.min(TH - 1, Math.max(0, y)) * TW + ((x + TW) % TW)) * 3 + c];
  for (let j = 0; j < TH; j += 1) {
    for (let i = 0; i < TW; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        const blur = (at(i - 1, j - 1, c) + at(i, j - 1, c) * 2 + at(i + 1, j - 1, c) + at(i - 1, j, c) * 2 + at(i, j, c) * 4 + at(i + 1, j, c) * 2 + at(i - 1, j + 1, c) + at(i, j + 1, c) * 2 + at(i + 1, j + 1, c)) / 16;
        const o = (j * TW + i) * 3 + c;
        tex[o] = Math.max(0, src[o] + 0.9 * (src[o] - blur));
      }
    }
  }
  return tex;
}

function sampleTexture(tex: Float32Array, l: number, b: number, out: V3) {
  if (b <= -TB + 0.2 || b >= TB - 0.2) {
    out[0] = out[1] = out[2] = 0;
    return;
  }
  const fx = ((l + 180) / 360) * texW - 0.5;
  const fy = ((b + TB) / (2 * TB)) * texH - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = ((x0 % texW) + texW) % texW;
  const xb = (xa + 1) % texW;
  const ya = Math.max(0, y0);
  const yb = Math.min(texH - 1, y0 + 1);
  for (let c = 0; c < 3; c += 1) {
    const a = tex[(ya * texW + xa) * 3 + c];
    const bq = tex[(ya * texW + xb) * 3 + c];
    const cq = tex[(yb * texW + xa) * 3 + c];
    const dq = tex[(yb * texW + xb) * 3 + c];
    out[c] = a + (bq - a) * tx + (cq - a) * ty + (a - bq - cq + dq) * tx * ty;
  }
}

// ---------- stars ----------
interface Star {
  l: number;
  b: number;
  pv: number;
  sigma: number;
  c: V3;
}
let fieldStars: Star[] | null = null;

const STAR_COLOURS: V3[] = [
  [0.78, 0.86, 1],
  [0.9, 0.94, 1],
  [1, 1, 1],
  [1, 0.96, 0.86],
  [1, 0.88, 0.7],
  [1, 0.76, 0.58],
];

function makeStars(): Star[] {
  let s = 90210;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gaussian = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const out: Star[] = [];
  const a = 0.69;
  for (let i = 0; i < 7500; i += 1) {
    const l = rnd() * 360 - 180;
    let b = rnd() < 0.62 ? gaussian() * 9 : (Math.asin(rnd() * 2 - 1) / RAD);
    b = Math.max(-89, Math.min(89, b));
    const m = 2.6 + Math.log(1 + rnd() * (Math.exp(a * 3.7) - 1)) / a;
    const pv = Math.min(1, 0.95 * 10 ** (-0.28 * (m - 2)));
    out.push({ l, b, pv, sigma: Math.max(0.36, 0.46 + 0.14 * (5 - m)), c: STAR_COLOURS[Math.floor(rnd() * STAR_COLOURS.length)] });
  }
  return out;
}

// Bright named stars: right ascension, declination (degrees), brightness 0..1, colour.
const BRIGHT: Array<{ ra: number; dec: number; pv: number; c: V3 }> = [
  { ra: 247.352, dec: -26.432, pv: 1, c: [1, 0.62, 0.45] }, // Antares
  { ra: 279.235, dec: 38.784, pv: 1, c: [0.85, 0.92, 1] }, // Vega
  { ra: 297.696, dec: 8.868, pv: 0.95, c: [1, 1, 1] }, // Altair
  { ra: 310.358, dec: 45.28, pv: 0.85, c: [0.9, 0.95, 1] }, // Deneb
  { ra: 213.915, dec: 19.182, pv: 1, c: [1, 0.78, 0.55] }, // Arcturus
  { ra: 201.298, dec: -11.161, pv: 0.9, c: [0.75, 0.85, 1] }, // Spica
  { ra: 344.413, dec: -29.622, pv: 0.8, c: [1, 1, 1] }, // Fomalhaut
  { ra: 101.287, dec: -16.716, pv: 1, c: [0.9, 0.95, 1] }, // Sirius
  { ra: 95.988, dec: -52.696, pv: 0.95, c: [1, 1, 0.92] }, // Canopus
  { ra: 219.9, dec: -60.834, pv: 1, c: [1, 0.95, 0.85] }, // Alpha Centauri
  { ra: 78.634, dec: -8.202, pv: 0.9, c: [0.75, 0.85, 1] }, // Rigel
  { ra: 88.793, dec: 7.407, pv: 0.9, c: [1, 0.7, 0.5] }, // Betelgeuse
  { ra: 79.172, dec: 45.998, pv: 0.9, c: [1, 0.95, 0.8] }, // Capella
  { ra: 37.955, dec: 89.264, pv: 0.7, c: [1, 1, 0.9] }, // Polaris
  { ra: 263.402, dec: -37.104, pv: 0.75, c: [0.75, 0.85, 1] }, // Shaula
  { ra: 264.33, dec: -43, pv: 0.7, c: [1, 0.9, 0.8] }, // Sargas
  { ra: 276.043, dec: -34.385, pv: 0.7, c: [1, 1, 0.95] }, // Kaus Australis
  { ra: 283.816, dec: -26.297, pv: 0.65, c: [1, 0.9, 0.8] }, // Nunki
  { ra: 233.672, dec: -41.167, pv: 0.55, c: [0.9, 0.95, 1] }, // Lupus
  { ra: 187.791, dec: -57.113, pv: 0.9, c: [0.8, 0.88, 1] }, // Acrux
  { ra: 191.93, dec: -59.689, pv: 0.8, c: [0.8, 0.88, 1] }, // Mimosa
];

const GLOW_FRAC: Record<string, number> = { Excellent: 0, Dark: 0.1, Fair: 0.28, Bright: 0.58, 'City sky': 0.92 };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Ridge line of the hills in degrees above the horizon, for a compass bearing. */
export function ridgeAt(az: number): number {
  const hill = 1.1 + 1.1 * Math.sin(az * 0.31 + 1) + 0.75 * Math.sin(az * 0.93 + 2) + 0.35 * Math.sin(az * 2.7);
  const forestZone = clamp01(Math.sin(az * 0.17 + 0.6) * 1.6);
  const x = az * 1.9;
  const tooth = Math.max(0, 1 - Math.abs(x - Math.floor(x) - 0.5) * 2.4) * (0.35 + 0.65 * hash2(Math.floor(x), 3, 8));
  return Math.max(0.3, hill) + forestZone * tooth * 1.25;
}

/**
 * Renders the sky into an RGBA buffer (width*height*4). `res` is the pixel density relative to the
 * CSS size used by makeProjector, so the labels and the picture line up.
 */
export function renderSkyPixels(p: SkyParams, w: number, h: number): Uint8ClampedArray {
  if (!texture) texture = buildTexture();
  if (!fieldStars) fieldStars = makeStars();
  const tex = texture;
  const proj = makeProjector(w, h, p.facing, p.pitch);
  const { k, F, R, U } = proj;
  const px = new Uint8ClampedArray(w * h * 4);

  const gC = galacticAltAz(0, 0, p.epoch, p.lat, p.lon);
  const C = vec(gC.altitude, gC.azimuth);
  const gE = galacticAltAz(90, 0, p.epoch, p.lat, p.lon);
  const E = vec(gE.altitude, gE.azimuth);
  const gP = galacticAltAz(0, 90, p.epoch, p.lat, p.lon);
  const P = vec(gP.altitude, gP.azimuth);

  const sun = sunAltitude(p.epoch, p.lat, p.lon);
  const tw = clamp01((sun + 18) / 18); // 0 full night, 1 at sunrise
  const day = clamp01((sun + 2) / 10);
  const gf = p.glow ? (GLOW_FRAC[p.glow] ?? 0.1) : 0.1;
  const galGain = (1 - tw) ** 1.6 * (1 - 0.55 * gf) * (1 - day);
  const moonV = p.moon && p.moon.altitude > -6 ? vec(p.moon.altitude, p.moon.azimuth) : null;
  const moonLit = p.moon ? clamp01(p.moon.lit / 100) : 0;
  const moonWashK = moonV ? moonLit * clamp01((p.moon!.altitude + 6) / 14) : 0;

  const tmp: V3 = [0, 0, 0];
  const inv2k = 1 / (2 * k);
  for (let y = 0; y < h; y += 1) {
    const uy = (h / 2 - y) * inv2k;
    for (let x = 0; x < w; x += 1) {
      const ux = (x - w / 2) * inv2k;
      const r2 = ux * ux + uy * uy;
      const dcos = (1 - r2) / (1 + r2);
      const s = 2 / (1 + r2);
      const vx = dcos * F[0] + s * (ux * R[0] + uy * U[0]);
      const vy = dcos * F[1] + s * (ux * R[1] + uy * U[1]);
      const vz = dcos * F[2] + s * (ux * R[2] + uy * U[2]);
      const alt = Math.asin(Math.max(-1, Math.min(1, vz))) / RAD;
      const az = (Math.atan2(vy, vx) / RAD + 360) % 360;
      const o = (y * w + x) * 4;

      // Sky background.
      const a = Math.max(alt, 0);
      const low = Math.exp(-a / 13);
      let cr = 0.006 + 0.004 * low;
      let cg = 0.012 + 0.016 * low;
      let cb = 0.03 + 0.012 * low;
      // Airglow band just above the horizon.
      cg += 0.013 * low;
      cb += 0.004 * low;
      // Light pollution dome.
      const dome = gf * Math.exp(-a / (15 + 14 * gf));
      cr += dome * 0.3 + gf * 0.018;
      cg += dome * 0.17 + gf * 0.016;
      cb += dome * 0.08 + gf * 0.02;
      // Twilight and daylight.
      const t2 = tw * tw;
      cr += t2 * (0.03 + 0.5 * Math.exp(-a / 17));
      cg += t2 * (0.06 + 0.26 * Math.exp(-a / 17));
      cb += t2 * (0.15 + 0.16 * Math.exp(-a / 17));
      cr += day * 0.2;
      cg += day * 0.45;
      cb += day * 0.95;

      // Moonlight wash.
      let wash = 0;
      if (moonV) {
        const dm = Math.acos(Math.max(-1, Math.min(1, vx * moonV[0] + vy * moonV[1] + vz * moonV[2]))) / RAD;
        wash = moonWashK * (0.5 * Math.exp(-dm / 28) + 0.1);
        cr += wash * 0.26;
        cg += wash * 0.32;
        cb += wash * 0.5;
      }

      // Galaxy.
      if (galGain > 0.002) {
        const b = Math.asin(Math.max(-1, Math.min(1, vx * P[0] + vy * P[1] + vz * P[2]))) / RAD;
        const l = Math.atan2(vx * E[0] + vy * E[1] + vz * E[2], vx * C[0] + vy * C[1] + vz * C[2]) / RAD;
        sampleTexture(tex, l, b, tmp);
        const ext = sstep(-1, 13, alt) ** 0.85;
        const k2 = galGain * ext * (1 - Math.min(0.92, wash * 2.4));
        const redden = Math.exp(-a / 7);
        cr += tmp[0] * k2;
        cg += tmp[1] * k2 * (1 - 0.18 * redden);
        cb += tmp[2] * k2 * (1 - 0.42 * redden);
      }

      // Tone map and gamma, with a little film grain and vignette.
      const vig = 1 - 0.28 * (r2 / 0.5) ** 1.5 * 0.5;
      const grain = (hash2(x, y, 31) - 0.5) * 0.012;
      let rr = (1 - Math.exp(-1.35 * cr)) ** 0.56 * vig + grain;
      let gg = (1 - Math.exp(-1.35 * cg)) ** 0.56 * vig + grain;
      let bb = (1 - Math.exp(-1.35 * cb)) ** 0.56 * vig + grain;

      // Hills and trees.
      const ridge = ridgeAt(az);
      const edge = clamp01((ridge - alt) / 0.35 + 0.5);
      if (edge > 0) {
        const rim = Math.exp(-Math.max(0, ridge - alt) / 0.6) * 0.5;
        const gr = 0.012 + 0.012 * gf + rim * (0.06 + 0.1 * tw + 0.08 * gf) + 0.03 * day;
        const gg2 = 0.014 + 0.009 * gf + rim * (0.07 + 0.1 * tw) + 0.035 * day;
        const gb = 0.022 + 0.005 * gf + rim * (0.1 + 0.1 * tw) + 0.045 * day;
        rr += (gr - rr) * edge;
        gg += (gg2 - gg) * edge;
        bb += (gb - bb) * edge;
      }
      px[o] = rr * 255;
      px[o + 1] = gg * 255;
      px[o + 2] = bb * 255;
      px[o + 3] = 255;
    }
  }

  // Sharpen the picture a little so the dust lanes and nebulae read crisp, not soft.
  {
    const base = px.slice();
    const amt = 0.85;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const bl = (base[o + c - 4] + base[o + c + 4] + base[o + c - w * 4] + base[o + c + w * 4]) * 0.125 + base[o + c] * 0.5;
          px[o + c] = base[o + c] + amt * (base[o + c] - bl);
        }
      }
    }
  }

  // Stars (added on top, hidden by the hills, dimmed by twilight and moonlight).
  const starFade = (1 - tw) ** 2 * (1 - day) * (1 - 0.35 * gf);
  const splat = (alt: number, az: number, pv: number, sigma: number, c: V3, halo: boolean) => {
    if (starFade < 0.02 || alt < ridgeAt(az) + 0.2) return;
    const q = proj.toXY(az, alt);
    if (!q.ok) return;
    let amp = pv * starFade;
    if (moonV) {
      const d = Math.acos(Math.max(-1, Math.min(1, dot(vec(alt, az), moonV)))) / RAD;
      amp *= 1 - Math.min(0.85, moonWashK * (0.9 * Math.exp(-d / 30) + 0.25));
    }
    amp *= Math.min(1, 0.4 + alt / 10);
    const sg = sigma * (w / 340);
    const reach = Math.ceil(sg * 3 + (halo ? 5 : 0));
    const x0 = Math.round(q.x);
    const y0 = Math.round(q.y);
    for (let yy = y0 - reach; yy <= y0 + reach; yy += 1) {
      if (yy < 0 || yy >= h) continue;
      for (let xx = x0 - reach; xx <= x0 + reach; xx += 1) {
        if (xx < 0 || xx >= w) continue;
        const d2 = (xx - q.x) ** 2 + (yy - q.y) ** 2;
        let v = amp * Math.exp(-d2 / (2 * sg * sg));
        if (halo) v += amp * 0.12 * Math.exp(-d2 / (2 * (sg * 3.2) ** 2));
        if (v < 0.004) continue;
        const o = (yy * w + xx) * 4;
        px[o] = px[o] + v * c[0] * 255;
        px[o + 1] = px[o + 1] + v * c[1] * 255;
        px[o + 2] = px[o + 2] + v * c[2] * 255;
      }
    }
  };
  if (starFade >= 0.02) {
    for (const s of fieldStars) {
      const v = [Math.cos(s.b * RAD) * Math.cos(s.l * RAD), Math.cos(s.b * RAD) * Math.sin(s.l * RAD), Math.sin(s.b * RAD)];
      const hx = v[0] * C[0] + v[1] * E[0] + v[2] * P[0];
      const hy = v[0] * C[1] + v[1] * E[1] + v[2] * P[1];
      const hz = v[0] * C[2] + v[1] * E[2] + v[2] * P[2];
      const alt = Math.asin(Math.max(-1, Math.min(1, hz))) / RAD;
      if (alt < 0) continue;
      const az = (Math.atan2(hy, hx) / RAD + 360) % 360;
      splat(alt, az, s.pv * 0.55, s.sigma, s.c, s.pv > 0.8);
    }
    for (const s of BRIGHT) {
      const q = equatorialAltAz(s.ra, s.dec, p.epoch, p.lat, p.lon);
      if (q.altitude > 0) splat(q.altitude, q.azimuth, s.pv, 0.85, s.c, true);
    }
  }

  // Moon.
  if (p.moon && p.moon.altitude > 0 && moonLit > 0.01) {
    const q = proj.toXY(p.moon.azimuth, p.moon.altitude);
    if (q.ok) {
      const sc = w / 340;
      const rad = 5.5 * sc;
      const halo = 34 * sc;
      const reach = Math.ceil(halo * 3.2);
      const x0 = Math.round(q.x);
      const y0 = Math.round(q.y);
      for (let yy = y0 - reach; yy <= y0 + reach; yy += 1) {
        if (yy < 0 || yy >= h) continue;
        for (let xx = x0 - reach; xx <= x0 + reach; xx += 1) {
          if (xx < 0 || xx >= w) continue;
          const d = Math.hypot(xx - q.x, yy - q.y);
          const disc = clamp01((rad - d) / 1.2 + 0.5) * (0.35 + 0.65 * moonLit);
          const glow = moonLit * (0.26 * Math.exp(-((d / halo) ** 1.2)) + 0.12 * Math.exp(-d / (halo * 0.3))) * (1 - sstep(halo * 2.2, halo * 3.2, d));
          const v = Math.min(1, disc + glow);
          const o = (yy * w + xx) * 4;
          px[o] = px[o] + v * 255 * 0.93;
          px[o + 1] = px[o + 1] + v * 255 * 0.96;
          px[o + 2] = px[o + 2] + v * 255;
        }
      }
    }
  }
  return px;
}

/** Paints the sky into a canvas. `cssW`/`cssH` are the labels' coordinate space; `res` is the pixel density. */
export function drawSky(canvas: HTMLCanvasElement, p: SkyParams, cssW: number, cssH: number, res: number) {
  const w = Math.round(cssW * res);
  const h = Math.round(cssH * res);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return;
  const data = renderSkyPixels(p, w, h);
  g.putImageData(new ImageData(data as unknown as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
}
