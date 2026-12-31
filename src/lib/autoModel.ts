import { fetchForecastAccuracy } from './extras';
import { REAL_MODELS, type ModelId } from './models';

/** How often the Current Accurate Model re-checks every model. */
export const AUTO_MODEL_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Scores every model on its past-hour temperature accuracy (24 h accuracy
 * breaks ties) and returns the best one. Returns null if nothing could be
 * scored, so the caller keeps its current model.
 */
export async function pickMostAccurateModel(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<ModelId | null> {
  const results = await Promise.all(
    REAL_MODELS.map(async (model) => ({
      id: model.id,
      acc: await fetchForecastAccuracy(latitude, longitude, model.id, signal),
    })),
  );
  let best: { id: ModelId; hour: number; day: number } | null = null;
  for (const { id, acc } of results) {
    if (!acc) continue;
    const hour = acc.lastHour ?? acc.last24;
    if (typeof hour !== 'number') continue;
    const day = acc.last24 ?? 0;
    if (!best || hour > best.hour || (hour === best.hour && day > best.day)) best = { id, hour, day };
  }
  return best?.id ?? null;
}
