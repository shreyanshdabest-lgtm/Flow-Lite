import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

export type MicMode = 'idle' | 'requesting' | 'listening' | 'paused' | 'recording_clip' | 'transcribing';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface SpeechStreamOptions {
  onSegment: (text: string, isFinal: boolean) => void;
}

export function useSpeechStream({ onSegment }: SpeechStreamOptions) {
  const [mode, setMode] = useState<MicMode>('idle');
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(() => Array(12).fill(0.12));

  const speechSupported = Boolean(getSpeechRecognitionCtor());
  const micSupported = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const onSegmentRef = useRef(onSegment);
  onSegmentRef.current = onSegment;

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const modeRef = useRef<MicMode>('idle');
  modeRef.current = mode;

  // Track partial debouncing so we emit meaningful chunks while still speaking
  const lastPartialSentRef = useRef('');
  const partialTimerRef = useRef<number | null>(null);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setLevels(Array(12).fill(0.12));
  }, []);

  const startMeter = useCallback(async (stream: MediaStream) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (!audioCtxRef.current) return;
        analyser.getByteFrequencyData(data);
        const next: number[] = [];
        for (let i = 0; i < 12; i++) {
          const val = data[i % data.length] ?? 0;
          next.push(Math.max(0.12, Math.min(1, val / 195)));
        }
        setLevels(next);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Meter is purely visual feedback; continue without crashing
    }
  }, []);

  const clearPartialTimer = () => {
    if (partialTimerRef.current !== null) {
      window.clearTimeout(partialTimerRef.current);
      partialTimerRef.current = null;
    }
  };

  const stop = useCallback(() => {
    clearPartialTimer();
    lastPartialSentRef.current = '';
    setInterimText('');
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
      recorderRef.current = null;
    }
    stopMeter();
    setMode('idle');
  }, [stopMeter]);

  const startRecognition = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';

    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const transcript = res[0]?.transcript?.trim() || '';
        if (!transcript) continue;
        if (res.isFinal) {
          clearPartialTimer();
          lastPartialSentRef.current = '';
          setInterimText('');
          onSegmentRef.current(transcript, true);
        } else {
          interim = interim ? `${interim} ${transcript}` : transcript;
        }
      }

      if (interim) {
        setInterimText(interim);
        // Trigger incremental AI patch while the user is still speaking once a meaningful clause forms
        const wordCount = interim.split(/\s+/).filter(Boolean).length;
        const prevWordCount = lastPartialSentRef.current.split(/\s+/).filter(Boolean).length;
        if (wordCount >= 4 && wordCount - prevWordCount >= 3 && interim !== lastPartialSentRef.current) {
          clearPartialTimer();
          partialTimerRef.current = window.setTimeout(() => {
            if (modeRef.current === 'listening' && interim !== lastPartialSentRef.current) {
              lastPartialSentRef.current = interim;
              onSegmentRef.current(interim, false);
            }
          }, 700);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setError('Microphone access was denied. Allow microphone permission in your browser settings and try again.');
        stop();
        return;
      }
      setError(`Speech recognition error: ${ev.error}`);
    };

    rec.onend = () => {
      // Auto-restart while actively listening so long spoken descriptions stay seamless
      if (modeRef.current === 'listening' && recognitionRef.current === rec) {
        try {
          rec.start();
        } catch {
          // ignore transient restart race
        }
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      return true;
    } catch {
      setError('Could not start browser speech recognition.');
      return false;
    }
  }, [stop]);

  const start = useCallback(async () => {
    setError(null);
    if (!micSupported) {
      setError('Microphone capture is not supported in this browser. You can type instructions below instead.');
      return;
    }

    setMode('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      await startMeter(stream);

      if (speechSupported) {
        setMode('listening');
        modeRef.current = 'listening';
        const ok = startRecognition();
        if (!ok) stop();
      } else {
        // Honest fallback: record audio clip and transcribe with server-side gemini-3.5-transcribe
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        chunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunksRef.current.push(e.data);
        };
        recorder.start(250);
        recorderRef.current = recorder;
        setMode('recording_clip');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone permission denied.';
      setError(
        msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('notallowed')
          ? 'Microphone access was denied. Grant permission to speak your workflow.'
          : `Could not access microphone: ${msg}`
      );
      stopMeter();
      setMode('idle');
    }
  }, [micSupported, speechSupported, startMeter, startRecognition, stop, stopMeter]);

  const pause = useCallback(() => {
    if (mode !== 'listening') return;
    clearPartialTimer();
    setMode('paused');
    modeRef.current = 'paused';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, [mode]);

  const resume = useCallback(() => {
    if (mode !== 'paused') return;
    setError(null);
    setMode('listening');
    modeRef.current = 'listening';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.start();
      } catch {
        startRecognition();
      }
    } else {
      startRecognition();
    }
  }, [mode, startRecognition]);

  const finishClipAndTranscribe = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    setMode('transcribing');
    const mimeType = recorder.mimeType?.split(';')[0] || 'audio/webm';

    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunksRef.current, { type: mimeType }));
      recorder.stop();
    });
    recorderRef.current = null;
    stopMeter();

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const out = String(reader.result || '');
          resolve(out.includes(',') ? out.split(',')[1] : out);
        };
        reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
        reader.readAsDataURL(blob);
      });
      const res = await api.transcribeAudio(base64, mimeType);
      if (res.transcript) {
        onSegmentRef.current(res.transcript, true);
      } else {
        setError('No speech detected in the recording.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setMode('idle');
    }
  }, [stopMeter]);

  useEffect(() => {
    return () => {
      stop();
    };
  }, [stop]);

  return {
    mode,
    interimText,
    error,
    clearError: () => setError(null),
    levels,
    speechSupported,
    micSupported,
    start,
    pause,
    resume,
    stop,
    finishClipAndTranscribe,
  };
}
