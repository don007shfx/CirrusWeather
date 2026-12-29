import type { WeatherSymbol } from '../lib/weather';

interface WeatherIconProps {
  symbol: WeatherSymbol;
  isDay?: boolean;
  size?: number;
  className?: string;
  /** Loop gentle motion: drifting clouds, pulsing sun, twinkling stars, falling rain and snow. */
  animated?: boolean;
}

interface CloudProps {
  /** Which drift pattern the cloud follows when the icon is animated. */
  drift?: 1 | 2;
  x?: number;
  y?: number;
  scale?: number;
  fill?: string;
  opacity?: number;
}

function Cloud({ x = 0, y = 0, scale = 1, fill = '#f5f9ff', opacity = 1, drift = 1 }: CloudProps) {
  return (
    <g className={`wi-drift wi-drift-${drift}`}>
      <g transform={`translate(${x} ${y}) scale(${scale})`} fill={fill} opacity={opacity}>
        <circle cx="34" cy="52" r="13" />
        <circle cx="49" cy="43" r="17" />
        <circle cx="64" cy="52" r="13" />
        <rect x="21" y="51" width="56" height="21" rx="10.5" />
      </g>
    </g>
  );
}

function Sun({ x = 62, y = 34, r = 14, withRays = true }: { x?: number; y?: number; r?: number; withRays?: boolean }) {
  const rays = Array.from({ length: 8 }, (_, index) => {
    const angle = (index * Math.PI) / 4;
    const inner = r + 5;
    const outer = r + 10.5;
    return {
      x1: x + Math.cos(angle) * inner,
      y1: y + Math.sin(angle) * inner,
      x2: x + Math.cos(angle) * outer,
      y2: y + Math.sin(angle) * outer,
    };
  });
  return (
    <g>
      <circle
        className="wi-glow"
        style={{ transformOrigin: `${x}px ${y}px` }}
        cx={x}
        cy={y}
        r={r + 10}
        fill="rgba(255, 208, 120, 0.2)"
      />
      <g className={withRays ? 'wi-rays' : undefined} style={{ transformOrigin: `${x}px ${y}px` }}>
      {withRays &&
        rays.map((ray, index) => (
          <line
            key={index}
            x1={ray.x1}
            y1={ray.y1}
            x2={ray.x2}
            y2={ray.y2}
            stroke="#ffd580"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        ))}
      </g>
      <circle className="wi-core" style={{ transformOrigin: `${x}px ${y}px` }} cx={x} cy={y} r={r} fill="#ffd071" />
      <circle cx={x - r * 0.25} cy={y - r * 0.25} r={r * 0.55} fill="rgba(255, 244, 214, 0.55)" />
    </g>
  );
}

function Moon({ x = 54, y = 36 }: { x?: number; y?: number }) {
  return (
    <g>
      <circle
        className="wi-glow"
        style={{ transformOrigin: `${x}px ${y}px` }}
        cx={x}
        cy={y}
        r="29"
        fill="rgba(170, 200, 255, 0.13)"
      />
      <path
        d={`M${x + 10} ${y - 20} A22 22 0 1 0 ${x + 24} ${y + 8} A17.5 17.5 0 1 1 ${x + 10} ${y - 20} Z`}
        fill="#e4edff"
      />
      <circle cx={x - 17} cy={y + 16} r="1.7" fill="#e4edff" opacity="0.8" />
      <circle cx={x + 2} cy={y + 27} r="1.2" fill="#e4edff" opacity="0.6" />
      <circle cx={x + 24} cy={y - 17} r="1.6" fill="#e4edff" opacity="0.75" />
    </g>
  );
}

