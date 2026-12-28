import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { Units } from '../lib/api';
import { fetchSensors, type WeatherSensor } from '../lib/sensors';
import { useSwipeLeftDismiss } from '../lib/swipeDismiss';
import { tempText, tempUnitLabel } from '../lib/units';

interface SensorSheetProps {
  open: boolean;
  placeName: string;
  countryCode?: string;
  latitude: number;
  longitude: number;
  selected: WeatherSensor | null;
  modelName: string;
  modelTempC: number | null;
  units: Units;
  onClose: () => void;
  onSelect: (sensor: WeatherSensor) => void;
  onSelectModel: () => void;
}

/** Sensor list cached per place for five minutes. */
const sensorCache = new Map<string, { value: WeatherSensor[]; at: number }>();
const SENSOR_TTL = 5 * 60 * 1000;

function cacheKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}

function ageText(observedAt: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - observedAt) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (24 * 60))} days ago`;
}

export function SensorSheet({
  open,
  placeName,
  countryCode,
  latitude,
  longitude,
  selected,
  modelName,
  modelTempC,
  units,
  onClose,
  onSelect,
  onSelectModel,
}: SensorSheetProps) {
  useSwipeLeftDismiss(open, onClose);
  const [sensors, setSensors] = useState<WeatherSensor[] | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const key = cacheKey(latitude, longitude);
    const hit = sensorCache.get(key);
    if (hit && Date.now() - hit.at < SENSOR_TTL) {
      setSensors(hit.value);
      setError('');
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setSensors(null);
    setError('');
    fetchSensors(latitude, longitude, controller.signal, { countryCode, placeName })
      .then((list) => {
        if (cancelled) return;
        sensorCache.set(key, { value: list, at: Date.now() });
        setSensors(list);
      })
      .catch(() => {
        if (cancelled) return;
        setSensors([]);
        setError('Could not load sensors for this city.');
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, latitude, longitude, countryCode, placeName]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="overlay model-overlay sensor-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Weather sensors near ${placeName}`}
    >
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet sensor-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Weather sensors</span>
            <h2>Pick a source</h2>
            <p>
              Use the forecast model, or a live sensor near <strong>{placeName}</strong>. The temperature,
              conditions and forecast follow your pick.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close sensor picker">
            <X size={20} />
          </button>
        </div>

        <div className="model-list sensor-list" role="radiogroup" aria-label="Weather sensors">
          <button
            type="button"
            className={`model-option sensor-option ${selected === null ? 'is-selected' : ''}`}
            role="radio"
            aria-checked={selected === null}
            aria-label={
              modelTempC !== null
                ? `Forecast model, ${modelName}, ${tempText(modelTempC, units)} degrees ${tempUnitLabel(units)}, model forecast for ${placeName}`
                : `Forecast model, ${modelName}, model forecast for ${placeName}`
            }
            onClick={onSelectModel}
          >
            <span className="sensor-temp" aria-hidden="true">
              {modelTempC !== null ? (
                <>
                  {tempText(modelTempC, units)}
                  <small>°</small>
                </>
              ) : (
                '–'
              )}
            </span>
            <span className="model-option-text">
              <span className="model-option-title">
                <strong>Forecast model</strong>
              </span>
              <small>{modelName} · current model reading</small>
              <span className="model-desc">Model temperature, conditions and forecast</span>
            </span>
            <span className={`radio-dot ${selected === null ? 'is-selected' : ''}`}>
              {selected === null && <Check size={13} strokeWidth={3} />}
            </span>
          </button>
          {sensors === null && !error && (
            <p className="sensor-state">
              <span className="spinner small" /> Finding sensors near {placeName}…
            </p>
          )}
          {error && <p className="sensor-state">{error}</p>}
          {sensors && !error && sensors.length === 0 && (
            <p className="sensor-state">No sensors found near {placeName}.</p>
          )}
          {sensors &&
            !error &&
            sensors.map((item) => {
              const isSelected = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`model-option sensor-option ${isSelected ? 'is-selected' : ''}`}
                  role="radio"
                  aria-checked={isSelected}
                  aria-label={`${item.name}, ${tempText(item.tempC, units)} degrees ${tempUnitLabel(units)}, ${item.condition}, ${item.distanceKm.toFixed(1)} kilometres away, updated ${ageText(item.observedAt, now)}`}
                  onClick={() => onSelect(item)}
                >
                  <span className="sensor-temp" aria-hidden="true">
                    {tempText(item.tempC, units)}
                    <small>°</small>
                  </span>
                  <span className="model-option-text">
                    <span className="model-option-title">
                      <strong>{item.name}</strong>
                    </span>
                    <small>
                      {item.id} · {item.distanceKm.toFixed(1)} km away
                    </small>
                    <span className="model-desc">
                      {item.condition ? `${item.condition} · ` : ''}updated {ageText(item.observedAt, now)}
                    </span>
                  </span>
                  <span className={`radio-dot ${isSelected ? 'is-selected' : ''}`}>
                    {isSelected && <Check size={13} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
        </div>
        <p className="sheet-foot">
          Live readings from ECCC, NWS and METAR stations · Forecast shifts to the sensor
        </p>
      </div>
    </div>
  );
}
