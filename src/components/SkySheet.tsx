import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { MoonStar, Sunrise, X } from 'lucide-react';
import { useSwipeLeftDismiss } from '../lib/swipeDismiss';

export interface SkyScheduleDay {
  date: string;
  /** "Today", "Tomorrow" or a short weekday. */
  label: string;
  /** Short month and day, for example "Dec 27". */
  dateLabel: string;
  sunrise: string;
  sunset: string;
  sunPeak: string;
  moonrise: string;
  moonset: string;
  moonPeak: string;
  /** "9h 18m" or '' when unknown. */
  daylight: string;
  /** "12h 54m" or '' when unknown. */
  moonlight: string;
}

interface SkySheetProps {
  open: boolean;
  schedule: SkyScheduleDay[];
  placeName: string;
  onClose: () => void;
}

export function SkySheet({ open, schedule, placeName, onClose }: SkySheetProps) {
  useSwipeLeftDismiss(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="overlay golden-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Sun and moon 14-day schedule"
    >
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="golden-sheet sky-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Sun and moon</span>
            <h2>14-day schedule</h2>
            <p>
              Sunrise, sunset, moonrise, moonset and peak times for <strong>{placeName}</strong>, today and the next 13
              days.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close sun and moon schedule">
            <X size={20} />
          </button>
        </div>

        <div className="golden-sheet-body sky-body">
          <div className="sky-line sky-head" aria-hidden="true">
            <span />
            <span>Rise</span>
            <span>Set</span>
            <span>Peak</span>
          </div>
          {schedule.length === 0 ? (
            <p className="golden-sheet-empty">Sun and moon times are not available for this place.</p>
          ) : (
            schedule.map((day) => (
              <div className="sky-day" key={day.date}>
                <div className="sky-day-head">
                  <strong>{day.label}</strong>
                  <span>{day.dateLabel}</span>
                  {(day.daylight || day.moonlight) && (
                    <span className="sky-day-duration">
                      {day.daylight && `${day.daylight} sun`}
                      {day.daylight && day.moonlight && ' · '}
                      {day.moonlight && `${day.moonlight} moon`}
                    </span>
                  )}
                </div>
                <div className="sky-line">
                  <span className="sky-kind sun">
                    <Sunrise size={12} /> Sun
                  </span>
                  <span>{day.sunrise}</span>
                  <span>{day.sunset}</span>
                  <span className="sky-peak">{day.sunPeak}</span>
                </div>
                <div className="sky-line">
                  <span className="sky-kind moon">
                    <MoonStar size={12} /> Moon
                  </span>
                  <span>{day.moonrise}</span>
                  <span>{day.moonset}</span>
                  <span className="sky-peak">{day.moonPeak}</span>
                </div>
              </div>
            ))
          )}
        </div>

        <p className="sheet-foot">
          Rise and set: when the sun or moon reaches the horizon · Peak: the highest point in the sky that day · Swipe
          left to close
        </p>
      </div>
    </div>,
    document.body,
  );
}
