import type { Units } from './api';

/*
 * Forecast data is always fetched in metric units (°C, km/h, mm, hPa).
 * Everything on screen is converted from these helpers, so a unit toggle is
 * instant and every number changes together.
 */

export function tempUnitLabel(units: Units): '°C' | '°F' {
  return units === 'imperial' ? '°F' : '°C';
}

export function convertTemp(celsius: number, units: Units): number {
  return units === 'imperial' ? (celsius * 9) / 5 + 32 : celsius;
}

/** Rounded temperature number without the degree sign, or an en dash. */
export function tempText(celsius: number | null | undefined, units: Units): string {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return '–';
  const value = Math.round(convertTemp(celsius, units));
  return value === 0 ? '0' : String(value);
}

export function windUnitLabel(units: Units): 'km/h' | 'mph' {
  return units === 'imperial' ? 'mph' : 'km/h';
}

export function convertWind(kmh: number, units: Units): number {
  return units === 'imperial' ? kmh * 0.621371 : kmh;
}

export function windText(kmh: number | null | undefined, units: Units): string {
  if (typeof kmh !== 'number' || !Number.isFinite(kmh)) return '–';
  return String(Math.round(convertWind(kmh, units)));
}

export function precipUnitLabel(units: Units): 'mm' | 'in' {
  return units === 'imperial' ? 'in' : 'mm';
}

export function convertPrecip(mm: number, units: Units): number {
  return units === 'imperial' ? mm / 25.4 : mm;
}

export function pressureUnitLabel(units: Units): 'kPa' | 'inHg' {
  return units === 'imperial' ? 'inHg' : 'kPa';
}

export function convertPressure(hPa: number, units: Units): number {
  return units === 'imperial' ? hPa * 0.0295299830714 : hPa / 10;
}

export function pressureText(hPa: number | null | undefined, units: Units): string {
  if (typeof hPa !== 'number' || !Number.isFinite(hPa)) return '–';
  return units === 'imperial' ? convertPressure(hPa, units).toFixed(2) : convertPressure(hPa, units).toFixed(1);
}

/** Visibility in metres, shown as km or miles. */
export function visibilityText(meters: number | null | undefined, units: Units): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '–';
  if (units === 'imperial') {
    const miles = meters / 1609.344;
    return `${miles >= 10 ? Math.round(miles) : miles.toFixed(1)} mi`;
  }
  const km = meters / 1000;
  return `${km >= 10 ? Math.round(km) : km.toFixed(1)} km`;
}

/** Rate in mm per hour, shown as mm/h or in/h. */
export function precipRateText(mmPerHour: number | null | undefined, units: Units): string {
  if (typeof mmPerHour !== 'number' || !Number.isFinite(mmPerHour)) return '–';
  if (units === 'imperial') {
    const inches = mmPerHour / 25.4;
    return `${inches < 10 ? inches.toFixed(2) : Math.round(inches)} in/h`;
  }
  return `${mmPerHour < 10 ? mmPerHour.toFixed(1) : Math.round(mmPerHour)} mm/h`;
}

export function snowDepthText(meters: number | null | undefined, units: Units): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '–';
  if (meters <= 0.005) return units === 'imperial' ? '0 in' : '0 cm';
  if (units === 'imperial') {
    const inches = meters * 39.3701;
    return `${inches < 10 ? inches.toFixed(1) : Math.round(inches)} in`;
  }
  const cm = meters * 100;
  return `${cm < 10 ? (Math.round(cm * 10) / 10).toString() : Math.round(cm)} cm`;
}

/** Cloud ceiling height above ground, shown as m or ft (METAR bases are 100 ft steps). */
export function ceilingText(meters: number | null | undefined, units: Units): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '–';
  if (units === 'imperial') {
    const feet = Math.max(100, Math.round(meters / 0.3048 / 100) * 100);
    return `${feet.toLocaleString('en-US')} ft`;
  }
  const rounded = Math.max(10, Math.round(meters / 10) * 10);
  return `${rounded.toLocaleString('en-US')} m`;
}

export function elevationText(meters: number | null | undefined, units: Units): string | null {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return null;
  if (units === 'imperial') return `${Math.round(meters * 3.28084)} ft`;
  return `${Math.round(meters)} m`;
}
