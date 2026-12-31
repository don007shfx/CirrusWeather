import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Place, Units } from './api';

interface CirrusWidgetPlugin {
  setPlace(options: { name: string; admin1?: string; countryCode?: string; latitude: number; longitude: number; units: Units }): Promise<void>;
}

const CirrusWidget = registerPlugin<CirrusWidgetPlugin>('CirrusWidget');

/** Tells the Android home-screen widget which place and units to show. No-op on the web. */
export function syncWidget(place: Place | null, units: Units): void {
  if (!place || !Capacitor.isNativePlatform()) return;
  CirrusWidget.setPlace({
    name: place.name,
    admin1: place.admin1,
    countryCode: place.countryCode,
    latitude: place.latitude,
    longitude: place.longitude,
    units,
  }).catch(() => {
    // The widget is optional; ignore bridge errors.
  });
}
