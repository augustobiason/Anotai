export const GEMINI_KEY_CHANGED_EVENT = 'anotai:gemini-key-changed';
export const GEMINI_API_KEY_STORAGE_PREFIX = 'anotai_gemini_api_key_v1_';

let activeUid: string | null = null;

export class MissingGeminiKeyError extends Error {
  readonly code = 'MISSING_GEMINI_KEY' as const;

  constructor(
    message = 'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave em Configurações → IA para ativar os recursos de IA.'
  ) {
    super(message);
    this.name = 'MissingGeminiKeyError';
  }
}

export class InvalidGeminiKeyError extends Error {
  readonly code = 'INVALID_GEMINI_KEY' as const;

  constructor(
    message = 'A chave da API Gemini configurada parece inválida ou sem permissão. Verifique-a em Configurações → IA.'
  ) {
    super(message);
    this.name = 'InvalidGeminiKeyError';
  }
}

export function isMissingGeminiKeyError(err: unknown): err is MissingGeminiKeyError {
  return (
    err instanceof MissingGeminiKeyError ||
    (err !== null &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 'MISSING_GEMINI_KEY')
  );
}

export function isInvalidGeminiKeyError(err: unknown): err is InvalidGeminiKeyError {
  return (
    err instanceof InvalidGeminiKeyError ||
    (err !== null &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 'INVALID_GEMINI_KEY')
  );
}

export function isGeminiKeyConfigError(err: unknown): boolean {
  return isMissingGeminiKeyError(err) || isInvalidGeminiKeyError(err);
}

export function setActiveGeminiKeyUid(uid: string | null): void {
  const next = uid && uid.trim() ? uid.trim() : null;
  if (activeUid === next) return;
  activeUid = next;
  notifyGeminiKeyChanged();
}

export function getActiveGeminiKeyUid(): string {
  return activeUid || 'local';
}

export function geminiKeyStorageName(uid?: string | null): string {
  const resolvedUid = uid && uid.trim() ? uid.trim() : getActiveGeminiKeyUid();
  return `${GEMINI_API_KEY_STORAGE_PREFIX}${resolvedUid}`;
}

function getSafeStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function notifyGeminiKeyChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(GEMINI_KEY_CHANGED_EVENT));
  }
}

export function getEnvGeminiApiKey(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    const raw = typeof env?.VITE_GEMINI_API_KEY === 'string' ? env.VITE_GEMINI_API_KEY.trim() : '';
    if (!raw || raw === 'MY_GEMINI_API_KEY') return '';
    return raw;
  } catch {
    return '';
  }
}

