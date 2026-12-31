import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { usePopup } from '../lib/usePopup';
import { formatClockRange, formatClockTime, type GoldenDay, type TimeFormat } from '../lib/weather';
import type { ForecastData } from '../lib/api';
import { clock } from '../lib/milkyWay';
import { placeCtx } from '../lib/milkyWaySummary';
import { skyComment, skyTone, skyWord, twilightDay, type TwilightDay, type TwilightPhase } from '../lib/twilight';

export interface GoldenScheduleDay extends GoldenDay {
  label: string;
  /** Days from today: 0 is today, 1 is tomorrow. */
  offset: number;
}

export interface TwDay { g: GoldenScheduleDay; t: TwilightDay | null }

/** Work out the twilight times for the whole week. */
export function buildTwDay(g: GoldenScheduleDay, data: ForecastData): TwDay {
  const idx = data.daily.time.indexOf(g.date);
  return { g, t: idx >= 0 ? twilightDay(g.date, placeCtx(data), data, idx, g) : null };
}

interface GoldenHourSheetProps {
  open: boolean;
  schedule: GoldenScheduleDay[];
  data: ForecastData;
  /** Times worked out ahead of time, so the page opens at once. */
  days?: TwDay[] | null;
  timeFormat: TimeFormat;
  placeName: string;
  onClose: () => void;
}

export function GoldenHourSheet({ open, schedule, data, days: ready, timeFormat, placeName, onClose }: GoldenHourSheetProps) {
  usePopup(open, onClose, '.tw-days');
  const [sel, setSel] = useState(0);
  const ctx = useMemo(() => placeCtx(data), [data]);
  // Open on today when a new place is set.
  useEffect(() => { setSel(0); }, [data.place.latitude, data.place.longitude]);

  const days = useMemo(() => {
    if (ready && ready.length) return ready;
    if (!open) return [];
    return schedule.map((g) => buildTwDay(g, data));
  }, [ready, open, schedule, data]);

  if (!open) return null;

  const cur = days[Math.min(sel, Math.max(0, days.length - 1))] ?? null;
  const fmt = (e: number | null) => (e === null ? '' : formatClockTime(clock(e, ctx), timeFormat));
  const range = (p: TwilightPhase) => (p.start === null || p.end === null || p.end <= p.start ? 'Does not occur on this day' : `${fmt(p.start)} to ${fmt(p.end)}`);

  const row = (p: TwilightPhase) => {
    const none = p.start === null || p.end === null || p.end <= p.start;
    return (
      <li key={`${p.part}${p.key}`} className={`tw-row tw-${p.key}`}>
        <span className="tw-bar" aria-hidden="true" />
        <div className="tw-main">
          <div className="tw-top">
            <strong>{p.name}</strong>
            <span className="tw-time">{range(p)}</span>
          </div>
          <small className="tw-sun">{p.sun}</small>
          {!none && (
            <div className="tw-sky">
              <span className={`tw-chip tw-chip-${skyTone(p.cloud)}`}>{skyWord(p.cloud)}{p.cloud !== null ? ` · ${Math.round(p.cloud)}% cloud` : ''}</span>
              <span className="tw-say">{skyComment(p.key, p.cloud)}</span>
            </div>
          )}
          <small className="tw-what">{p.what}</small>
        </div>
      </li>
    );
  };

  return createPortal(
    <div className="overlay golden-overlay" role="dialog" aria-modal="true" aria-label="Golden hour and twilight schedule">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="golden-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <div>
            <span className="eyebrow">Golden hour and twilight</span>
            <h2>Daily schedule</h2>
            <p>
              Golden hour and every kind of twilight for <strong>{placeName}</strong>, today and the next six days, with the sky forecast for each.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close golden hour schedule">
            <X size={20} />
          </button>
        </div>

        <div className="golden-sheet-body">
          {schedule.length === 0 || !cur ? (
            <p className="golden-sheet-empty">Golden hour times are not available for this place.</p>
          ) : (
            <>
              <div className="tw-days" role="tablist" aria-label="Day">
                {days.map(({ g }, i) => (
                  <button key={g.date} type="button" role="tab" aria-selected={i === sel} className={i === sel ? 'is-active' : ''} onClick={() => setSel(i)}>
                    {g.label}
                  </button>
                ))}
              </div>
              {cur.t ? (
                <>
                  <p className="tw-summary">{cur.t.summary}</p>
                  <h3 className="tw-h">Morning</h3>
                  <ul className="tw-list">{cur.t.morning.map((p) => row(p))}</ul>
                  <h3 className="tw-h">Evening</h3>
                  <ul className="tw-list">{cur.t.evening.map((p) => row(p))}</ul>
                </>
              ) : (
                <p className="golden-sheet-empty">Times are not available for this day.</p>
              )}

              <h3 className="tw-h">Golden hour this week</h3>
              <div className="golden-schedule-row golden-schedule-head" aria-hidden="true">
                <span>Day</span>
                <span>Morning</span>
                <span>Evening</span>
              </div>
              {schedule.map((day) => (
                <div className="golden-schedule-row" key={day.date}>
                  <span className="golden-schedule-day">{day.label}</span>
                  <span>{formatClockRange(day.morning.start, day.morning.end, timeFormat, ' to ')}</span>
                  <span>{formatClockRange(day.evening.start, day.evening.end, timeFormat, ' to ')}</span>
                </div>
              ))}
            </>
          )}
        </div>

        <p className="sheet-foot">
          Twilight is measured by how far the sun is below the horizon, as defined by timeanddate.com · Cloud is the hourly forecast average · Swipe left to close
        </p>
      </div>
    </div>,
    document.body,
  );
}
