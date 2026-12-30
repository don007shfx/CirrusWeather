import { useEffect, useRef, useState } from 'react';
import { clamp } from '../lib/weather';
import { renderMoon, type MoonTextures } from '../lib/moonRender';
import { flatFrame, moonFrame } from '../lib/moonView';

interface MoonPhaseProps {
  size?: number;
  /** Illuminated fraction, 0 … 1. Used for the standard north-up view. */
  illumination: number;
  waxing: boolean;
  className?: string;
  /** Larger moon with a soft glow. */
  rich?: boolean;
  /**
   * Place and moment (epoch seconds). When given, the moon is drawn as it looks
   * in that sky: tilt, lit edge and the face turned toward you.
   */
  view?: { epoch: number; latitude: number; longitude: number };
}

/* NASA LRO Camera mosaic and LOLA elevation (public domain, svs.gsfc.nasa.gov/4720). */

let textures: MoonTextures | null = null;
let loading: Promise<MoonTextures | null> | null = null;

function loadGray(url: string): Promise<{ data: Uint8ClampedArray; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('no canvas'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const gray = new Uint8ClampedArray(canvas.width * canvas.height);
      for (let i = 0; i < gray.length; i += 1) gray[i] = rgba[i * 4];
      resolve({ data: gray, w: canvas.width, h: canvas.height });
    };
    img.onerror = () => reject(new Error('moon map failed'));
    img.src = url;
  });
}

function loadTextures(): Promise<MoonTextures | null> {
  if (textures) return Promise.resolve(textures);
  if (!loading) {
    const base = import.meta.env.BASE_URL;
    loading = Promise.all([loadGray(`${base}moon-albedo.jpg`), loadGray(`${base}moon-height.jpg`)])
      .then(([a, h]) => {
        textures = { alb: a.data, albW: a.w, albH: a.h, hgt: h.data, hgtW: h.w, hgtH: h.h };
        return textures;
      })
      .catch(() => null);
  }
  return loading;
}

/**
 * Draws the moon as a photo-style disc from real NASA maps. With a place and
 * time it is tilted and lit the way it looks in that sky.
 */
export function MoonPhase({ size = 56, illumination, waxing, className, rich, view }: MoonPhaseProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState<boolean>(textures !== null);
  const diameter = Math.round(size * 0.9);
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const res = clamp(Math.round(diameter * dpr), 28, 420);

  useEffect(() => {
    let alive = true;
    if (!textures) {
      void loadTextures().then(() => {
        if (alive) setReady(true);
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  // Redraw once a minute at most: the sky moves slowly.
  const minute = view ? Math.round(view.epoch / 60) : 0;
  const lat = view?.latitude;
  const lon = view?.longitude;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const frame =
      lat !== undefined && lon !== undefined && view
        ? moonFrame(minute * 60, lat, lon)
        : flatFrame(illumination, waxing);
    const pixels = renderMoon(res, frame, ready ? textures : null);
    const image = ctx.createImageData(res, res);
    image.data.set(pixels);
    ctx.putImageData(image, 0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res, illumination, waxing, ready, minute, lat, lon]);

  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        verticalAlign: 'middle',
        flex: 'none',
      }}
    >
      <canvas
        ref={canvasRef}
        width={res}
        height={res}
        style={{
          width: diameter,
          height: diameter,
          borderRadius: '50%',
          filter: rich ? 'drop-shadow(0 0 10px rgba(205, 222, 255, 0.22))' : undefined,
        }}
      />
    </span>
  );
}