export function getStoredGeminiApiKey(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string {
  const store = getSafeStorage(storage);
  if (!store) return '';
  try {
    const raw = store.getItem(geminiKeyStorageName(uid));
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(
  rawKey: string,
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string {
  const clean = String(rawKey ?? '').trim();
  const store = getSafeStorage(storage);
  if (store) {
    try {
      const keyName = geminiKeyStorageName(uid);
      if (clean) {
        store.setItem(keyName, clean);
      } else {
        store.removeItem(keyName);
      }
    } catch {
      // ignore storage quota errors
    }
  }
  notifyGeminiKeyChanged();
  return clean;
}

export function clearGeminiApiKey(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.removeItem(geminiKeyStorageName(uid));
    } catch {
      // ignore storage errors
    }
  }
  notifyGeminiKeyChanged();
}

export function getResolvedGeminiApiKey(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): { apiKey: string; source: 'device' | 'env' | 'none' } {
  const deviceKey = getStoredGeminiApiKey(uid, storage);
  if (deviceKey) {
    return { apiKey: deviceKey, source: 'device' };
  }
  const envKey = getEnvGeminiApiKey();
  if (envKey) {
    return { apiKey: envKey, source: 'env' };
  }
  return { apiKey: '', source: 'none' };
}

let serverAiConfigured = false;
let serverProbePromise: Promise<boolean> | null = null;

export function isStaticHostedApp(): boolean {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.github.io') || host === 'github.io') {
      return true;
    }
  }
  try {
    const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    const base = typeof env?.BASE_URL === 'string' ? env.BASE_URL.trim() : '/';
    if (base && base !== '/') {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function isServerAiConfigured(): boolean {
  return serverAiConfigured;
}

export async function probeServerAiStatus(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || isStaticHostedApp()) {
    return false;
  }
  if (serverProbePromise) {
    return serverProbePromise;
  }
  serverProbePromise = (async () => {
    try {
      const res = await fetch('/api/ai/status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { configured?: unknown };
      const next = Boolean(data?.configured);
      if (next !== serverAiConfigured) {
        serverAiConfigured = next;
        notifyGeminiKeyChanged();
      }
      return next;
    } catch {
      return false;
    } finally {
      serverProbePromise = null;
    }
  })();
  return serverProbePromise;
}

export function hasGeminiApiKey(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): boolean {
  if (getResolvedGeminiApiKey(uid, storage).apiKey) return true;
  return !storage && serverAiConfigured;
}

export function maskGeminiApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

export const GEMINI_MODEL_PRIORITY_STORAGE_PREFIX = 'anotai_gemini_model_priority_v1_';
export const GEMINI_MODEL_PRIORITY_CHANGED_EVENT = 'anotai:gemini-model-priority-changed';

export interface GeminiModelInfo {
  id: string;
  label: string;
  description: string;
}

export const GEMINI_MODEL_CATALOG: GeminiModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Padrão)',
    description: 'Modelo principal do Anotaí para triagem editorial, finanças e receitas.',
  },
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    description: 'Respostas rápidas e equilibradas para assistente, extratos e receitas.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Alternativa leve e econômica de reserva para economia de cota.',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Compatibilidade)',
    description: 'Reserva de compatibilidade para chaves externas sem acesso aos modelos mais recentes.',
  },
];

export const DEFAULT_GEMINI_MODEL_PRIORITY: string[] = GEMINI_MODEL_CATALOG.map((m) => m.id);

function modelPriorityStorageName(uid?: string | null): string {
  const resolvedUid = uid && uid.trim() ? uid.trim() : getActiveGeminiKeyUid();
  return `${GEMINI_MODEL_PRIORITY_STORAGE_PREFIX}${resolvedUid}`;
}

export function normalizeGeminiModelPriority(raw: unknown): string[] {
  const validSet = new Set(DEFAULT_GEMINI_MODEL_PRIORITY);
  const input = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const id of input) {
    if (validSet.has(id) && !seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }
  for (const fallbackId of DEFAULT_GEMINI_MODEL_PRIORITY) {
    if (!seen.has(fallbackId)) {
      seen.add(fallbackId);
      normalized.push(fallbackId);
    }
  }
  return normalized;
}

export function getGeminiModelPriority(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string[] {
  const store = getSafeStorage(storage);
  if (!store) return [...DEFAULT_GEMINI_MODEL_PRIORITY];
  try {
    const raw = store.getItem(modelPriorityStorageName(uid));
    if (!raw) return [...DEFAULT_GEMINI_MODEL_PRIORITY];
    return normalizeGeminiModelPriority(JSON.parse(raw));
  } catch {
    return [...DEFAULT_GEMINI_MODEL_PRIORITY];
  }
}

export function saveGeminiModelPriority(
  order: string[],
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string[] {
  const normalized = normalizeGeminiModelPriority(order);
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.setItem(modelPriorityStorageName(uid), JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(GEMINI_MODEL_PRIORITY_CHANGED_EVENT));
  }
  return normalized;
}

export function resetGeminiModelPriority(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string[] {
  const store = getSafeStorage(storage);
  if (store) {
    try {
      store.removeItem(modelPriorityStorageName(uid));
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(GEMINI_MODEL_PRIORITY_CHANGED_EVENT));
  }
  return [...DEFAULT_GEMINI_MODEL_PRIORITY];
}

