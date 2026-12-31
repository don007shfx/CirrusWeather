import { useEffect, useMemo, useRef } from 'react';
import { directionWord } from '../lib/milkyWay';
import { drawSky, loadGalaxyPhoto, makeProjector, type SkyGlow, type SkyMoon } from '../lib/skyRender';

const W = 340;
const H = 300;
const RAD = Math.PI / 180;

type V = [number, number, number];
const vec = (alt: number, az: number): V => [Math.cos(alt * RAD) * Math.sin(az * RAD), Math.cos(alt * RAD) * Math.cos(az * RAD), Math.sin(alt * RAD)];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const toAltAz = (p: V) => ({ alt: Math.asin(Math.max(-1, Math.min(1, p[2]))) / RAD, az: ((Math.atan2(p[0], p[1]) / RAD) + 360) % 360 });

interface Streak {
  t0: number;
  dur: number;
  theta0: number;
  len: number;
  phi: number;
  mag: number;
  warm: number;
  train: number;
}

interface Props {
  epoch: number;
  lat: number;
  lon: number;
  radiantAlt: number;
  radiantAz: number;
  /** Meteors per hour that this sky would show. */
  rate: number;
  speed: number;
  bright: number;
  glow: SkyGlow;
  moon: SkyMoon | null;
  label: string;
  showName: string;
}

