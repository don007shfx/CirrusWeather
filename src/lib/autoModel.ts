import { fetchForecastAccuracy } from './extras';
import { REAL_MODELS, type ModelId } from './models';

/** How often the Most Accurate Model re-checks every model. */
export const AUTO_MODEL_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Scores every model with the same 24 h accuracy figure the model picker shows
 * (7-day accuracy breaks ties) and returns the best one. Returns null if nothing could be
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
  let best: { id: ModelId; week: number; day: number } | null = null;
  for (const { id, acc } of results) {
    if (!acc) continue;
    const day = acc.last24;
    if (typeof day !== 'number') continue;
    const week = typeof acc.last7 === 'number' ? acc.last7 : -1;
    if (!best || day > best.day || (day === best.day && week > best.week)) best = { id, week, day };
  }
  return best?.id ?? null;
}
