import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { accuracyColor, fetchForecastAccuracy } from '../lib/extras';
import { MODELS, type ModelId } from '../lib/models';
import { useSwipeLeftDismiss } from '../lib/swipeDismiss';
import { hexToRgba } from '../lib/weather';

interface ModelSheetProps {
  open: boolean;
  modelId: ModelId;
  placeName: string;
  latitude: number;
  longitude: number;
  onClose: () => void;
  onSelect: (model: ModelId) => void;
}

/** 24 h accuracy per model, cached for each place for ten minutes. */
const accuracyCache = new Map<string, { value: number | null; at: number }>();
const ACCURACY_TTL = 10 * 60 * 1000;

function accuracyKey(latitude: number, longitude: number, modelId: ModelId): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)},${modelId}`;
}

export function ModelSheet({ open, modelId, placeName, latitude, longitude, onClose, onSelect }: ModelSheetProps) {
  useSwipeLeftDismiss(open, onClose);
  const [accuracyByModel, setAccuracyByModel] = useState<Partial<Record<ModelId, number | null>>>({});

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let cancelled = false;
    const now = Date.now();
    const initial: Partial<Record<ModelId, number | null>> = {};
    const pending: ModelId[] = [];
    for (const item of MODELS) {
      const hit = accuracyCache.get(accuracyKey(latitude, longitude, item.id));
      if (hit && now - hit.at < ACCURACY_TTL) initial[item.id] = hit.value;
      else pending.push(item.id);
    }
    setAccuracyByModel(initial);
    pending.forEach((id) => {
      fetchForecastAccuracy(latitude, longitude, id, controller.signal).then((result) => {
        if (cancelled) return;
        const value = result?.last24 ?? null;
        accuracyCache.set(accuracyKey(latitude, longitude, id), { value, at: Date.now() });
        setAccuracyByModel((prev) => ({ ...prev, [id]: value }));
      });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, latitude, longitude]);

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
    <div className="overlay model-overlay" role="dialog" aria-modal="true" aria-label="Choose forecast model">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Forecast model</span>
            <h2>Which model should predict?</h2>
            <p>
              Models disagree. Compare them for <strong>{placeName}</strong> by switching below.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close model picker">
            <X size={20} />
          </button>
        </div>

        <div className="model-list" role="radiogroup" aria-label="Forecast models">
          {MODELS.map((model) => {
            const selected = model.id === modelId;
            const accuracy = accuracyByModel[model.id];
            const accuracyText = typeof accuracy === 'number' ? `${accuracy}%` : '–';
            return (
              <button
                key={model.id}
                className={`model-option ${selected ? 'is-selected' : ''}`}
                role="radio"
                aria-checked={selected}
                onClick={() => onSelect(model.id)}
              >
                <span className="model-option-left">
                  <span
                    className="model-badge"
                    style={{
                      color: model.tint,
                      background: hexToRgba(model.tint, 0.14),
                      borderColor: hexToRgba(model.tint, 0.32),
                    }}
                  >
                    {model.code}
                  </span>
                  <span
                    className="model-option-accuracy"
                    style={{ color: accuracyColor(accuracy) }}
                    aria-label={`${model.name} accuracy over last 24 hours: ${accuracyText}`}
                  >
                    {accuracyText}
                  </span>
                </span>
                <span className="model-option-text">
                  <span className="model-option-title">
                    <strong>{model.name}</strong>
                    <i className="model-coverage">{model.coverage}</i>
                  </span>
                  <small>{model.agency}</small>
                  <span className="model-desc">{model.description}</span>
                </span>
                <span className={`radio-dot ${selected ? 'is-selected' : ''}`}>{selected && <Check size={13} strokeWidth={3} />}</span>
              </button>
            );
          })}
        </div>
        <p className="sheet-foot">Forecast data by Open-Meteo · Models refresh a few times a day</p>
      </div>
    </div>
  );
}
