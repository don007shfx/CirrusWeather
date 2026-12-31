import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Moon, MoonStar, Telescope, Sunrise, Sunset } from 'lucide-react';
import type { ForecastData, Units } from '../lib/api';
import type { LastYear, RecordTemps } from '../lib/extras';
import { moonInfo } from '../lib/moon';
import {
  daylightMinutes,
  formatDuration,
  monthDayLabel,
  moonlightMinutes,
  moonPeakTime,
  sunPeakTime,
} from '../lib/sky';
import { tempText, tempUnitLabel, windText, windUnitLabel } from '../lib/units';
import {
  formatClockRange,
  formatClockTime,
  formatHour,
  formatLongDate,
  formatRecordDate,
  goldenHoursForDay,
  skyTheme,
  weatherInfo,
  weekdayShort,
  windDirection,
  type GoldenDay,
  type TimeFormat,
} from '../lib/weather';
import { buildTwDay, GoldenHourSheet, type GoldenScheduleDay, type TwDay } from './GoldenHourSheet';
import { MoonPhase } from './Moon';
import { MoonSheet } from './MoonSheet';
import { SkySheet, type SkyScheduleDay } from './SkySheet';
import { WeatherIcon } from './WeatherIcon';

interface HeroProps {
  data: ForecastData;
  units: Units;
  lastYear: LastYear | null;
  records: RecordTemps | null;
  timeFormat: TimeFormat;
  onToggleTimeFormat: () => void;
  /** Simple view: no moon, last-year or golden-hour details; temp, high/low and update time sit under the date. */
  simple: boolean;
  milkyWay?: { line: string; onOpen: () => void } | null;
  /** Where the Moon and Golden hour tiles are drawn (inside the Conditions grid). */
  tilesSlot?: HTMLElement | null;
}

interface ClockParts {
  hh: string;
  mm: string;
  ss: string;
  date: string;
}

interface NextGolden {
  /** "This Morning", "This Evening", "Tomorrow Morning" or "<Day> Morning". */
  descriptor: string;
  window: GoldenDay['morning'];
  ongoing: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function readClock(now: Date, timeZone: string, offsetSeconds: number): ClockParts {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return {
      hh: get('hour'),
      mm: get('minute'),
      ss: get('second'),
      date: `${get('year')}-${get('month')}-${get('day')}`,
    };
  } catch {
    const shifted = new Date(now.getTime() + offsetSeconds * 1000);
    return {
      hh: pad(shifted.getUTCHours()),
      mm: pad(shifted.getUTCMinutes()),
      ss: pad(shifted.getUTCSeconds()),
      date: shifted.toISOString().slice(0, 10),
    };
  }
}

/** Canadian wind chill in °C: valid at 10 °C or colder with wind of 4.8 km/h or more. */
function windChillC(t: number | null | undefined, kmh: number | null | undefined): number | null {
  if (typeof t !== 'number' || typeof kmh !== 'number' || !Number.isFinite(t) || !Number.isFinite(kmh)) return null;
  if (t > 10 || kmh < 4.8) return null;
  const v = Math.pow(kmh, 0.16);
  return 13.12 + 0.6215 * t - 11.37 * v + 0.3965 * t * v;
}

