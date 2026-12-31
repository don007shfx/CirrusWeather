import { useEffect, useState } from 'react';
import { Plane } from 'lucide-react';
import { fetchAviation, type AviationStation } from '../lib/aviation';
import type { Units } from '../lib/api';
import { ceilingText, tempText, tempUnitLabel, visibilityText, windText, windUnitLabel } from '../lib/units';

interface Props {
  latitude: number;
  longitude: number;
  units: Units;
}

/** Aviation observations toggle for the radar: nearest METAR, raw text and nearby airports. Refreshes every 10 minutes. */
export function AviationPanel({ latitude, longitude, units }: Props) {
  const [open, setOpen] = useState(false);
  const [stations, setStations] = useState<AviationStation[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    let timer: number | undefined;
    let controller = new AbortController();
    const load = () => {
      controller.abort();
      controller = new AbortController();
      setError(false);
      fetchAviation(latitude, longitude, controller.signal)
        .then((s) => setStations(s))
        .catch(() => {
          if (!controller.signal.aborted) setError(true);
        });
    };
    setStations(null);
    load();
    timer = window.setInterval(load, 10 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [open, latitude, longitude]);

  const best = stations ? stations.find((s) => s.hasClouds) ?? stations[0] : null;
  const others = stations && best ? stations.filter((s) => s !== best) : [];
  const mins = best ? Math.max(0, Math.round((Date.now() - best.observedAt) / 60000)) : 0;

  return (
    <div>
      <button type="button" className="metar-btn" aria-pressed={open} onClick={() => setOpen(!open)}>
        <Plane size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        Aviation obs &amp; cloud ceiling {open ? '· On' : '· Off'}
      </button>
      {open && (
        <div className="metar-panel" role="status">
          {error && <span>Aviation observations are unavailable right now.</span>}
          {!error && !stations && <span>Loading airport reports…</span>}
          {!error && stations && !best && <span>No airport weather reports within about 150 km.</span>}
          {best && (
            <>
              <h4>
                {best.id} · {best.distanceKm.toFixed(0)} km away · observed {mins < 2 ? 'just now' : `${mins} min ago`}
              </h4>
              <div className="metar-grid">
                <div><small>Cloud ceiling</small>{best.ceilingM !== null ? ceilingText(best.ceilingM, units) : best.hasClouds ? 'No ceiling' : '–'}</div>
                <div><small>Sky</small>{best.sky || '–'}</div>
                <div><small>Temperature</small>{best.tempC !== null ? `${tempText(best.tempC, units)}${tempUnitLabel(units)}` : '–'}</div>
                <div><small>Visibility</small>{visibilityText(best.visibilityM, units)}</div>
                <div>
                  <small>Wind</small>
                  {best.windKmh !== null ? `${best.windDir !== null ? `${Math.round(best.windDir)}° ` : ''}${windText(best.windKmh, units)} ${windUnitLabel(units)}` : '–'}
                  {best.gustKmh !== null ? ` · gust ${windText(best.gustKmh, units)}` : ''}
                </div>
                <div><small>Flight category</small>{best.category ?? '–'}</div>
              </div>
              <div className="metar-raw">{best.rawText}</div>
              {others.length > 0 && (
                <div className="metar-near">
                  Nearby:{' '}
                  {others
                    .map((s) => `${s.id} ${s.distanceKm.toFixed(0)} km: ${s.ceilingM !== null ? `ceiling ${ceilingText(s.ceilingM, units)}` : s.hasClouds ? 'no ceiling' : 'no cloud data'}`)
                    .join(' · ')}
                </div>
              )}
              <div className="metar-near">Source: airport METAR reports (metars.eu). Ceiling is the lowest broken or overcast layer above ground. Stations report about hourly.</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
