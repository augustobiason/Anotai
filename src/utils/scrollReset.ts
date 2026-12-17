/**
 * Resets window and main container scroll positions to top (0, 0).
 * Prevents pages, route changes, or details from opening scrolled halfway.
 */
export function scrollToTop(): void {
  if (typeof window === 'undefined') return;

  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }

  if (document.documentElement) {
    document.documentElement.scrollTop = 0;
  }
  if (document.body) {
    document.body.scrollTop = 0;
  }

  const scrollContainers = document.querySelectorAll<HTMLElement>(
    'main, .anotai-main, .anotai-main-col, [data-scroll-container]'
  );
  scrollContainers.forEach((el) => {
    if (el.scrollTop > 0) {
      el.scrollTop = 0;
    }
  });
}
