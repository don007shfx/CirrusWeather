import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Droplets,
  History,
  Info,
  MapPin,
  Wind,
} from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import { accuracyColor, type ForecastAccuracy } from '../lib/extras';
import type { ForecastModel } from '../lib/models';
import {
  convertPrecip,
  convertTemp,
  precipUnitLabel,
  tempText,
  tempUnitLabel,
  windText,
  windUnitLabel,
} from '../lib/units';
import {
  dayDiff,
  formatDayLabel,
  formatHour,
  formatHourLabel,
  formatLongDate,
  hexToRgba,
  formatRelativeDay,
  formatShortDate,
  shiftDate,
  weatherInfo,
  weekdayShort,
  windDirection,
  type TimeFormat,
} from '../lib/weather';
import { HourlyChart, TrendChart, type HourlyPoint, type TrendPoint } from './Charts';
import { LongRangeOutlook } from './LongRangeOutlook';
import { WeatherIcon } from './WeatherIcon';

interface ForecastViewProps {
  data: ForecastData;
  model: ForecastModel;
  units: Units;
  accuracy: ForecastAccuracy | null;
  onOpenModel: () => void;
  timeFormat: TimeFormat;
  /** Long-Range Outlook: 4 months week by week and a 45-day summary. */
  longRange: boolean;
  /** Pull in the device location and switch the app to it. */
  onLocate: () => void;
  locating: boolean;
}

type Horizon = 7 | 16;
type Period = 'upcoming' | 'lookback';
type HistoryMode = 'hourly' | 'daily';

interface DayPoint {
  date: string;
  code: number;
  high: number;
  low: number;
  precipProb: number;
  precipSum: number;
  windMax: number;
}

interface HourPoint {
  time: string;
  temp: number;
  code: number;
  precipProb: number;
  precip: number;
  windSpeed: number;
  windDir: number;
  isDay: boolean;
}

