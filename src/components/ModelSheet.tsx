import { useEffect, useState } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import { accuracyColor, fetchForecastAccuracy } from '../lib/extras';
import { MODELS, type ModelId } from '../lib/models';
import { usePopup } from '../lib/usePopup';
import { hexToRgba } from '../lib/weather';

interface ModelSheetProps {
  open: boolean;
  modelId: ModelId;
  autoPick: ModelId;
  placeName: string;
  latitude: number;
  longitude: number;
  onClose: () => void;
  onSelect: (model: ModelId) => void;
}

/** 24 h accuracy per model, cached for each place for ten minutes. */
type Acc = { last24: number | null; last7: number | null };
const accuracyCache = new Map<string, { value: Acc; at: number }>();
const ACCURACY_TTL = 10 * 60 * 1000;

function accuracyKey(latitude: number, longitude: number, modelId: ModelId): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)},${modelId}`;
}

export function ModelSheet({ open, modelId, autoPick, placeName, latitude, longitude, onClose, onSelect }: ModelSheetProps) {
  usePopup(open, onClose);
  const [accuracyByModel, setAccuracyByModel] = useState<Partial<Record<ModelId, Acc>>>({});

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let cancelled = false;
    const now = Date.now();
    const initial: Partial<Record<ModelId, Acc>> = {};
    const pending: ModelId[] = [];
    for (const item of MODELS) {
      if (item.id === 'current_accurate') continue;
      const hit = accuracyCache.get(accuracyKey(latitude, longitude, item.id));
      if (hit && now - hit.at < ACCURACY_TTL) initial[item.id] = hit.value;
      else pending.push(item.id);
    }
    setAccuracyByModel(initial);
    pending.forEach((id) => {
      fetchForecastAccuracy(latitude, longitude, id, controller.signal).then((result) => {
        if (cancelled) return;
        const value: Acc = { last24: result?.last24 ?? null, last7: result?.last7 ?? null };
        accuracyCache.set(accuracyKey(latitude, longitude, id), { value, at: Date.now() });
        setAccuracyByModel((prev) => ({ ...prev, [id]: value }));
      });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, latitude, longitude]);


  if (!open) return null;

  // Most Accurate Model stays on top; the rest are ranked by 24 h accuracy, then 7 day accuracy.
  // Models without a score yet keep their original order at the bottom.
  const rank = (id: ModelId, key: 'last24' | 'last7') => {
    const v = accuracyByModel[id]?.[key];
    return typeof v === 'number' ? v : -1;
  };
  const sortedModels = [
    ...MODELS.filter((m) => m.id === 'current_accurate'),
    ...MODELS.filter((m) => m.id !== 'current_accurate')
      .map((m, i) => ({ m, i }))
      .sort((a, b) => rank(b.m.id, 'last24') - rank(a.m.id, 'last24') || rank(b.m.id, 'last7') - rank(a.m.id, 'last7') || a.i - b.i)
      .map((x) => x.m),
  ];

  return (
    <div className="overlay model-overlay" role="dialog" aria-modal="true" aria-label="Choose forecast model">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="model-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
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
          {sortedModels.map((model) => {
            const selected = model.id === modelId;
            const scored = model.id === 'current_accurate' ? autoPick : model.id;
            const accuracy = accuracyByModel[scored]?.last24;
            const accuracy7 = accuracyByModel[scored]?.last7;
            const accuracyText = typeof accuracy === 'number' ? `${accuracy}%` : '–';
            const accuracy7Text = typeof accuracy7 === 'number' ? `${accuracy7}%` : '–';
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
                    aria-label={`${model.name} accuracy over last 24 hours: ${accuracyText}, over last 7 days: ${accuracy7Text}`}
                  >
                    {accuracyText}
                    <small style={{ display: 'block', color: accuracyColor(accuracy7), fontSize: 10, fontWeight: 600 }}>
                      7d {accuracy7Text}
                    </small>
                  </span>
                </span>
                <span className="model-option-text">
                  <span className="model-option-title">
                    <strong>{model.name}</strong>
                    <i className="model-coverage">{model.coverage}</i>
                  </span>
                  {model.agency && <small>{model.agency}</small>}
                  <span className="model-desc">
                    {model.description}
                    {model.id === 'current_accurate' && ` Using ${MODELS.find((m) => m.id === autoPick)?.name ?? 'Open-Meteo'} now.`}
                  </span>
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