function Sparkle({
  x,
  y,
  r,
  opacity = 1,
  delay = 0,
}: {
  x: number;
  y: number;
  r: number;
  opacity?: number;
  delay?: number;
}) {
  return (
    <path
      className="wi-twinkle"
      style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${delay}s` }}
      d={`M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z`}
      fill="#e9efff"
      opacity={opacity}
    />
  );
}

/** Clear night sky: stars instead of a crescent, because the moon has its own live graphic. */
function Stars() {
  return (
    <g>
      <circle cx="48" cy="50" r="26" fill="rgba(170, 200, 255, 0.1)" />
      <Sparkle x={44} y={40} r={12} />
      <Sparkle x={63} y={28} r={7} opacity={0.95} delay={0.9} />
      <Sparkle x={58} y={58} r={5.5} opacity={0.85} delay={1.7} />
      <Sparkle x={34} y={64} r={4.5} opacity={0.75} delay={0.4} />
      <circle className="wi-twinkle" style={{ transformOrigin: '70px 46px', animationDelay: '1.2s' }} cx="70" cy="46" r="1.8" fill="#e9efff" opacity="0.8" />
      <circle className="wi-twinkle" style={{ transformOrigin: '30px 38px', animationDelay: '2.1s' }} cx="30" cy="38" r="1.6" fill="#e9efff" opacity="0.7" />
    </g>
  );
}

/** One falling element: it slides down and fades, staggered by index. */
function Fall({ index, snow = false, children }: { index: number; snow?: boolean; children: React.ReactNode }) {
  return (
    <g className={snow ? 'wi-snow' : 'wi-fall'} style={{ animationDelay: `${(index % 5) * 0.22}s` }}>
      {children}
    </g>
  );
}

function Drops({ variant }: { variant: 'rain' | 'heavy' | 'drizzle' | 'snow' | 'sleet' }) {
  if (variant === 'drizzle') {
    return (
      <g fill="#93d8fb">
        <Fall index={0}><circle cx="34" cy="78" r="2.4" /></Fall>
        <Fall index={1}><circle cx="47" cy="84" r="2.4" /></Fall>
        <Fall index={2}><circle cx="60" cy="78" r="2.4" /></Fall>
        <Fall index={3}><circle cx="41" cy="89" r="2" /></Fall>
      </g>
    );
  }
  if (variant === 'snow') {
    return (
      <g fill="#dcefff">
        <Fall index={0} snow><circle cx="34" cy="79" r="3.2" /></Fall>
        <Fall index={1} snow><circle cx="48" cy="86" r="3.2" /></Fall>
        <Fall index={2} snow><circle cx="62" cy="79" r="3.2" /></Fall>
        <Fall index={3} snow><circle cx="41" cy="91" r="2" opacity="0.7" /></Fall>
        <Fall index={4} snow><circle cx="55" cy="92" r="2" opacity="0.7" /></Fall>
      </g>
    );
  }
  if (variant === 'sleet') {
    return (
      <g>
        <Fall index={0}><line x1="34" y1="77" x2="31" y2="86" stroke="#93d8fb" strokeWidth="3.6" strokeLinecap="round" /></Fall>
        <Fall index={1} snow><circle cx="49" cy="83" r="3.2" fill="#e4f2ff" /></Fall>
        <Fall index={2}><line x1="61" y1="77" x2="58" y2="86" stroke="#93d8fb" strokeWidth="3.6" strokeLinecap="round" /></Fall>
        <Fall index={3}><line x1="44" y1="90" x2="41" y2="95" stroke="#93d8fb" strokeWidth="3.2" strokeLinecap="round" /></Fall>
      </g>
    );
  }
  const xs = variant === 'heavy' ? [27, 37, 47, 57, 67] : [35, 48, 61];
  return (
    <g stroke="#8fd5fb" strokeWidth="3.8" strokeLinecap="round">
      {xs.map((x, index) => (
        <Fall key={x} index={index}>
          <line
            x1={x}
            y1={variant === 'heavy' ? 77 + (index % 2) * 3 : 78 + (index % 2) * 3}
            x2={x - 3.2}
            y2={variant === 'heavy' ? 88 + (index % 2) * 3 : 89 + (index % 2) * 3}
          />
        </Fall>
      ))}
    </g>
  );
}

export function WeatherIcon({ symbol, isDay = true, size = 64, className, animated = false }: WeatherIconProps) {
  let content: React.ReactNode;

  switch (symbol) {
    case 'clear':
      content = isDay ? (
        <g>
          <Sun x={47} y={47} r={22} />
        </g>
      ) : (
        <Stars />
      );
      break;
    case 'mostly-clear':
      content = isDay ? (
        <>
          <Sun x={60} y={34} r={16} />
          <Cloud x={-7} y={17} scale={0.8} fill="#f8fbff" opacity={0.95} />
        </>
      ) : (
        <>
          <Moon x={58} y={34} />
          <Cloud x={-7} y={17} scale={0.8} fill="#f1f6ff" opacity={0.92} />
        </>
      );
      break;
    case 'partly-cloudy':
      content = isDay ? (
        <>
          <Sun x={63} y={32} r={15} />
          <Cloud x={-4} y={12} scale={0.92} />
        </>
      ) : (
        <>
          <Moon x={58} y={31} />
          <Cloud x={-4} y={12} scale={0.92} fill="#f1f6ff" />
        </>
      );
      break;
    case 'overcast':
      content = (
        <>
          <Cloud x={-17} y={-2} scale={0.86} fill="#aebfd3" opacity={0.85} />
          <Cloud x={5} y={14} scale={0.9} fill="#eff5fc" drift={2} />
        </>
      );
      break;
    case 'fog':
      content = (
        <>
          <Cloud x={-4} y={0} scale={0.92} fill="#dce8f3" />
          <g stroke="#d6e5f2" strokeWidth="3.6" strokeLinecap="round" opacity="0.75">
            <line className="wi-mist wi-mist-1" x1="24" y1="79" x2="72" y2="79" />
            <line className="wi-mist wi-mist-2" x1="32" y1="88" x2="64" y2="88" />
          </g>
        </>
      );
      break;
    case 'drizzle':
      content = (
        <>
          <Cloud x={-4} y={0} scale={0.92} fill="#dce8f3" />
          <Drops variant="drizzle" />
        </>
      );
      break;
    case 'rain':
      content = (
        <>
          <Cloud x={-4} y={0} scale={0.92} fill="#e5eefa" />
          <Drops variant="rain" />
        </>
      );
      break;
    case 'heavy-rain':
      content = (
        <>
          <Cloud x={-9} y={-5} scale={0.88} fill="#a9bdd2" opacity={0.85} />
          <Cloud x={0} y={2} scale={0.92} fill="#d9e6f4" drift={2} />
          <Drops variant="heavy" />
        </>
      );
      break;
    case 'showers':
      content = (
        <>
          <Sun x={68} y={26} r={10} withRays={false} />
          <Cloud x={-4} y={4} scale={0.9} fill="#edf4fb" />
          <Drops variant="drizzle" />
        </>
      );
      break;
    case 'sleet':
      content = (
        <>
          <Cloud x={-4} y={0} scale={0.92} fill="#e2edf8" />
          <Drops variant="sleet" />
        </>
      );
      break;
    case 'snow':
      content = (
        <>
          <Cloud x={-4} y={0} scale={0.92} fill="#eef6ff" />
          <Drops variant="snow" />
        </>
      );
      break;
    case 'thunder':
    case 'hail':
      content = (
        <>
          <Cloud x={-10} y={-6} scale={0.86} fill="#8fa3bc" opacity={0.8} />
          <Cloud x={0} y={2} scale={0.9} fill="#c6d4e4" drift={2} />
          <path className="wi-bolt" d="M54 63 L41 81 L51 81 L45 95 L65 74 L54 74 L60 63 Z" fill="#ffd166" />
          {symbol === 'hail' && (
            <g fill="#e9f5ff">
              <circle cx="31" cy="83" r="2.6" />
              <circle cx="69" cy="86" r="2.6" />
            </g>
          )}
        </>
      );
      break;
    default:
      content = <Cloud x={-4} y={12} scale={0.92} />;
  }

  return (
    <svg
      className={[className, animated ? 'wi-anim' : ''].filter(Boolean).join(' ') || undefined}
      width={size}
      height={size}
      viewBox="0 0 96 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      {content}
    </svg>
  );
}
