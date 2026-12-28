import { useEffect, useRef } from 'react';

/**
 * Close a popup when the user swipes left on it. Only mostly-horizontal left
 * swipes count, so vertical scrolling still works. Gestures that start inside
 * elements matching ignoreSelector are left to those elements.
 */
export function useSwipeLeftDismiss(
  enabled: boolean,
  onDismiss: () => void,
  ignoreSelector?: string,
): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!enabled) return;
    let start: { x: number; y: number; id: number; ignore: boolean } | null = null;
    let suppressClick = false;
    let resetTimer = 0;

    const onDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target as Element | null;
      const ignore = Boolean(ignoreSelector && target?.closest?.(ignoreSelector));
      start = { x: event.clientX, y: event.clientY, id: event.pointerId, ignore };
    };

    const dismiss = () => {
      start = null;
      suppressClick = true;
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        suppressClick = false;
      }, 120);
      dismissRef.current();
    };

    const isLeftSwipe = (dx: number, dy: number) => dx <= -64 && Math.abs(dx) > Math.abs(dy) * 1.4;

    const onMove = (event: PointerEvent) => {
      if (!start || start.id !== event.pointerId || start.ignore) return;
      if (isLeftSwipe(event.clientX - start.x, event.clientY - start.y)) dismiss();
    };

    const onUp = (event: PointerEvent) => {
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const ignore = start.ignore;
      start = null;
      if (!ignore && isLeftSwipe(dx, dy)) dismiss();
    };

    const onCancel = (event: PointerEvent) => {
      if (start && start.id === event.pointerId) start = null;
    };

    // Stop the click that follows a dismiss swipe (for example, a model row).
    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.stopPropagation();
      event.preventDefault();
    };

    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('click', onClick, true);
    return () => {
      window.clearTimeout(resetTimer);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [enabled, ignoreSelector]);
}
