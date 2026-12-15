import { useCallback, useEffect, useState } from 'react';
import {
  clearGeminiApiKey,
  GEMINI_KEY_CHANGED_EVENT,
  getResolvedGeminiApiKey,
  getStoredGeminiApiKey,
  isServerAiConfigured,
  maskGeminiApiKey,
  probeServerAiStatus,
  saveGeminiApiKey,
} from '../services/geminiKey';

export interface GeminiKeyStatus {
  configured: boolean;
  source: 'device' | 'env' | 'none';
  deviceKey: string;
  maskedKey: string;
  saveKey: (rawKey: string) => string;
  removeKey: () => void;
}

export function useGeminiKeyStatus(uid?: string | null): GeminiKeyStatus {
  const readSnapshot = useCallback(() => {
    const deviceKey = getStoredGeminiApiKey(uid);
    const resolved = getResolvedGeminiApiKey(uid);
    if (resolved.apiKey) {
      return {
        configured: true,
        source: resolved.source,
        deviceKey,
        maskedKey: maskGeminiApiKey(resolved.apiKey),
      };
    }
    if (isServerAiConfigured()) {
      return {
        configured: true,
        source: 'env' as const,
        deviceKey,
        maskedKey: '',
      };
    }
    return {
      configured: false,
      source: 'none' as const,
      deviceKey,
      maskedKey: '',
    };
  }, [uid]);

  const [state, setState] = useState(readSnapshot);

  useEffect(() => {
    setState(readSnapshot());
    void probeServerAiStatus();
  }, [readSnapshot]);

  useEffect(() => {
    const refresh = () => setState(readSnapshot());
    window.addEventListener(GEMINI_KEY_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(GEMINI_KEY_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [readSnapshot]);

  const saveKey = useCallback(
    (rawKey: string) => {
      const saved = saveGeminiApiKey(rawKey, uid);
      setState(readSnapshot());
      return saved;
    },
    [uid, readSnapshot]
  );

  const removeKey = useCallback(() => {
    clearGeminiApiKey(uid);
    setState(readSnapshot());
  }, [uid, readSnapshot]);

  return {
    ...state,
    saveKey,
    removeKey,
  };
}
