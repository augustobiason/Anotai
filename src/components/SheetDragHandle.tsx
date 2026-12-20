import React from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';

interface SheetDragHandleProps {
  /** Touch gesture handlers returned by useSwipeToDismiss().handleDragHandlers. */
  dragHandlers?: {
    onTouchStart: (e: ReactTouchEvent<HTMLElement>) => void;
    onTouchMove: (e: ReactTouchEvent<HTMLElement>) => void;
    onTouchEnd: (e: ReactTouchEvent<HTMLElement>) => void;
    onTouchCancel: () => void;
  };
  /** Hide on sm+ (when modal centers on desktop) or lg+ (when bottom sheet becomes sidebar). */
  hideClassName?: string;
  /** Optional extra spacing class. */
  className?: string;
}

/**
 * Discreet visual drag handle bar for mobile bottom sheets and drawers.
 * Provides a generous touch target (>= 44px effective area with negative margins)
 * so pulling down feels effortless with a thumb.
 */
export function SheetDragHandle({
  dragHandlers,
  hideClassName = 'sm:hidden',
  className = '',
}: SheetDragHandleProps) {
  return (
    <div
      aria-hidden="true"
      className={`flex shrink-0 touch-none select-none items-center justify-center py-2.5 -mt-2 ${hideClassName} ${className}`}
      {...dragHandlers}
    >
      <span className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
    </div>
  );
}
