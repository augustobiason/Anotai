import type { CreateRecordInput } from '../context/AnotaiContext';

export interface ShareTargetPayload {
  title: string;
  text: string;
  url: string;
}

const PENDING_SHARE_KEY = 'anotai_pending_share_target';
const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')]+/i;

export function sanitizeSharedHttpUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed or unsafe protocols (e.g. javascript:, data:)
  }
  return '';
}

/**
 * Parses Web Share Target GET parameters from `/share-target` or `?share=1`.
 * Handles Android/iOS quirks where shared links often arrive inside `text` instead of `url`.
 */
export function parseShareTargetUrl(
  pathname: string,
  search: string
): ShareTargetPayload | null {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const isShareRoute =
    normalizedPath === '/share-target' || params.get('share') === '1';

  if (!isShareRoute) return null;

  const rawTitle = (params.get('title') ?? '').trim();
  const rawText = (params.get('text') ?? '').trim();
  let safeUrl = sanitizeSharedHttpUrl(params.get('url'));

  let cleanText = rawText;
  if (!safeUrl && rawText) {
    const match = rawText.match(URL_IN_TEXT_RE);
    if (match) {
      safeUrl = sanitizeSharedHttpUrl(match[0]);
      if (safeUrl && rawText === match[0]) {
        cleanText = '';
      }
    }
  }

  if (safeUrl && cleanText === safeUrl) {
    cleanText = '';
  }

  if (!rawTitle && !cleanText && !safeUrl) {
    return null;
  }

  return {
    title: rawTitle,
    text: cleanText,
    url: safeUrl,
  };
}

export function buildRecordInputFromShare(
  payload: ShareTargetPayload
): CreateRecordInput {
  let hostLabel = 'Compartilhamento externo';
  if (payload.url) {
    try {
      hostLabel = new URL(payload.url).hostname.replace(/^www\./i, '') || hostLabel;
    } catch {
      // Keep fallback label
    }
  }

  return {
    recordType: 'entrada',
    privacyLevel: 'pessoal',
    title: payload.title,
    content: payload.text,
    sourceUrl: payload.url,
    sourceLabel: hostLabel,
    tags: [{ label: 'compartilhado', dimension: 'origem' }],
  };
}

export function stashPendingSharePayload(payload: ShareTargetPayload): void {
  try {
    window.sessionStorage.setItem(PENDING_SHARE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage unavailability
  }
}

export function consumePendingSharePayload(): ShareTargetPayload | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_SHARE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_SHARE_KEY);
    const parsed = JSON.parse(raw) as Partial<ShareTargetPayload>;
    const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    const url = sanitizeSharedHttpUrl(typeof parsed.url === 'string' ? parsed.url : '');
    if (!title && !text && !url) return null;
    return { title, text, url };
  } catch {
    return null;
  }
}

const PENDING_QUICK_EXPENSE_KEY = 'anotai_pending_quick_expense';
export const QUICK_EXPENSE_EVENT = 'anotai:quick-expense';

export function stashPendingQuickExpense(payloadJson: unknown): void {
  try {
    window.sessionStorage.setItem(PENDING_QUICK_EXPENSE_KEY, JSON.stringify(payloadJson));
    window.dispatchEvent(new CustomEvent(QUICK_EXPENSE_EVENT));
  } catch {
    // Ignore storage unavailability
  }
}

export function consumePendingQuickExpense<T>(): T | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_QUICK_EXPENSE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_QUICK_EXPENSE_KEY);
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const PENDING_DIRECT_TEXT_KEY = 'anotai_pending_direct_text';

export function isInstantCaptureUrl(search: string): boolean {
  try {
    const params = new URLSearchParams(search);
    return params.get('captura') === '1';
  } catch {
    return false;
  }
}

export function parseDirectTextCaptureUrl(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    if (params.get('share') === '1' || params.get('captura') === '1') {
      return null;
    }
    const raw = (params.get('texto') ?? '').trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function stashPendingDirectText(text: string): void {
  try {
    if (text.trim()) {
      window.sessionStorage.setItem(PENDING_DIRECT_TEXT_KEY, text.trim());
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function consumePendingDirectText(): string | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_DIRECT_TEXT_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_DIRECT_TEXT_KEY);
    const trimmed = raw.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}