function finiteOr(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function buildDays(data: ForecastData, indices: number[]): DayPoint[] {
  const highs = indices.map((i) => data.daily.temperature_2m_max[i]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const lows = indices.map((i) => data.daily.temperature_2m_min[i]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const fallbackHigh = highs.length ? Math.max(...highs) : 0;
  const fallbackLow = lows.length ? Math.min(...lows) : 0;
  return indices
    .filter((i) => i >= 0 && i < data.daily.time.length)
    .map((i) => ({
      date: data.daily.time[i],
      code: finiteOr(data.daily.weather_code[i], 3),
      high: finiteOr(data.daily.temperature_2m_max[i], fallbackHigh),
      low: finiteOr(data.daily.temperature_2m_min[i], fallbackLow),
      precipProb: finiteOr(data.daily.precipitation_probability_max[i], 0),
      precipSum: finiteOr(data.daily.precipitation_sum[i], 0),
      windMax: finiteOr(data.daily.wind_speed_10m_max[i], 0),
    }));
}

function buildHours(data: ForecastData, date: string): HourPoint[] {
  const indices: number[] = [];
  data.hourly.time.forEach((time, index) => {
    if (time.startsWith(date)) indices.push(index);
  });
  const temps = indices.map((i) => data.hourly.temperature_2m[i]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const fallbackTemp = temps.length ? temps[Math.floor(temps.length / 2)] : 0;
  return indices.map((i) => {
    const rawIsDay = data.hourly.is_day[i];
    const hour = Number(data.hourly.time[i].slice(11, 13));
    return {
      time: data.hourly.time[i],
      temp: finiteOr(data.hourly.temperature_2m[i], fallbackTemp),
      code: finiteOr(data.hourly.weather_code[i], 3),
      precipProb: finiteOr(data.hourly.precipitation_probability[i], 0),
      precip: finiteOr(data.hourly.precipitation[i], 0),
      windSpeed: finiteOr(data.hourly.wind_speed_10m[i], 0),
      windDir: finiteOr(data.hourly.wind_direction_10m[i], 0),
      isDay: typeof rawIsDay === 'number' ? rawIsDay === 1 : hour >= 6 && hour < 19,
    };
  });
}

function precipText(value: number, unit: string): string {
  if (!value) return `0 ${unit}`;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

interface DayListProps {
  days: DayPoint[];
  todayDate: string;
  units: Units;
  selectedIndex: number;
  onSelect: (index: number) => void;
}

function DayList({ days, todayDate, units, selectedIndex, onSelect }: DayListProps) {
  const highMax = Math.max(...days.map((d) => d.high));
  const lowMin = Math.min(...days.map((d) => d.low));
  const span = Math.max(1, highMax - lowMin);
  const today = todayDate;

  return (
    <ul className="day-list">
      {days.map((day, index) => {
        const info = weatherInfo(day.code);
        const label = formatDayLabel(day.date, today);
        const isToday = dayDiff(day.date, today) === 0;
        const left = ((day.low - lowMin) / span) * 100;
        const width = Math.max(10, ((day.high - day.low) / span) * 100);
        return (
          <li key={day.date}>
            <button
              type="button"
              className={`day-row ${index === selectedIndex ? 'is-selected' : ''}`}
              onClick={() => onSelect(index)}
              aria-pressed={index === selectedIndex}
              aria-label={`${label}, ${formatShortDate(day.date)}: ${info.label}, high ${tempText(day.high, units)} degrees, low ${tempText(day.low, units)} degrees`}
            >
              <span className="day-date">
                <strong className={isToday ? 'is-today' : ''}>{label}</strong>
                <small>{formatShortDate(day.date)}</small>
              </span>
              <span className="day-icon">
                <WeatherIcon symbol={info.symbol} isDay size={38} />
              </span>
              <span className="day-info">
                <span className="day-cond">{info.label}</span>
                <span className="day-meta">
                  <span className="day-rain">
                    <Droplets size={11} />
                    {Math.round(day.precipProb)}%
                  </span>
                  <span className="range-track" aria-hidden="true">
                    <span className="range-fill" style={{ left: `${left}%`, width: `${width}%` }} />
                  </span>
                </span>
              </span>
              <span className="day-temps">
                <strong>{tempText(day.high, units)}°</strong>
                <small>{tempText(day.low, units)}°</small>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ForecastView({ data, model, units, accuracy, onOpenModel, timeFormat, longRange, onLocate, locating }: ForecastViewProps) {
  const [horizon, setHorizon] = useState<Horizon>(7);
  const [period, setPeriod] = useState<Period>('upcoming');
  const [historyMode, setHistoryMode] = useState<HistoryMode>('hourly');
  const [historyDaysAgo, setHistoryDaysAgo] = useState(1);
  const [trendSelected, setTrendSelected] = useState(0);
  const [pastSelected, setPastSelected] = useState<number>(6);
  const [selectedHour, setSelectedHour] = useState(12);
  const chipsRef = useRef<HTMLDivElement>(null);
  const activeChipRef = useRef<HTMLButtonElement>(null);
  const trendRef = useRef<HTMLElement>(null);

  const todayDate = data.localDate;
  const accuracy24 = accuracy && accuracy.last24 != null ? `${accuracy.last24}%` : '–';
  const accuracy7 = accuracy && accuracy.last7 != null ? `${accuracy.last7}%` : '–';
  const accuracy24Color = accuracyColor(accuracy?.last24);
  const accuracy7Color = accuracyColor(accuracy?.last7);

  // Reset selections when the place changes so old selections never point at new data.
  useEffect(() => {
    setTrendSelected(0);
    setHistoryDaysAgo(1);
    setPastSelected(horizon - 1);
    setSelectedHour(12);
  }, [data.place.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const upcomingDays = useMemo(() => {
    const indices = Array.from({ length: horizon }, (_, offset) => data.todayIndex + offset);
    return buildDays(data, indices);
  }, [data, horizon]);

  const pastIndices = useMemo(
    () => Array.from({ length: horizon }, (_, offset) => data.todayIndex - horizon + offset),
    [data, horizon],
  );
  const pastDays = useMemo(() => buildDays(data, pastIndices), [data, pastIndices]);

  const safeTrendSelected = Math.min(Math.max(trendSelected, 0), Math.max(upcomingDays.length - 1, 0));
  const safePastSelected = Math.min(Math.max(pastSelected, 0), Math.max(pastDays.length - 1, 0));

  const historyDate = shiftDate(todayDate, -historyDaysAgo);
  const hours = useMemo(() => buildHours(data, historyDate), [data, historyDate]);
  const safeHour = Math.min(Math.max(selectedHour, 0), Math.max(hours.length - 1, 0));

  const scrollToTrend = () => {
    // Every press of 7 days, 2 weeks or longer scrolls up to the Temperature trend on phones.
    window.setTimeout(() => {
      const panel = trendRef.current;
      if (panel && window.matchMedia('(max-width: 700px)').matches) {
        const top = panel.getBoundingClientRect().top + window.scrollY - 12;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
    }, 60);
  };

  const changeHorizon = (next: Horizon) => {
    if (horizon === next) {
      scrollToTrend();
      return;
    }
    setHorizon(next);
    setTrendSelected(0);
    setHistoryDaysAgo(1);
    setPastSelected(next - 1);
    setSelectedHour(12);
    scrollToTrend();
  };

  const changeHistoryMode = (next: HistoryMode) => {
    setHistoryMode(next);
  };

  const goToDay = (n: number) => {
    setHistoryDaysAgo(Math.min(horizon, Math.max(1, n)));
    setSelectedHour(12);
  };

  // Keep the selected day chip in view inside its own scroller (never scroll the page).
  useEffect(() => {
    if (period !== 'lookback' || historyMode !== 'hourly') return;
    const scroller = chipsRef.current;
    const chip = activeChipRef.current;
    if (!scroller || !chip) return;
    const target = chip.offsetLeft - scroller.clientWidth / 2 + chip.clientWidth / 2;
    scroller.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [historyDaysAgo, historyMode, horizon, period]);

  const trendPoints: TrendPoint[] = upcomingDays.map((day, index) => ({
    label: index === 0 ? 'Today' : weekdayShort(day.date),
    high: convertTemp(day.high, units),
    low: convertTemp(day.low, units),
  }));
  const pastPoints: TrendPoint[] = pastDays.map((day, index) => ({
    label: horizon <= 7 || index % 3 === 0 || index === pastDays.length - 1 ? formatShortDate(day.date) : '',
    high: convertTemp(day.high, units),
    low: convertTemp(day.low, units),
  }));

  const hourlyChartPoints: HourlyPoint[] = hours.map((hour) => ({
    label: formatHourLabel(hour.time, timeFormat),
    temp: convertTemp(hour.temp, units),
    precip: hour.precipProb,
  }));

  const selectedTrendDay = upcomingDays[safeTrendSelected];
  const selectedPastDay = pastDays[safePastSelected];
  const selectedPastDaysAgo = pastDays.length - safePastSelected;
  const selectedHourPoint = hours[safeHour];
  const trendRangeLabel = horizon === 7 ? 'Next 7 days' : 'Next 16 days';
  const pastRangeLabel = horizon === 7 ? 'Past 7 days' : 'Past 16 days';

  return (
    <div className="tab-view forecast-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">{longRange ? 'Long-range' : 'Outlook'}</span>
          <h1>{longRange ? 'Outlook' : 'Forecast'}</h1>
        </div>
        <button
          type="button"
          className={`place-chip place-chip-btn ${locating ? 'is-locating' : ''}`}
          onClick={onLocate}
          disabled={locating}
          aria-label={`Use my current location (now ${data.place.name})`}
          title="Tap to use my current location"
        >
          {locating ? <span className="spinner small" /> : <MapPin size={13} />}
          {data.place.name}
        </button>
      </div>

      {longRange ? (
        <LongRangeOutlook data={data} units={units} />
      ) : (
        <>
      <button className="inline-model forecast-model" onClick={onOpenModel}>
        <span
          className="model-badge forecast-model-badge"
          style={{
            color: model.tint,
            background: hexToRgba(model.tint, 0.14),
            borderColor: hexToRgba(model.tint, 0.32),
          }}
        >
          {model.code}
        </span>
        <span className="inline-model-text forecast-model-text">
          <span className="forecast-model-name">
            <strong>{model.name}</strong>
          </span>
          <span
            className="forecast-model-tally"
            aria-label={`Accuracy over last 24 hours ${accuracy24}, over last 7 days ${accuracy7}`}
          >
            <span>
              24 h <b style={{ color: accuracy24Color }}>{accuracy24}</b>
            </span>
            <span>
              7 days <b style={{ color: accuracy7Color }}>{accuracy7}</b>
            </span>
          </span>
        </span>
        <span className="change-label">
          Change <ChevronRight size={14} />
        </span>
      </button>

      <div className="segmented horizon-seg" role="group" aria-label="Forecast range">
        <button
          type="button"
          className={horizon === 7 ? 'is-active' : ''}
          aria-pressed={horizon === 7}
          onClick={() => changeHorizon(7)}
        >
          <strong>7 days</strong>
          <span>One week ahead</span>
        </button>
        <button
          type="button"
          className={horizon === 16 ? 'is-active' : ''}
          aria-pressed={horizon === 16}
          onClick={() => changeHorizon(16)}
        >
          <strong>2 weeks +</strong>
          <span>16-day outlook</span>
        </button>
      </div>

      <div className="period-switch" role="tablist" aria-label="Forecast period">
        <button
          type="button"
          role="tab"
          aria-selected={period === 'upcoming'}
          className={period === 'upcoming' ? 'is-active' : ''}
          onClick={() => setPeriod('upcoming')}
        >
          <CalendarDays size={16} />
          Upcoming
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={period === 'lookback'}
          className={period === 'lookback' ? 'is-active' : ''}
          onClick={() => setPeriod('lookback')}
        >
          <History size={16} />
          Look back
        </button>
      </div>

      {period === 'upcoming' ? (
        <>
          <section className="panel trend-panel" ref={trendRef}>
            <div className="panel-head">
              <div>
                <h2>Temperature trend</h2>
                <p>{trendRangeLabel} · daily high and low</p>
              </div>
              <div className="chart-legend">
                <span>
                  <i className="dot high" /> High
                </span>
                <span>
                  <i className="dot low" /> Low
                </span>
              </div>
            </div>
            <TrendChart points={trendPoints} selectedIndex={safeTrendSelected} onSelect={setTrendSelected} />
            {selectedTrendDay && (
              <div className="chart-readout">
                <div className="readout-main">
                  <strong>
                    {formatDayLabel(selectedTrendDay.date, todayDate)} · {formatShortDate(selectedTrendDay.date)}
                  </strong>
                  <span>{weatherInfo(selectedTrendDay.code).label}</span>
                </div>
                <div className="readout-side">
                  <span className="hi">
                    {tempText(selectedTrendDay.high, units)}° <small>high</small>
                  </span>
                  <span className="lo">
                    {tempText(selectedTrendDay.low, units)}° <small>low</small>
                  </span>
                </div>
              </div>
            )}
            <p className="chart-hint">Tap the chart or a day below to inspect it.</p>
          </section>

          <section className="panel day-list-panel">
            <div className="panel-head">
              <div>
                <h2>Day by day</h2>
                <p>{horizon === 7 ? 'The week ahead' : 'The next 16 days'}</p>
              </div>
              <span className="tiny-tag">{tempUnitLabel(units)}</span>
            </div>
            <DayList
              days={upcomingDays}
              todayDate={todayDate}
              units={units}
              selectedIndex={safeTrendSelected}
              onSelect={setTrendSelected}
            />
          </section>
        </>
      ) : (
        <section className="panel history-panel">
          <div className="panel-head">
            <div>
              <h2>Look back in time</h2>
              <p>{pastRangeLabel} · {horizon === 7 ? '7-day view' : '2 weeks + view'}</p>
            </div>
          </div>

          <div className="range-note">
            <Info size={14} />
            <span>
              Look-back range is {horizon} days, matching your <strong>{horizon === 7 ? '7 days' : '2 weeks +'}</strong> selection.
            </span>
          </div>

          <div className="mini-seg" role="tablist" aria-label="History detail">
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === 'hourly'}
              className={historyMode === 'hourly' ? 'is-active' : ''}
              onClick={() => changeHistoryMode('hourly')}
            >
              Hourly
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={historyMode === 'daily'}
              className={historyMode === 'daily' ? 'is-active' : ''}
              onClick={() => changeHistoryMode('daily')}
            >
              Daily
            </button>
          </div>

          {historyMode === 'hourly' ? (
            <>
              <div className="day-chips" ref={chipsRef} role="tablist" aria-label="Pick a past day">
                {Array.from({ length: horizon }, (_, offset) => horizon - offset).map((nDaysAgo) => {
                  const date = shiftDate(todayDate, -nDaysAgo);
                  const active = nDaysAgo === historyDaysAgo;
                  return (
                    <button
                      key={nDaysAgo}
                      ref={active ? activeChipRef : undefined}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`day-chip ${active ? 'is-active' : ''}`}
                      onClick={() => goToDay(nDaysAgo)}
                      aria-label={`${formatRelativeDay(nDaysAgo)}, ${formatLongDate(date)}`}
                    >
                      <span>{weekdayShort(date)}</span>
                      <strong>{date.slice(8, 10)}</strong>
                      <small>{formatShortDate(date).split(' ')[1]}</small>
                    </button>
                  );
                })}
              </div>

              <div className="day-nav">
                <button
                  type="button"
                  className="day-nav-btn"
                  disabled={historyDaysAgo >= horizon}
                  onClick={() => goToDay(historyDaysAgo + 1)}
                  aria-label="Go one day further back"
                >
                  <ChevronLeft size={20} />
                </button>
                <div className="day-nav-label">
                  <strong>{formatRelativeDay(historyDaysAgo)}</strong>
                  <span>{formatLongDate(historyDate)}</span>
                </div>
                <button
                  type="button"
                  className="day-nav-btn"
                  disabled={historyDaysAgo <= 1}
                  onClick={() => goToDay(historyDaysAgo - 1)}
                  aria-label="Go one day forward"
                >
                  <ChevronRight size={20} />
                </button>
              </div>

              {hours.length === 0 ? (
                <div className="chart-empty">No hourly history is available for this day.</div>
              ) : (
                <>
                  <div className="chart-head">
                    <div>
                      <h3>Hourly temperature</h3>
                      <p>24 hours · rain chance strip</p>
                    </div>
                    <div className="chart-legend">
                      <span>
                        <i className="dot high" /> Temp
                      </span>
                      <span>
                        <i className="dot rain" /> Rain %
                      </span>
                    </div>
                  </div>
                  <HourlyChart points={hourlyChartPoints} selectedIndex={safeHour} onSelect={setSelectedHour} />
                  {selectedHourPoint && (
                    <div className="chart-readout">
                      <div className="readout-main">
                        <strong>
                          {formatHour(selectedHourPoint.time, timeFormat)} · {weatherInfo(selectedHourPoint.code).label}
                        </strong>
                        <span>Rain chance {Math.round(selectedHourPoint.precipProb)}%</span>
                      </div>
                      <div className="readout-side">
                        <span className="hi">
                          {tempText(selectedHourPoint.temp, units)}° <small>at this hour</small>
                        </span>
                      </div>
                    </div>
                  )}

                  <h3 className="list-title">Hour by hour</h3>
                  <ul className="hour-list">
                    {hours.map((hour, index) => {
                      const info = weatherInfo(hour.code);
                      return (
                        <li key={hour.time}>
                          <button
                            type="button"
                            className={`hour-row ${index === safeHour ? 'is-selected' : ''}`}
                            onClick={() => setSelectedHour(index)}
                            aria-pressed={index === safeHour}
                            aria-label={`${formatHour(hour.time, timeFormat)}: ${info.label}, ${tempText(hour.temp, units)} degrees, rain chance ${Math.round(hour.precipProb)} percent`}
                          >
                            <span className="hour-time">{formatHour(hour.time, timeFormat)}</span>
                            <span className="hour-icon">
                              <WeatherIcon symbol={info.symbol} isDay={hour.isDay} size={32} />
                            </span>
                            <span className="hour-info">
                              <strong>{info.label}</strong>
                              <small>
                                <Wind size={11} /> {windText(hour.windSpeed, units)} {windUnitLabel(units)} {windDirection(hour.windDir)} ·{' '}
                                <Droplets size={11} /> {Math.round(hour.precipProb)}%
                              </small>
                            </span>
                            <span className="hour-temp">{tempText(hour.temp, units)}°</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </>
          ) : (
            <>
              <div className="chart-head">
                <div>
                  <h3>Daily highs and lows</h3>
                  <p>{pastRangeLabel} · oldest to newest</p>
                </div>
                <div className="chart-legend">
                  <span>
                    <i className="dot high" /> High
                  </span>
                  <span>
                    <i className="dot low" /> Low
                  </span>
                </div>
              </div>
              <TrendChart points={pastPoints} selectedIndex={safePastSelected} onSelect={setPastSelected} />
              {selectedPastDay && (
                <div className="chart-readout">
                  <div className="readout-main">
                    <strong>
                      {formatRelativeDay(selectedPastDaysAgo)} · {formatShortDate(selectedPastDay.date)}
                    </strong>
                    <span>
                      {weatherInfo(selectedPastDay.code).label} · Rain{' '}
                      {precipText(convertPrecip(selectedPastDay.precipSum, units), precipUnitLabel(units))}
                    </span>
                  </div>
                  <div className="readout-side">
                    <span className="hi">
                      {tempText(selectedPastDay.high, units)}° <small>high</small>
                    </span>
                    <span className="lo">
                      {tempText(selectedPastDay.low, units)}° <small>low</small>
                    </span>
                  </div>
                </div>
              )}
              <h3 className="list-title">Day by day</h3>
              <DayList
                days={pastDays}
                todayDate={todayDate}
                units={units}
                selectedIndex={safePastSelected}
                onSelect={setPastSelected}
              />
            </>
          )}
        </section>
      )}

        </>
      )}

      <p className="data-credit">
        {longRange
          ? 'Long-range data from Open-Meteo seasonal forecast (EC46 and SEAS5) · Normals from 10 years of ERA5 data'
          : `Forecast data from Open-Meteo · ${model.name}`}
      </p>
    </div>
  );
}
