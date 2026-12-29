import { useEffect, useRef } from 'react';
import { useSwipeLeftDismiss } from './swipeDismiss';

/**
 * Shared behaviour for every popup: Escape, the phone's back button, a left
 * swipe and a locked page behind it. Pair it with a back arrow and an X in the
 * header (see PopupBack in components/PopupBack.tsx) so every popup closes the
 * same three ways.
 */
export function usePopup(open: boolean, onClose: () => void, swipeIgnore?: string): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useSwipeLeftDismiss(open, () => closeRef.current(), swipeIgnore);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.history.pushState({ cirrusPopup: true }, '');
    let closedByPop = false;
    const onPop = () => {
      closedByPop = true;
      closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (!closedByPop && window.history.state?.cirrusPopup) window.history.back();
    };
  }, [open]);
}
