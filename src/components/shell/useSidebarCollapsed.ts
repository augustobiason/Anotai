import { useCallback, useEffect, useState } from 'react';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'anotai_sidebar_collapsed_v1';
const SIDEBAR_COLLAPSED_EVENT = 'anotai-sidebar-collapsed-change';

function readStoredCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeStoredCollapsed(next: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
  } catch {
    // ignore storage restrictions
  }
}

export function useSidebarCollapsed(): [boolean, () => void, (next: boolean) => void] {
  const [collapsed, setCollapsedState] = useState<boolean>(readStoredCollapsed);

  useEffect(() => {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
  }, [collapsed]);

  useEffect(() => {
    const onExternalChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setCollapsedState(detail);
      } else {
        setCollapsedState(readStoredCollapsed());
      }
    };
    window.addEventListener(SIDEBAR_COLLAPSED_EVENT, onExternalChange);
    return () => window.removeEventListener(SIDEBAR_COLLAPSED_EVENT, onExternalChange);
  }, []);

  const setCollapsed = useCallback((next: boolean) => {
    setCollapsedState(next);
    writeStoredCollapsed(next);
    window.dispatchEvent(new CustomEvent<boolean>(SIDEBAR_COLLAPSED_EVENT, { detail: next }));
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed(!readStoredCollapsed());
  }, [setCollapsed]);

  return [collapsed, toggleCollapsed, setCollapsed];
}
