import type { MoonFrame } from './moonView';

/*
 * Draws the moon from real maps: NASA LRO Camera colour mosaic (brightness) and
 * the LOLA elevation map (relief), both public domain from NASA's Scientific
 * Visualization Studio (svs.gsfc.nasa.gov/4720). Pure maths: no DOM here.
 */

export interface MoonTextures {
  /** Brightness map, equirectangular, one byte per pixel. */
  alb: Uint8ClampedArray;
  albW: number;
  albH: number;
  /** Elevation map, equirectangular, one byte per pixel. */
  hgt: Uint8ClampedArray;
  hgtW: number;
  hgtH: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function sample(map: Uint8ClampedArray, w: number, h: number, lon: number, lat: number): number {
  let fx = (lon / (2 * Math.PI) + 0.5) * w - 0.5;
  const fy = clamp((0.5 - lat / Math.PI) * h - 0.5, 0, h - 1.001);
  fx = ((fx % w) + w) % w;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % w;
  const tx = fx - x0;
  const ty = fy - y0;
  const a = map[y0 * w + x0];
  const b = map[y0 * w + x1];
  const c = map[(y0 + 1) * w + x0];
  const d = map[(y0 + 1) * w + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/** RGBA pixels (res × res) of the moon for one frame. */
export function renderMoon(res: number, frame: MoonFrame, tex: MoonTextures | null): Uint8ClampedArray {
  const out = new Uint8ClampedArray(res * res * 4);
  const [X, Y, Z] = frame.sel;
  const sun = frame.sun;
  // Relief strength: elevation range of the map is about 20 km on a 1737 km radius.
  const slopeScale = (20 / 1737 / 255) * 3.2;

  for (let py = 0; py < res; py += 1) {
    for (let px = 0; px < res; px += 1) {
      const x = ((px + 0.5) / res) * 2 - 1;
      const y = -(((py + 0.5) / res) * 2 - 1);
      const r2 = x * x + y * y;
      if (r2 >= 1.03) continue;
      const r = Math.sqrt(r2);
      const alpha = clamp((1 - r) * res * 0.5, 0, 1);
      if (alpha <= 0) continue;
      const z = Math.sqrt(Math.max(0, 1 - Math.min(r2, 1)));
      const o = (py * res + px) * 4;

      // Surface point in lunar coordinates.
      const sx = X[0] * x + X[1] * y + X[2] * z;
      const sy = Y[0] * x + Y[1] * y + Y[2] * z;
      const sz = Z[0] * x + Z[1] * y + Z[2] * z;
      const lat = Math.asin(clamp(sz, -1, 1));
      const lon = Math.atan2(sy, sx);

      let g = 0.62;
      let nx = x;
      let ny = y;
      let nz = z;
      if (tex) {
        g = sample(tex.alb, tex.albW, tex.albH, lon, lat) / 255;
        // Relief: tilt the surface normal by the local slope.
        const dl = (2 * Math.PI) / tex.hgtW;
        const cl = Math.max(0.25, Math.cos(lat));
        const hE = sample(tex.hgt, tex.hgtW, tex.hgtH, lon + dl, lat) - sample(tex.hgt, tex.hgtW, tex.hgtH, lon - dl, lat);
        const hN = sample(tex.hgt, tex.hgtW, tex.hgtH, lon, lat + dl) - sample(tex.hgt, tex.hgtW, tex.hgtH, lon, lat - dl);
        const slopeE = (hE / (2 * dl * cl)) * slopeScale;
        const slopeN = (hN / (2 * dl)) * slopeScale;
        // East and north tangents in lunar coordinates, then into screen coordinates.
        const eSel: [number, number, number] = [-Math.sin(lon), Math.cos(lon), 0];
        const nSel: [number, number, number] = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
        const toScreen = (v: [number, number, number]): [number, number, number] => [
          X[0] * v[0] + Y[0] * v[1] + Z[0] * v[2],
          X[1] * v[0] + Y[1] * v[1] + Z[1] * v[2],
          X[2] * v[0] + Y[2] * v[1] + Z[2] * v[2],
        ];
        const eS = toScreen(eSel);
        const nS = toScreen(nSel);
        // Fade the relief out at the very edge, where the map is stretched.
        const fade = clamp(z / 0.3, 0, 1);
        nx = x - fade * (slopeE * eS[0] + slopeN * nS[0]);
        ny = y - fade * (slopeE * eS[1] + slopeN * nS[1]);
        nz = z - fade * (slopeE * eS[2] + slopeN * nS[2]);
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
      }

      const alb = clamp(0.04 + g * 1.0, 0, 1.2);
      const l = nx * sun[0] + ny * sun[1] + nz * sun[2];
      let v = 0;
      if (l > 0) {
        // Lommel-Seeliger: flat at full moon, relief grows toward the terminator.
        const lit = (2 * l) / (l + Math.max(nz, 0.12));
        v = alb * Math.min(lit, 1.3) * clamp(l / 0.06, 0, 1) * 1.08;
      }
      const earth = 0.03 * alb * (1 - clamp(v * 3, 0, 1));
      const lum = Math.min(1, v * (1 - 0.06 * r2 * r2));
      out[o] = (lum + earth * 0.8) * 255;
      out[o + 1] = (lum * 0.975 + earth * 0.9) * 255;
      out[o + 2] = (lum * 0.935 + earth * 1.1) * 255;
      out[o + 3] = alpha * 255;
    }
  }
  return out;
}
