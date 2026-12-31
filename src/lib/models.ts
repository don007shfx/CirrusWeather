export type ModelId =
  | 'current_accurate'
  | 'best_match'
  | 'ecmwf_ifs025'
  | 'ecmwf_aifs025_single'
  | 'gfs_seamless'
  | 'icon_seamless'
  | 'gem_seamless'
  | 'meteofrance_seamless'
  | 'ukmo_seamless'
  | 'jma_seamless'
  | 'bom_access_global'
  | 'knmi_seamless'
  | 'metno_seamless';

export interface ForecastModel {
  id: ModelId;
  /** Short badge shown in the picker. */
  code: string;
  name: string;
  agency: string;
  coverage: 'Automatic' | 'Global' | 'Regional+';
  description: string;
  /** Accent colour used by the model badge. */
  tint: string;
}

export const MODELS: ForecastModel[] = [
  {
    id: 'current_accurate',
    code: 'LIVE',
    name: 'Current Accurate Model',
    agency: 'Cirrus · switches by itself',
    coverage: 'Automatic',
    description:
      'Scores every model over the past hour and uses the most accurate one, checking again every 15 minutes.',
    tint: '#7be0a6',
  },
  {
    id: 'best_match',
    code: 'AUTO',
    name: 'Best match',
    agency: 'Open-Meteo',
    coverage: 'Automatic',
    description: 'Blends the best high-resolution models for your location. A good default.',
    tint: '#ffc56e',
  },
  {
    id: 'ecmwf_ifs025',
    code: 'IFS',
    name: 'ECMWF IFS',
    agency: 'European Centre for Medium-Range Weather Forecasts',
    coverage: 'Global',
    description: 'The European Centre’s flagship global model. A dependable all-round forecast.',
    tint: '#7cc4ff',
  },
  {
    id: 'ecmwf_aifs025_single',
    code: 'AIFS',
    name: 'ECMWF AIFS',
    agency: 'ECMWF · machine learning',
    coverage: 'Global',
    description: 'The European Centre’s AI-trained model. A fast, independent view of the atmosphere.',
    tint: '#b49cff',
  },
  {
    id: 'gfs_seamless',
    code: 'GFS',
    name: 'GFS',
    agency: 'NOAA · United States',
    coverage: 'Regional+',
    description: 'The US National Weather Service global model, with extra detail over North America.',
    tint: '#66d7c2',
  },
  {
    id: 'icon_seamless',
    code: 'ICON',
    name: 'ICON',
    agency: 'DWD · Germany',
    coverage: 'Regional+',
    description: 'Germany’s national weather service model. High detail across Europe and beyond.',
    tint: '#8fd67f',
  },
  {
    id: 'gem_seamless',
    code: 'GEM',
    name: 'GEM',
    agency: 'Environment Canada',
    coverage: 'Regional+',
    description: 'Canada’s global model, with higher resolution over North America.',
    tint: '#ff9b88',
  },
  {
    id: 'meteofrance_seamless',
    code: 'ARO',
    name: 'ARPEGE / AROME',
    agency: 'Météo-France',
    coverage: 'Regional+',
    description: 'France’s forecast models. Very high detail over France and western Europe.',
    tint: '#67b7ff',
  },
  {
    id: 'ukmo_seamless',
    code: 'UKMO',
    name: 'UKMO',
    agency: 'UK Met Office',
    coverage: 'Regional+',
    description: 'The UK Met Office model. Fine resolution around the UK, with global coverage.',
    tint: '#f5a8d0',
  },
  {
    id: 'jma_seamless',
    code: 'JMA',
    name: 'JMA',
    agency: 'Japan Meteorological Agency',
    coverage: 'Regional+',
    description: 'Japan’s national model. High detail around East Asia and the western Pacific.',
    tint: '#ff8e8e',
  },
  {
    id: 'bom_access_global',
    code: 'ACCESS',
    name: 'ACCESS-G',
    agency: 'Bureau of Meteorology · Australia',
    coverage: 'Global',
    description: 'Australia’s global model. A useful second opinion for the Southern Hemisphere.',
    tint: '#ffb56b',
  },
  {
    id: 'knmi_seamless',
    code: 'KNMI',
    name: 'KNMI',
    agency: 'Royal Netherlands Meteorological Institute',
    coverage: 'Regional+',
    description: 'The Dutch weather service model. Extra detail around the North Sea and Europe.',
    tint: '#6fe0ee',
  },
  {
    id: 'metno_seamless',
    code: 'MET',
    name: 'MET Norway',
    agency: 'Norwegian Meteorological Institute',
    coverage: 'Regional+',
    description: 'Nordic high-resolution forecasts, with ECMWF filling in the rest of the world.',
    tint: '#9fd0ff',
  },
];

/** Models that can be requested from Open-Meteo (everything except the automatic picker). */
export const REAL_MODELS = MODELS.filter((m) => m.id !== 'current_accurate');

export const DEFAULT_MODEL: ModelId = 'best_match';

export function getModel(id: string | null | undefined): ForecastModel {
  return MODELS.find((model) => model.id === id) ?? REAL_MODELS[0];
}

export function isModelId(value: unknown): value is ModelId {
  return typeof value === 'string' && MODELS.some((model) => model.id === value);
}
