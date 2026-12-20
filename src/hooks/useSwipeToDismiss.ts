import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, TouchEvent as ReactTouchEvent } from 'react';

export interface UseSwipeToDismissOptions {
  /** Called when the user pulls down past the dismiss threshold or flicks downward. */
  onClose: () => void;
  /** Whether the sheet/drawer is currently open. Resets drag state when toggled. */
  open?: boolean;
  /** Enable swipe gesture (defaults to true). Set false on desktop-only panels if desired. */
  enabled?: boolean;
  /** Vertical drag distance in px required to dismiss. */
  threshold?: number;
  /** Downward flick velocity (px/ms) required to dismiss even before threshold. */
  velocityThreshold?: number;
}

interface TouchHandlers {
  onTouchStart: (e: ReactTouchEvent<HTMLElement>) => void;
  onTouchMove: (e: ReactTouchEvent<HTMLElement>) => void;
  onTouchEnd: (e: ReactTouchEvent<HTMLElement>) => void;
  onTouchCancel: () => void;
}

export interface UseSwipeToDismissResult {
  /** Vertical drag offset in pixels (>= 0). */
  offsetY: number;
  /** True while the user is actively dragging the sheet downward. */
  isDragging: boolean;
  /** Compositor-only transform + transition styles for the sheet container. */
  sheetStyle: CSSProperties;
  /** Backdrop opacity adjustment while dragging. */
  backdropStyle: CSSProperties;
  /**
   * Attach to the drag handle / top header bar so dragging down always
   * dismisses the sheet immediately.
   */
  handleDragHandlers: TouchHandlers;
  /**
   * Attach to the sheet container itself so dragging down when scrolled to
   * the top (scrollTop <= 0) also smoothly pulls down the sheet.
   */
  containerDragHandlers: TouchHandlers;
  /** Manually reset any drag offset. */
  reset: () => void;
}

const INTERACTIVE_TAG_REGEX = /^(INPUT|TEXTAREA|SELECT|OPTION|BUTTON|A|LABEL)$/i;

function isScrolledToTop(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    if (node.scrollTop > 0) {
      return false;
    }
    node = node.parentElement;
  }
  if (boundary && boundary.scrollTop > 0) {
    return false;
  }
  return true;
}

export function useSwipeToDismiss({
  onClose,
  open = true,
  enabled = true,
  threshold = 88,
  velocityThreshold = 0.45,
}: UseSwipeToDismissOptions): UseSwipeToDismissResult {
  const [offsetY, setOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const lastYRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const velocityRef = useRef<number>(0);
  const dragLockedRef = useRef<boolean | null>(null); // true = vertical dismiss, false = ignored
  const fromHandleRef = useRef<boolean>(false);

  const reset = useCallback(() => {
    startXRef.current = null;
    startYRef.current = null;
    velocityRef.current = 0;
    dragLockedRef.current = null;
    fromHandleRef.current = false;
    setIsDragging(false);
    setOffsetY(0);
  }, []);

  useEffect(() => {
    if (!open) {
      reset();
    }
  }, [open, reset]);

  const startDrag = useCallback(
    (e: ReactTouchEvent<HTMLElement>, fromHandle: boolean) => {
      if (!enabled || !open || e.touches.length !== 1) return;

      const target = e.target as HTMLElement | null;
      if (!fromHandle) {
        if (target && INTERACTIVE_TAG_REGEX.test(target.tagName)) {
          return;
        }
        if (target?.closest('[data-no-swipe="true"]')) {
          return;
        }
        if (!isScrolledToTop(target, e.currentTarget)) {
          return;
        }
      }

      const touch = e.touches[0];
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      lastYRef.current = touch.clientY;
      lastTimeRef.current = performance.now();
      velocityRef.current = 0;
      dragLockedRef.current = fromHandle ? true : null;
      fromHandleRef.current = fromHandle;
      if (fromHandle) {
        setIsDragging(true);
      }
    },
    [enabled, open]
  );

  const moveDrag = useCallback(
    (e: ReactTouchEvent<HTMLElement>) => {
      if (!enabled || startYRef.current === null || startXRef.current === null) return;
      if (e.touches.length !== 1) return;

      const touch = e.touches[0];
      const deltaX = touch.clientX - startXRef.current;
      const deltaY = touch.clientY - startYRef.current;

      if (dragLockedRef.current === null) {
        if (Math.abs(deltaY) < 6 && Math.abs(deltaX) < 6) {
          return;
        }
        if (deltaY > 0 && Math.abs(deltaY) > Math.abs(deltaX) * 1.15) {
          if (!isScrolledToTop(e.target, e.currentTarget)) {
            dragLockedRef.current = false;
            return;
          }
          dragLockedRef.current = true;
          setIsDragging(true);
        } else {
          dragLockedRef.current = false;
          return;
        }
      }

      if (dragLockedRef.current !== true) return;

      const now = performance.now();
      const dt = Math.max(now - lastTimeRef.current, 1);
      velocityRef.current = (touch.clientY - lastYRef.current) / dt;
      lastYRef.current = touch.clientY;
      lastTimeRef.current = now;

      const clamped = Math.max(0, deltaY);
      setOffsetY(clamped);
    },
    [enabled]
  );

  const endDrag = useCallback(() => {
    if (startYRef.current === null) return;
    const shouldClose =
      dragLockedRef.current === true &&
      (offsetY >= threshold || (offsetY > 28 && velocityRef.current >= velocityThreshold));

    reset();
    if (shouldClose) {
      onClose();
    }
  }, [offsetY, onClose, reset, threshold, velocityThreshold]);

  const handleDragHandlers: TouchHandlers = {
    onTouchStart: (e) => {
      e.stopPropagation();
      startDrag(e, true);
    },
    onTouchMove: (e) => {
      if (fromHandleRef.current) {
        e.stopPropagation();
      }
      moveDrag(e);
    },
    onTouchEnd: (e) => {
      if (fromHandleRef.current) {
        e.stopPropagation();
      }
      endDrag();
    },
    onTouchCancel: reset,
  };

  const containerDragHandlers: TouchHandlers = {
    onTouchStart: (e) => startDrag(e, false),
    onTouchMove: moveDrag,
    onTouchEnd: endDrag,
    onTouchCancel: reset,
  };

  const sheetStyle: CSSProperties = isDragging || offsetY > 0
    ? {
        transform: `translate3d(0, ${offsetY}px, 0)`,
        transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        willChange: 'transform',
      }
    : {
        transform: 'translate3d(0, 0, 0)',
        transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
      };

  const backdropProgress = Math.min(offsetY / 260, 0.72);
  const backdropStyle: CSSProperties = isDragging || offsetY > 0
    ? {
        opacity: Math.max(0.28, 1 - backdropProgress),
        transition: isDragging ? 'none' : 'opacity 200ms ease-out',
      }
    : {
        transition: 'opacity 200ms ease-out',
      };

  return {
    offsetY,
    isDragging,
    sheetStyle,
    backdropStyle,
    handleDragHandlers,
    containerDragHandlers,
    reset,
  };
}
