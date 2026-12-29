import { useId } from 'react';
import { clamp } from '../lib/weather';

interface MoonPhaseProps {
  size?: number;
  /** Illuminated fraction, 0 … 1. */
  illumination: number;
  waxing: boolean;
  className?: string;
  /** Larger, more detailed moon with a glow. */
  rich?: boolean;
}

/**
 * Draws the real moon shape for the current phase. The lit area is bounded by
 * one limb of the disc and the terminator, an ellipse with semi-minor axis
 * R × |2k − 1|.
 */
export function MoonPhase({ size = 56, illumination, waxing, className, rich }: MoonPhaseProps) {
  const clipId = `moon-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const R = 27;
  const C = 30;
  const k = clamp(illumination, 0, 1);
  const rx = R * Math.abs(2 * k - 1);
  const gibbous = k >= 0.5;

  let lit = '';
  if (k > 0.005) {
    if (waxing) {
      // Right limb lit; terminator bulges right for a crescent, left for a gibbous moon.
      lit = `M ${C} ${C - R} A ${R} ${R} 0 0 1 ${C} ${C + R} A ${rx} ${R} 0 0 ${gibbous ? 1 : 0} ${C} ${C - R} Z`;
    } else {
      // Left limb lit; mirror of the waxing shape.
      lit = `M ${C} ${C - R} A ${R} ${R} 0 0 0 ${C} ${C + R} A ${rx} ${R} 0 0 ${gibbous ? 0 : 1} ${C} ${C - R} Z`;
    }
  }

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 60 60"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      style={rich ? { overflow: 'visible' } : undefined}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx={C} cy={C} r={R} />
        </clipPath>
      </defs>
      {rich && <circle cx={C} cy={C} r={R + 2.5} fill="rgba(190, 214, 255, 0.10)" />}
      <circle cx={C} cy={C} r={R} fill={rich ? '#1b2a47' : '#16233d'} stroke="rgba(255, 255, 255, 0.28)" strokeWidth="1" />
      <g clipPath={`url(#${clipId})`}>
        {lit && <path d={lit} fill={rich ? '#f3f0e6' : '#e9efff'} />}
        <g fill="rgba(120, 140, 180, 0.35)">
          <circle cx={23} cy={21} r="3.4" />
          <circle cx={37} cy={36} r="4.6" />
          <circle cx={27} cy={42} r="2.4" />
          <circle cx={40} cy={19} r="2" />
          <circle cx={31} cy={29} r="1.6" />
        </g>
      </g>
    </svg>
  );
}
