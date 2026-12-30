import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface Coords {
  latitude: number;
  longitude: number;
}

/**
 * Reads the device position. Uses the native Android plugin in the app build,
 * and the browser geolocation API on the web.
 */
export async function getDevicePosition(askPermission = true, fresh = false): Promise<Coords> {
  if (!askPermission && !Capacitor.isNativePlatform()) {
    // Quiet check: never trigger the browser prompt, only read when already allowed.
    const state = await navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then(
      (result) => result.state,
      () => 'unknown',
    );
    if (state !== 'granted') throw new Error('Location permission was not granted.');
  }
  if (Capacitor.isNativePlatform()) {
    const permissions = await Geolocation.checkPermissions();
    if (permissions.location !== 'granted') {
      if (!askPermission) throw new Error('Location permission was not granted.');
      const requested = await Geolocation.requestPermissions();
      if (requested.location !== 'granted') {
        throw new Error('Location permission was not granted.');
      }
    }
    const position = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: fresh ? 25000 : 12000,
      maximumAge: fresh ? 0 : 60000,
    });
    return { latitude: position.coords.latitude, longitude: position.coords.longitude };
  }

  return new Promise<Coords>((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('This device does not offer location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      (error) => {
        let message = 'Your location could not be read. Turn on Location and Wi-Fi on your phone.';
        if (error.code === error.PERMISSION_DENIED) {
          message = 'Location is off or denied for Cirrus. Allow location for this site in your browser settings.';
        } else if (error.code === error.TIMEOUT) {
          message = 'Finding your position took too long. Check that Location and Wi-Fi are on, then try again.';
        }
        reject(new Error(message));
      },
      // An explicit Locate tap asks for a fresh GPS / Wi-Fi fix and never reuses a cached one.
      fresh
        ? { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 }
        : { enableHighAccuracy: false, timeout: 8000, maximumAge: 5 * 60 * 1000 },
    );
  });
}
