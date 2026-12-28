import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useSwipeLeftDismiss } from '../lib/swipeDismiss';
import { formatClockRange, type GoldenDay, type TimeFormat } from '../lib/weather';

export interface GoldenScheduleDay extends GoldenDay {
  label: string;
  /** Days from today: 0 is today, 1 is tomorrow. */
  offset: number;
}

interface GoldenHourSheetProps {
  open: boolean;
  schedule: GoldenScheduleDay[];
  timeFormat: TimeFormat;
  placeName: string;
  onClose: () => void;
}

export function GoldenHourSheet({ open, schedule, timeFormat, placeName, onClose }: GoldenHourSheetProps) {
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
    <div className="overlay golden-overlay" role="dialog" aria-modal="true" aria-label="Golden hour daily schedule">
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="golden-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Golden hour</span>
            <h2>Daily schedule</h2>
            <p>
              Morning and evening golden hour for <strong>{placeName}</strong>, today and the next six days.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close golden hour schedule">
            <X size={20} />
          </button>
        </div>

        <div className="golden-sheet-body">
          <div className="golden-schedule-row golden-schedule-head" aria-hidden="true">
            <span>Day</span>
            <span>Morning</span>
            <span>Evening</span>
          </div>
          {schedule.length === 0 ? (
            <p className="golden-sheet-empty">Golden hour times are not available for this place.</p>
          ) : (
            schedule.map((day) => (
              <div className="golden-schedule-row" key={day.date}>
                <span className="golden-schedule-day">{day.label}</span>
                <span>{formatClockRange(day.morning.start, day.morning.end, timeFormat, ' to ')}</span>
                <span>{formatClockRange(day.evening.start, day.evening.end, timeFormat, ' to ')}</span>
              </div>
            ))
          )}
        </div>

        <p className="sheet-foot">
          Morning: sunrise until the sun is 6° up · Evening: sun at 6° until sunset · Swipe left to close
        </p>
      </div>
    </div>,
    document.body,
  );
}
