import type { Place } from './api';

export function isFrontendPlace(value: unknown): value is Place {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Place>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    Number.isFinite(candidate.latitude) &&
    Number.isFinite(candidate.longitude) &&
    (candidate.source === 'gps' || candidate.source === 'ip' || candidate.source === 'search' || candidate.source === 'default')
  );
}