/** The sky facing the radiant, with meteors that streak away from it along real great circles. */
export function MeteorSky({ epoch, lat, lon, radiantAlt, radiantAz, rate, speed, bright, glow, moon, label, showName }: Props) {
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const facing = radiantAz;
  const pitch = radiantAlt > 12 ? Math.min(55, Math.max(30, radiantAlt * 0.7 + 14)) : 38;
  const proj = useMemo(() => makeProjector(W, H, facing, pitch), [facing, pitch]);

  useEffect(() => {
    const canvas = base.current;
    if (!canvas) return undefined;
    let dead = false;
    let id = 0;
    loadGalaxyPhoto().then(() => {
      if (dead) return;
      id = requestAnimationFrame(() => drawSky(canvas, { epoch, lat, lon, facing, pitch, glow, moon }, W, H, Math.min(3, Math.max(2, window.devicePixelRatio || 2))));
    });
    return () => { dead = true; cancelAnimationFrame(id); };
  }, [epoch, lat, lon, facing, pitch, glow, moon]);

  useEffect(() => {
    const canvas = over.current;
    if (!canvas) return undefined;
    const res = Math.min(3, Math.max(1.5, window.devicePixelRatio || 2));
    canvas.width = Math.round(W * res);
    canvas.height = Math.round(H * res);
    const g = canvas.getContext('2d');
    if (!g) return undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const r0 = vec(radiantAlt, radiantAz);
    const ax: V = Math.abs(r0[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1];
    const e1 = norm([ax[0] - dot(ax, r0) * r0[0], ax[1] - dot(ax, r0) * r0[1], ax[2] - dot(ax, r0) * r0[2]]);
    const e2 = cross(r0, e1);
    // Meteors per second on screen: a little faster than real life so the shower is easy to see.
    const perSec = rate <= 0 ? 0.06 : Math.min(3.2, 0.12 + rate / 28);
    const fast = Math.min(1.6, Math.max(0.6, speed / 45));
    const streaks: Streak[] = [];
    let raf = 0;
    let last = performance.now();
    let carry = 0;

    const spawn = (now: number, mag?: number) => {
      const m = mag ?? (Math.random() < bright ? 0.65 + Math.random() * 0.35 : 0.2 + Math.random() * 0.45);
      streaks.push({
        t0: now,
        dur: (0.28 + Math.random() * 0.6) / fast + m * 0.25,
        theta0: (10 + Math.random() * 62) * RAD,
        len: (6 + Math.random() * 12) * RAD * (0.7 + fast * 0.5) * (0.7 + m * 0.6),
        phi: Math.random() * Math.PI * 2,
        mag: m,
        warm: Math.random(),
        train: m > 0.7 ? 0.7 + Math.random() * 0.9 : 0.12,
      });
    };

    const point = (s: Streak, th: number) => {
      const t: V = [Math.cos(s.phi) * e1[0] + Math.sin(s.phi) * e2[0], Math.cos(s.phi) * e1[1] + Math.sin(s.phi) * e2[1], Math.cos(s.phi) * e1[2] + Math.sin(s.phi) * e2[2]];
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const p: V = [r0[0] * c + t[0] * sn, r0[1] * c + t[1] * sn, r0[2] * c + t[2] * sn];
      const aa = toAltAz(p);
      return { ...proj.toXY(aa.az, aa.alt), alt: aa.alt };
    };

    const frame = (nowMs: number) => {
      const now = nowMs / 1000;
      const dt = Math.min(0.1, (nowMs - last) / 1000);
      last = nowMs;
      if (!reduced) {
        carry += perSec * dt;
        while (carry >= 1) { carry -= 1; spawn(now); }
        if (Math.random() < dt * 0.05) spawn(now, 0.9 + Math.random() * 0.1);
      }
      g.setTransform(res, 0, 0, res, 0, 0);
      g.clearRect(0, 0, W, H);
      g.lineCap = 'round';
      for (let i = streaks.length - 1; i >= 0; i -= 1) {
        const s = streaks[i];
        const u = (now - s.t0) / s.dur;
        const after = Math.max(0, now - s.t0 - s.dur);
        if (u >= 1 && after > s.train) { streaks.splice(i, 1); continue; }
        const uu = Math.min(1, u);
        const head = s.theta0 + s.len * uu;
        const tail = Math.max(s.theta0, head - s.len * 0.55);
        const h = point(s, head);
        const t = point(s, tail);
        if (!h.ok && !t.ok) continue;
        if (h.alt < 0 && t.alt < 0) continue;
        const fade = u < 1 ? Math.sin(Math.PI * Math.min(1, uu * 1.1)) ** 0.6 : 0;
        const col = s.warm > 0.8 ? '255,226,190' : s.warm > 0.55 ? '210,235,255' : '255,255,255';
        if (u < 1) {
          const grad = g.createLinearGradient(t.x, t.y, h.x, h.y);
          grad.addColorStop(0, `rgba(${col},0)`);
          grad.addColorStop(0.7, `rgba(${col},${0.45 * fade * s.mag + 0.1})`);
          grad.addColorStop(1, `rgba(${col},${Math.min(1, fade * (0.5 + s.mag))})`);
          g.strokeStyle = grad;
          g.lineWidth = 0.7 + s.mag * 1.9;
          g.shadowColor = `rgba(${col},0.9)`;
          g.shadowBlur = 2 + s.mag * 9;
          g.beginPath();
          g.moveTo(t.x, t.y);
          g.lineTo(h.x, h.y);
          g.stroke();
          if (s.mag > 0.6) {
            g.shadowBlur = 8 + s.mag * 8;
            g.fillStyle = `rgba(255,255,255,${fade})`;
            g.beginPath();
            g.arc(h.x, h.y, 0.9 + s.mag * 1.2, 0, Math.PI * 2);
            g.fill();
          }
        } else {
          // Glowing train that lingers after a bright meteor has gone.
          const a = (1 - after / s.train) ** 2 * 0.55 * s.mag;
          const t0p = point(s, s.theta0);
          const gr = g.createLinearGradient(t0p.x, t0p.y, h.x, h.y);
          gr.addColorStop(0, `rgba(${col},0)`);
          gr.addColorStop(1, `rgba(${col},${a})`);
          g.strokeStyle = gr;
          g.lineWidth = 1 + s.mag;
          g.shadowColor = `rgba(${col},0.6)`;
          g.shadowBlur = 6;
          g.beginPath();
          g.moveTo(t0p.x, t0p.y);
          g.lineTo(h.x, h.y);
          g.stroke();
        }
        g.shadowBlur = 0;
      }
      raf = requestAnimationFrame(frame);
    };
    // A few meteors already in the sky when the view opens.
    const start = performance.now() / 1000;
    for (let i = 0; i < 3; i += 1) spawn(start - Math.random() * 0.4);
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [proj, radiantAlt, radiantAz, rate, speed, bright]);

  const rad = proj.toXY(radiantAz, radiantAlt);
  const up = radiantAlt > 0;
  const ticks = (['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const)
    .map((n, i) => ({ n, p: proj.toXY(i * 45, 0) }))
    .filter((t) => t.p.x > 14 && t.p.x < W - 14 && t.p.y > 20 && t.p.y < H - 8);

  return (
    <div className="mw-stage mw-photo mt-stage" role="img" aria-label={label}>
      <canvas ref={base} className="mw-canvas" />
      <canvas ref={over} className="mt-over" />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {up && rad.ok && (
          <>
            <circle cx={rad.x} cy={rad.y} r="15" fill="none" stroke="rgba(160,215,255,0.7)" strokeWidth="1.1" strokeDasharray="3 3" />
            <text x={rad.x} y={rad.y - 20} textAnchor="middle" className="mw-core-label mt-rad-label">{showName} radiant</text>
          </>
        )}
        {ticks.map((t) => (
          <text key={t.n} x={t.p.x} y={t.p.y + 16} textAnchor="middle" className="mw-dir">{t.n}</text>
        ))}
        <text x={W - 6} y="14" textAnchor="end" className="mw-frame-label">Facing {directionWord(facing)} · {Math.round(facing)}°</text>
      </svg>
    </div>
  );
}
