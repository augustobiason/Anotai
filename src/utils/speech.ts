export function formatVoiceTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function sanitizeTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, 'link')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function pickPortugueseVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const exactPtBr = voices.find((v) => /^pt[-_]br$/i.test(v.lang));
  if (exactPtBr) return exactPtBr;

  const anyPtBr = voices.find((v) => v.lang.toLowerCase().startsWith('pt-br'));
  if (anyPtBr) return anyPtBr;

  const anyPt = voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
  return anyPt || null;
}

export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore browser speech errors
  }
}

export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export function speakPtBr(rawText: string, options?: SpeakOptions): boolean {
  if (!isSpeechSynthesisSupported()) {
    options?.onEnd?.();
    return false;
  }
  const clean = sanitizeTextForSpeech(rawText);
  if (!clean) {
    options?.onEnd?.();
    return false;
  }

  stopSpeaking();

  try {
    const utterance = new window.SpeechSynthesisUtterance(clean);
    utterance.lang = 'pt-BR';
    utterance.rate = options?.rate ?? 1.02;
    utterance.pitch = options?.pitch ?? 1;

    const voice = pickPortugueseVoice();
    if (voice) utterance.voice = voice;

    utterance.onstart = () => options?.onStart?.();
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onError?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    options?.onError?.();
    return false;
  }
}

export function pickSupportedAudioMimeType(): string {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/aac',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore unsupported type checks
    }
  }
  return '';
}

export function normalizeAudioMimeForGemini(rawMime: string): string {
  const clean = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (!clean) return 'audio/webm';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean.startsWith('audio/')) return clean;
  return 'audio/webm';
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx >= 0) {
        resolve(result.slice(commaIdx + 1));
      } else {
        resolve(result);
      }
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o áudio gravado.'));
    reader.readAsDataURL(blob);
  });
}
