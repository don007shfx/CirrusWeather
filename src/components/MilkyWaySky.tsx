import { useEffect, useMemo, useRef } from 'react';
import { directionWord, type Gear, fieldOfView } from '../lib/milkyWay';
import { drawSky, loadGalaxyPhoto, makeProjector, type SkyGlow, type SkyMoon } from '../lib/skyRender';

const W = 340;
const H = 300;

/** Picture tilt that keeps the horizon near the bottom and the core in the lower middle. */
export function viewPitch(coreAlt: number): number {
  return Math.min(62, Math.max(28, 0.55 * coreAlt + 24));
}

interface Props {
  epoch: number;
  lat: number;
  lon: number;
  facing: number;
  coreAlt: number;
  coreAz: number;
  glow: SkyGlow;
  moon: SkyMoon | null;
  gear?: Gear | null;
  label: string;
  className?: string;
}

/** A photo-style view of the sky with the core, compass letters, moon and camera frame labelled on top. */
export function MilkyWaySky({ epoch, lat, lon, facing, coreAlt, coreAz, glow, moon, gear, label, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pitch = viewPitch(coreAlt);
  const proj = useMemo(() => makeProjector(W, H, facing, pitch), [facing, pitch]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let dead = false;
    let id = 0;
    loadGalaxyPhoto().then(() => {
      if (dead) return;
      id = requestAnimationFrame(() => drawSky(canvas, { epoch, lat, lon, facing, pitch, glow, moon }, W, H, Math.min(3, Math.max(2, window.devicePixelRatio || 2))));
    });
    return () => { dead = true; cancelAnimationFrame(id); };
  }, [epoch, lat, lon, facing, pitch, glow, moon]);

  const core = proj.toXY(coreAz, coreAlt);
  const up = coreAlt > 0;
  const m = moon && moon.altitude > 0 ? proj.toXY(moon.azimuth, moon.altitude) : null;
  const fov = gear ? fieldOfView(gear) : null;
  const sc = proj.scaleAt(coreAz, Math.max(coreAlt, 1));
  const ticks = (['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const)
    .map((n, i) => ({ n, p: proj.toXY(i * 45, 0) }))
    .filter((t) => t.p.x > 14 && t.p.x < W - 14 && t.p.y > 20 && t.p.y < H - 8);

  return (
    <div className={`mw-stage mw-photo ${className ?? ''}`} role="img" aria-label={label}>
      <canvas ref={ref} className="mw-canvas" />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {up && core.ok && (
          <>
            <circle cx={core.x} cy={core.y} r="17" fill="none" stroke="rgba(255,227,184,0.75)" strokeWidth="1.2" />
            <text x={core.x} y={core.y - 22} textAnchor="middle" className="mw-core-label">Core</text>
          </>
        )}
        {m && m.ok && <text x={Math.min(W - 20, Math.max(20, m.x))} y={m.y - 26} textAnchor="middle" className="mw-core-label">Moon</text>}
        {fov && up && core.ok && (
          <g>
            <rect x={core.x - (fov.w * sc) / 2} y={core.y - (fov.h * sc) / 2} width={fov.w * sc} height={fov.h * sc} rx="3" fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeDasharray="5 3" />
            <text x={core.x - (fov.w * sc) / 2 + 4} y={core.y - (fov.h * sc) / 2 + 11} className="mw-frame-label">{gear!.focal} mm</text>
          </g>
        )}
        {ticks.map((t) => (
          <text key={t.n} x={t.p.x} y={t.p.y + 16} textAnchor="middle" className="mw-dir">{t.n}</text>
        ))}
        <text x={W - 6} y="14" textAnchor="end" className="mw-frame-label">Facing {directionWord(facing)} · {Math.round(facing)}°</text>
      </svg>
    </div>
  );
}
