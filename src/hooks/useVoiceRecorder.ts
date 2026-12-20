import { useCallback, useEffect, useRef, useState } from 'react';
import {
  blobToBase64,
  normalizeAudioMimeForGemini,
  pickSupportedAudioMimeType,
} from '../utils/speech';

export interface RecordedAudioPayload {
  base64: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
}

export interface UseVoiceRecorderOptions {
  maxDurationSec?: number;
  onMaxDurationReached?: (audio: RecordedAudioPayload) => void;
}

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof window.MediaRecorder !== 'undefined'
  );
}

function mapMicError(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name)
      : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permissão de microfone negada. Libere o microfone nas configurações do navegador para gravar.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Nenhum microfone encontrado neste dispositivo.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'O microfone está em uso por outro aplicativo. Feche-o e tente novamente.';
  }
  if (name === 'SecurityError') {
    return 'O microfone exige conexão segura (HTTPS) para funcionar.';
  }
  return 'Não foi possível acessar o microfone neste navegador.';
}

export function useVoiceRecorder(options: UseVoiceRecorderOptions = {}) {
  const maxDurationSec = options.maxDurationSec ?? 90;
  const onMaxRef = useRef(options.onMaxDurationReached);
  onMaxRef.current = options.onMaxDurationReached;

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const mimeTypeRef = useRef<string>('audio/webm');
  const cancelledRef = useRef<boolean>(false);
  const stopResolverRef = useRef<((payload: RecordedAudioPayload | null) => void) | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop failures
        }
      });
      streamRef.current = null;
    }
  }, []);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    clearTimer();
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        // ignore stop errors
      }
    }
    releaseStream();
    chunksRef.current = [];
    setIsRecording(false);
    setElapsedSec(0);
    if (stopResolverRef.current) {
      const resolve = stopResolverRef.current;
      stopResolverRef.current = null;
      resolve(null);
    }
  }, [clearTimer, releaseStream]);

  const stopRecording = useCallback((): Promise<RecordedAudioPayload | null> => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state === 'inactive') {
      clearTimer();
      releaseStream();
      setIsRecording(false);
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      stopResolverRef.current = resolve;
      clearTimer();
      try {
        mr.stop();
      } catch {
        stopResolverRef.current = null;
        releaseStream();
        setIsRecording(false);
        resolve(null);
      }
    });
  }, [clearTimer, releaseStream]);

  const startRecording = useCallback(async (): Promise<boolean> => {
    setError('');
    if (!isVoiceRecordingSupported()) {
      setError('Gravação de áudio não é suportada neste navegador.');
      return false;
    }

    cancelRecording();
    cancelledRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const supportedMime = pickSupportedAudioMimeType();
      const mr = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      mimeTypeRef.current = mr.mimeType || supportedMime || 'audio/webm';
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      mr.onstop = async () => {
        clearTimer();
        releaseStream();
        mediaRecorderRef.current = null;
        setIsRecording(false);

        const resolver = stopResolverRef.current;
        stopResolverRef.current = null;

        if (cancelledRef.current) {
          chunksRef.current = [];
          setElapsedSec(0);
          resolver?.(null);
          return;
        }

        const durationSec = Math.max(
          1,
          Math.round((Date.now() - startedAtRef.current) / 1000)
        );
        const rawMime = normalizeAudioMimeForGemini(mimeTypeRef.current);
        const blob = new Blob(chunksRef.current, { type: rawMime });
        chunksRef.current = [];
        setElapsedSec(0);

        if (blob.size < 256) {
          setError('Áudio muito curto. Fale uma frase e tente novamente.');
          resolver?.(null);
          return;
        }

        try {
          const base64 = await blobToBase64(blob);
          const payload: RecordedAudioPayload = {
            base64,
            mimeType: rawMime,
            durationSec,
            sizeBytes: blob.size,
          };
          if (resolver) {
            resolver(payload);
          } else {
            onMaxRef.current?.(payload);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Erro ao processar áudio.');
          resolver?.(null);
        }
      };

      mr.onerror = () => {
        clearTimer();
        releaseStream();
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setElapsedSec(0);
        setError('A gravação foi interrompida pelo navegador.');
        if (stopResolverRef.current) {
          const resolve = stopResolverRef.current;
          stopResolverRef.current = null;
          resolve(null);
        }
      };

      startedAtRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);
      mr.start(250);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= maxDurationSec) {
          clearTimer();
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            try {
              mediaRecorderRef.current.stop();
            } catch {
              // ignore
            }
          }
        }
      }, 250);

      return true;
    } catch (err) {
      releaseStream();
      setIsRecording(false);
      setElapsedSec(0);
      setError(mapMicError(err));
      return false;
    }
  }, [cancelRecording, clearTimer, maxDurationSec, releaseStream]);

  useEffect(() => {
    return () => {
      cancelRecording();
    };
  }, [cancelRecording]);

  return {
    isRecording,
    elapsedSec,
    error,
    setError,
    supported: isVoiceRecordingSupported(),
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