export function Hero({ data, units, lastYear, records, timeFormat, onToggleTimeFormat, simple, milkyWay, tilesSlot }: HeroProps) {
  const [now, setNow] = useState(() => new Date());
  const [goldenOpen, setGoldenOpen] = useState(false);
  const [skyOpen, setSkyOpen] = useState(false);
  const [moonOpen, setMoonOpen] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clock = readClock(now, data.timezone, data.utcOffsetSeconds);
  const index = Math.min(data.currentHourIndex, data.hourly.time.length - 1);
  const temp = data.hourly.temperature_2m[index];
  const feelsApparent = data.hourly.apparent_temperature[index];
  const humidity = data.hourly.relative_humidity_2m[index];
  const windSpeed = data.hourly.wind_speed_10m[index];
  // Environment Canada wind chill (cold, breezy air) when it applies; otherwise the model's feels-like.
  const feels = windChillC(temp, windSpeed) ?? feelsApparent;
  const windDir = data.hourly.wind_direction_10m[index];
  const code = data.hourly.weather_code[index];
  const isDayValue = data.hourly.is_day[index];
  const isDay = typeof isDayValue === 'number' ? isDayValue === 1 : Number(clock.hh) >= 6 && Number(clock.hh) < 19;
  const info = weatherInfo(code);
  const theme = skyTheme(code, isDay);
  const moon = moonInfo(now);

  const dayIndex = data.todayIndex;
  const high = data.daily.temperature_2m_max[dayIndex] ?? data.daily.temperature_2m_max[dayIndex + 1];
  const low = data.daily.temperature_2m_min[dayIndex] ?? data.daily.temperature_2m_min[dayIndex + 1];

  const timeOrDash = (iso: string) => (iso.includes('T') ? formatHour(iso, timeFormat) : '—');
  const clockOrDash = (clock: string) => (clock ? formatClockTime(clock, timeFormat) : '—');

  // Sun and moon schedule for today and the next 13 days (14 days in total).
  const skySchedule: SkyScheduleDay[] = [];
  for (let offset = 0; offset < 14; offset += 1) {
    const dateIndex = dayIndex + offset;
    const date = data.daily.time[dateIndex];
    if (!date) continue;
    const sunriseIso = data.daily.sunrise[dateIndex] ?? '';
    const sunsetIso = data.daily.sunset[dateIndex] ?? '';
    const moonriseIso = data.daily.moonrise?.[dateIndex] ?? '';
    const moonsetIso = data.daily.moonset?.[dateIndex] ?? '';
    const sunPeak = sunPeakTime(date, data.place.longitude, data.timezone, data.utcOffsetSeconds);
    const moonPeak = moonPeakTime(date, data.place.longitude, data.timezone, data.utcOffsetSeconds);
    skySchedule.push({
      date,
      label: offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : weekdayShort(date),
      dateLabel: monthDayLabel(date),
      sunrise: timeOrDash(sunriseIso),
      sunset: timeOrDash(sunsetIso),
      sunPeak: clockOrDash(sunPeak),
      moonrise: timeOrDash(moonriseIso),
      moonset: timeOrDash(moonsetIso),
      moonPeak: clockOrDash(moonPeak),
      daylight: formatDuration(daylightMinutes(sunriseIso, sunsetIso)),
      moonlight: formatDuration(
        moonlightMinutes(
          date,
          moonriseIso,
          moonsetIso,
          data.place.latitude,
          data.place.longitude,
          data.timezone,
          data.utcOffsetSeconds,
        ),
      ),
    });
  }
  const todaySky = skySchedule[0];
  const sunrise = todaySky?.sunrise ?? '—';
  const sunset = todaySky?.sunset ?? '—';
  const sunPeak = todaySky?.sunPeak ?? '—';
  const moonrise = todaySky?.moonrise ?? '—';
  const moonset = todaySky?.moonset ?? '—';
  const moonPeak = todaySky?.moonPeak ?? '—';
  const daylight = todaySky?.daylight ?? '';
  const moonlight = todaySky?.moonlight ?? '';

  // Golden hour schedule for today and the next six days, plus the next window.
  const goldenSchedule: GoldenScheduleDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const dateIndex = dayIndex + offset;
    const date = data.daily.time[dateIndex];
    if (!date) continue;
    const golden = goldenHoursForDay(
      date,
      data.place.latitude,
      data.daily.sunrise[dateIndex] ?? '',
      data.daily.sunset[dateIndex] ?? '',
    );
    if (!golden) continue;
    goldenSchedule.push({ ...golden, offset, label: offset === 0 ? 'Today' : weekdayShort(date) });
  }

  // Work out the golden hour and twilight page once the app has settled, and again for a new place.
  const [twDays, setTwDays] = useState<TwDay[] | null>(null);
  const twKey = `${data.place.latitude},${data.place.longitude},${data.daily.time[0]},${dayIndex}`;
  useEffect(() => {
    setTwDays(null);
    let dead = false;
    let timer = 0;
    const list = goldenSchedule;
    const out: TwDay[] = [];
    const step = () => {
      if (dead) return;
      if (out.length >= list.length) {
        setTwDays(out);
        return;
      }
      out.push(buildTwDay(list[out.length], data));
      timer = window.setTimeout(step, 40);
    };
    timer = window.setTimeout(step, 600);
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [twKey]);

  const localNowIso = `${clock.date}T${clock.hh}:${clock.mm}`;
  let nextGolden: NextGolden | null = null;
  for (const day of goldenSchedule) {
    for (const part of ['morning', 'evening'] as const) {
      const window = day[part];
      const endIso = `${day.date}T${window.end}`;
      if (endIso <= localNowIso) continue;
      const partLabel = part === 'morning' ? 'Morning' : 'Evening';
      nextGolden = {
        descriptor:
          day.offset === 0
            ? `This ${partLabel}`
            : day.offset === 1
              ? `Tomorrow ${partLabel}`
              : `${day.label} ${partLabel}`,
        window,
        ongoing: `${day.date}T${window.start}` <= localNowIso,
      };
      break;
    }
    if (nextGolden) break;
  }
  const goldenRange = nextGolden
    ? nextGolden.ongoing
      ? `Now to ${formatClockTime(nextGolden.window.end, timeFormat)}`
      : formatClockRange(nextGolden.window.start, nextGolden.window.end, timeFormat, ' to ')
    : '–';

  const tempDisplay = tempText(temp, units);
  const feelsDisplay = tempText(feels, units);
  const windDisplay = windText(windSpeed, units);
  const longDate = clock.date ? formatLongDate(clock.date) : '';
  const [weekday, dayMonth] = longDate.split(', ');
  const year = clock.date ? clock.date.slice(0, 4) : '';

  const clockHour = Number(clock.hh);
  const clock12 = clockHour % 12 === 0 ? 12 : clockHour % 12;
  const clockMain = timeFormat === '12' ? `${clock12}:${clock.mm}` : `${clock.hh}:${clock.mm}`;
  const clockSuffix = timeFormat === '12' ? `${clock.ss} ${clockHour >= 12 ? 'PM' : 'AM'}` : clock.ss;
  const clockLabel = `Local time ${formatClockTime(`${clock.hh}:${clock.mm}`, timeFormat)}:${clock.ss}`;
  const nextFormat: TimeFormat = timeFormat === '12' ? '24' : '12';

  return (
    <section className={`hero hero--${theme}${simple ? ' hero--simple' : ''}`} aria-label="Current weather">
      <div className="hero-top">
        <div className="hero-clock">
          <span className="hero-clock-label">
            <i className="live-dot" /> Local time
          </span>
          <button
            type="button"
            className="hero-clock-time hero-clock-toggle"
            onClick={onToggleTimeFormat}
            aria-label={`${clockLabel}. Press to switch to ${nextFormat}-hour time`}
            title={`Switch to ${nextFormat}-hour time`}
          >
            <span>{clockMain}</span>
            <small>:{clockSuffix}</small>
          </button>
        </div>
        <div className="hero-top-side">
          <div className="hero-date">
            <span className="hero-date-weekday">{weekday}</span>
            <span className="hero-date-day">{dayMonth}</span>
            {year && <span className="hero-date-year">{year}</span>}
          </div>
        </div>
      </div>

      {simple ? (
        <div className="hero-simple-row">
          <div className="hero-simple-left">
            <span className="hero-simple-bg" aria-hidden="true">
              <WeatherIcon symbol={info.symbol} isDay={isDay} size={150} animated />
            </span>
            <div className="hero-simple-main">
              <div className="hero-simple-temp" aria-label={`${tempDisplay} degrees ${tempUnitLabel(units)}`}>
                {tempDisplay}
                <span>°</span>
              </div>
              <div
                className="hero-simple-hilo"
                aria-label={`High ${tempText(high, units)} degrees, low ${tempText(low, units)} degrees`}
              >
                <span>
                  <small>H</small> {tempText(high, units)}°
                </span>
                <span>
                  <small>L</small> {tempText(low, units)}°
                </span>
              </div>
            </div>
          </div>
          <div className="hero-simple-right">
            <div className="hero-condition">{info.label}</div>
            <div className="hero-sub hero-sub--feels">Feels like {feelsDisplay}°</div>
            <div className="hero-sub">Humidity {typeof humidity === 'number' ? `${Math.round(humidity)}%` : '–'}</div>
            <div className="hero-sub">
              Wind {windDisplay} {windUnitLabel(units)} {windDirection(windDir)}
            </div>
            <div className="hero-sub">Peak Sun at {sunPeak}</div>
          </div>
        </div>
      ) : (
        <div className="hero-body">
          <div className="hero-main-col">
            <div className="hero-spacer" aria-hidden="true" />
            <div className="hero-temp-col">
              <span className="hero-cond-bg" aria-hidden="true">
                <WeatherIcon symbol={info.symbol} isDay={isDay} size={168} animated />
              </span>
              <div className="hero-temp" aria-label={`${tempDisplay} degrees ${tempUnitLabel(units)}`}>
                {tempDisplay}
                <span>°</span>
              </div>
              <div className="hero-hilo" aria-label={`High ${tempText(high, units)} degrees, low ${tempText(low, units)} degrees`}>
                <span>
                  <small>H</small> {tempText(high, units)}°
                </span>
                <span>
                  <small>L</small> {tempText(low, units)}°
                </span>
              </div>
            </div>
            <div className="hero-spacer" aria-hidden="true" />
            <div className="hero-copy">
              <div className="hero-condition">{info.label}</div>
              <div className="hero-sub hero-sub--feels">Feels like {feelsDisplay}°</div>
              <div className="hero-sub">Humidity {typeof humidity === 'number' ? `${Math.round(humidity)}%` : '–'}</div>
              <div className="hero-sub">
                Wind {windDisplay} {windUnitLabel(units)} {windDirection(windDir)}
              </div>
              <div className="hero-sub hero-sub--peak">Peak Sun at {sunPeak}</div>
            </div>
          </div>
          <div className="hero-side-col">
            <div className="hero-sky">
              <button
                type="button"
                className="hero-moon-btn"
                onClick={() => setMoonOpen(true)}
                aria-label={`${moon.name}, ${moon.percentLit}% lit. Open moon phases`}
              >
                <span className="hero-sky-glyphs">
                  <MoonPhase
                    size={56}
                    illumination={moon.illumination}
                    waxing={moon.waxing}
                    view={{ epoch: now.getTime() / 1000, latitude: data.place.latitude, longitude: data.place.longitude }}
                  />
                </span>
                <span className="hero-moon-text">
                <strong>{moon.name}</strong>
                <span>
                  {moon.daysToFull === 0
                    ? 'Full moon today'
                    : `Full moon in ${moon.daysToFull} ${moon.daysToFull === 1 ? 'day' : 'days'}`}
                </span>
                <span>Peak Moon at {moonPeak}</span>
                <span>{moon.percentLit}% lit</span>
                </span>
              </button>
            </div>
            <button
              type="button"
              className="hero-golden"
              onClick={() => setGoldenOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={goldenOpen}
              aria-label={
                nextGolden
                  ? `Next golden hour ${nextGolden.descriptor.toLowerCase()}, ${goldenRange}. Open daily schedule`
                  : 'Next golden hour unavailable. Open daily schedule'
              }
            >
              <span className="hero-side-label">Next golden hour</span>
              <strong>{goldenRange}</strong>
              <span className="hero-side-sub">
                {nextGolden ? nextGolden.descriptor : 'Unavailable'}
                <ChevronRight size={11} aria-hidden="true" />
              </span>
            </button>
            <div
              className="hero-records"
              aria-label={
                records
                  ? `Record high ${tempText(records.high, units)} degrees on ${formatRecordDate(records.highDate)}, record low ${tempText(records.low, units)} degrees on ${formatRecordDate(records.lowDate)}`
                  : 'Record temperatures unavailable'
              }
            >
              <span className="hero-record">
                <span className="hero-record-label">Record High</span>
                <strong>{records ? `${tempText(records.high, units)}°` : '–'}</strong>
                {records && <span className="hero-record-date">{formatRecordDate(records.highDate)}</span>}
              </span>
              <span className="hero-record">
                <span className="hero-record-label">Record Low</span>
                <strong>{records ? `${tempText(records.low, units)}°` : '–'}</strong>
                {records && <span className="hero-record-date">{formatRecordDate(records.lowDate)}</span>}
              </span>
            </div>
            <div
              className="hero-lastyear"
              aria-label={
                lastYear
                  ? `Last year high ${tempText(lastYear.high, units)} degrees, low ${tempText(lastYear.low, units)} degrees`
                  : 'Last year temperatures unavailable'
              }
            >
              <span className="hero-lastyear-label">Last year</span>
              <span>
                <small>H</small> {lastYear ? `${tempText(lastYear.high, units)}°` : '–'}
              </span>
              <span>
                <small>L</small> {lastYear ? `${tempText(lastYear.low, units)}°` : '–'}
              </span>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className="hero-sun"
        onClick={() => setSkyOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={skyOpen}
        aria-label={
          simple
            ? `Sunrise ${sunrise}, sunset ${sunset}${daylight ? `, ${daylight} daylight` : ''}. Open 14-day sun and moon schedule`
            : `Sunrise ${sunrise}, sunset ${sunset}${daylight ? `, ${daylight} daylight` : ''}, moonrise ${moonrise}, moonset ${moonset}${moonlight ? `, ${moonlight} moonlight` : ''}. Open 14-day sun and moon schedule`
        }
      >
        <span className="hero-sun-row">
          <span>
            <Sunrise size={14} className="sun-icon" /> {sunrise} sunrise
          </span>
          <span>
            <Sunset size={14} className="sun-icon" /> {sunset} sunset
          </span>
          {daylight && (
            <span className="hero-daylight">
              {daylight}
              {simple && <ChevronRight size={11} className="hero-sun-chevron" aria-hidden="true" />}
            </span>
          )}
        </span>
        {!simple && (
          <span className="hero-sun-row">
            <span>
              <MoonStar size={14} className="moon-icon" /> {moonrise} moonrise
            </span>
            <span>
              <Moon size={14} className="moon-icon" /> {moonset} moonset
            </span>
            {moonlight && (
              <span className="hero-daylight">
                {moonlight}
                <ChevronRight size={11} className="hero-sun-chevron" aria-hidden="true" />
              </span>
            )}
          </span>
        )}
      </button>

      {tilesSlot && createPortal(
        <>
          <button
            type="button"
            className="hero-tile hero-tile-moon"
            onClick={() => setMoonOpen(true)}
            aria-haspopup="dialog"
            aria-label={`${moon.name}, ${moon.percentLit}% lit. Open moon phases`}
          >
            <span className="hero-tile-art">
              <MoonPhase
                size={44}
                illumination={moon.illumination}
                waxing={moon.waxing}
                view={{ epoch: now.getTime() / 1000, latitude: data.place.latitude, longitude: data.place.longitude }}
              />
            </span>
            <span className="hero-tile-text">
              <span className="hero-tile-label">Moon</span>
              <strong>{moon.name}</strong>
              <span>{moon.percentLit}% lit</span>
            </span>
            <ChevronRight size={14} className="hero-tile-chev" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="hero-tile hero-tile-golden"
            onClick={() => setGoldenOpen(true)}
            aria-haspopup="dialog"
            aria-label={nextGolden ? `Golden hour ${nextGolden.descriptor.toLowerCase()}, ${goldenRange}. Open golden hour and twilight` : 'Golden hour unavailable. Open golden hour and twilight'}
          >
            <span className="hero-tile-art hero-tile-sun" aria-hidden="true"><Sunset size={30} /></span>
            <span className="hero-tile-text">
              <span className="hero-tile-label">Golden hour</span>
              <strong>{goldenRange}</strong>
              <span>{nextGolden ? nextGolden.descriptor : 'Unavailable'}</span>
            </span>
            <ChevronRight size={14} className="hero-tile-chev" aria-hidden="true" />
          </button>
        </>,
        tilesSlot,
      )}

      {!simple && milkyWay && (
        <button type="button" className="hero-sun hero-mw" onClick={milkyWay.onOpen} aria-haspopup="dialog" aria-label={`Milky Way core ${milkyWay.line}. Open planner`}>
          <span className="hero-sun-row">
            <span>
              <Telescope size={14} className="moon-icon" /> Milky Way core {milkyWay.line}
            </span>
            <span className="hero-daylight">
              <ChevronRight size={11} className="hero-sun-chevron" aria-hidden="true" />
            </span>
          </span>
        </button>
      )}

      <GoldenHourSheet
        open={goldenOpen}
        schedule={goldenSchedule}
        days={twDays}
        data={data}
        timeFormat={timeFormat}
        placeName={data.place.name}
        onClose={() => setGoldenOpen(false)}
      />

      <MoonSheet open={moonOpen} data={data} timeFormat={timeFormat} onClose={() => setMoonOpen(false)} />

      <SkySheet
        open={skyOpen}
        schedule={skySchedule}
        placeName={data.place.name}
        onClose={() => setSkyOpen(false)}
      />
    </section>
  );
}
