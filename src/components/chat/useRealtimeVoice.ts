import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArchivistArtifactChip,
  ArchivistCitation,
  ArchivistPersonChip,
} from './types';

export type RealtimeVoicePhase =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export interface RealtimeToolStatus {
  status: 'running' | 'done';
  name: string;
  label: string;
  count?: number;
}

export interface RealtimeTurnPayload {
  userTranscript: string;
  assistantTranscript: string;
  citations: ArchivistCitation[];
  people: ArchivistPersonChip[];
  artifacts: ArchivistArtifactChip[];
  modelLabel: string;
}

interface UseRealtimeVoiceOptions {
  lang: 'nl' | 'en';
  activePersonId?: string | null;
  onTurnComplete: (turn: RealtimeTurnPayload) => void;
}

const TARGET_IN_RATE = 16000;
const TARGET_OUT_RATE = 24000;
const WORKLET_CHUNK_SAMPLES = 2048; // ~128ms at 16 kHz

/**
 * Downsamples Float32 mono audio from `inputRate` to `outputRate` (16 kHz)
 * and encodes as signed 16-bit little-endian PCM (`Int16Array`).
 */
function downsampleToPcm16(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
): Int16Array {
  if (inputRate === outputRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return out;
  }
  const ratio = inputRate / outputRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = srcIdx - i0;
    const sample = input[i0] + (input[i1] - input[i0]) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

function computeRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.5);
}

/**
 * AudioContext.resume() stays pending forever while the browser's autoplay policy blocks it.
 * Wait briefly, then carry on: the contexts are resumed again on the next user gesture.
 */
async function resumeWithin(ctx: AudioContext, ms: number): Promise<void> {
  if (ctx.state === 'running') return;
  await Promise.race([
    ctx.resume().catch(() => {}),
    new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
  ]);
}

const WORKLET_PROCESSOR_CODE = `
class ArchivistPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = [];
    this._len = 0;
    this._target = 4096;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    const copy = new Float32Array(ch.length);
    copy.set(ch);
    this._buf.push(copy);
    this._len += copy.length;
    if (this._len >= this._target) {
      const merged = new Float32Array(this._len);
      let offset = 0;
      for (let i = 0; i < this._buf.length; i++) {
        merged.set(this._buf[i], offset);
        offset += this._buf[i].length;
      }
      this._buf = [];
      this._len = 0;
      this.port.postMessage(merged, [merged.buffer]);
    }
    return true;
  }
}
registerProcessor('archivist-pcm-capture', ArchivistPcmCaptureProcessor);
`;

export function useRealtimeVoice({
  lang,
  activePersonId,
  onTurnComplete,
}: UseRealtimeVoiceOptions) {
  const [phase, setPhase] = useState<RealtimeVoicePhase>('idle');
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [userTranscript, setUserTranscript] = useState('');
  const [assistantTranscript, setAssistantTranscript] = useState('');
  const [activeToolStatus, setActiveToolStatus] = useState<RealtimeToolStatus | null>(null);
  const [liveCitations, setLiveCitations] = useState<ArchivistCitation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [speakerLevel, setSpeakerLevel] = useState(0);
  const [modelLabel, setModelLabel] = useState('Gemini Live');

  const wsRef = useRef<WebSocket | null>(null);
  const isReadyRef = useRef(false);
  const micMutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const activeRef = useRef(false);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletBlobUrlRef = useRef<string | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef(0);
  const connectTimeoutRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const gestureResumeRef = useRef<(() => void) | null>(null);
  const onTurnCompleteRef = useRef(onTurnComplete);
  onTurnCompleteRef.current = onTurnComplete;
  const modelLabelRef = useRef(modelLabel);
  modelLabelRef.current = modelLabel;

  const interruptPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
    setSpeakerLevel(0);
    setPhase((cur) => (cur === 'speaking' ? 'listening' : cur));
  }, []);

  const schedulePcm24kAudio = useCallback((buf: ArrayBuffer) => {
    if (speakerMutedRef.current || !activeRef.current) return;
    const ctx = playbackCtxRef.current;
    if (!ctx || buf.byteLength < 2) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const int16 = new Int16Array(buf);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const rms = computeRms(float32);
    setSpeakerLevel(rms);
    setPhase('speaking');

    const audioBuffer = ctx.createBuffer(1, float32.length, TARGET_OUT_RATE);
    audioBuffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    nextPlayTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(src);
    src.onended = () => {
      activeSourcesRef.current.delete(src);
      if (activeSourcesRef.current.size === 0) {
        setSpeakerLevel(0);
        setPhase((cur) => (cur === 'speaking' ? 'listening' : cur));
      }
    };
    src.start(startAt);
  }, []);

  const cleanup = useCallback(
    (resetPhase = true) => {
      activeRef.current = false;
      isReadyRef.current = false;

      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (pingIntervalRef.current !== null) {
        window.clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }
      if (gestureResumeRef.current) {
        window.removeEventListener('pointerdown', gestureResumeRef.current, true);
        window.removeEventListener('keydown', gestureResumeRef.current, true);
        gestureResumeRef.current = null;
      }

      interruptPlayback();

      if (wsRef.current) {
        try {
          wsRef.current.onopen = null;
          wsRef.current.onmessage = null;
          wsRef.current.onerror = null;
          wsRef.current.onclose = null;
          if (
            wsRef.current.readyState === WebSocket.OPEN ||
            wsRef.current.readyState === WebSocket.CONNECTING
          ) {
            wsRef.current.close(1000, 'Session ended');
          }
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      if (workletNodeRef.current) {
        try {
          workletNodeRef.current.port.onmessage = null;
          workletNodeRef.current.disconnect();
        } catch {
          // ignore
        }
        workletNodeRef.current = null;
      }
      if (scriptNodeRef.current) {
        try {
          scriptNodeRef.current.onaudioprocess = null;
          scriptNodeRef.current.disconnect();
        } catch {
          // ignore
        }
        scriptNodeRef.current = null;
      }
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch {
          // ignore
        }
        sourceNodeRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
        mediaStreamRef.current = null;
      }
      if (captureCtxRef.current) {
        void captureCtxRef.current.close().catch(() => {});
        captureCtxRef.current = null;
      }
      if (playbackCtxRef.current) {
        void playbackCtxRef.current.close().catch(() => {});
        playbackCtxRef.current = null;
      }
      if (workletBlobUrlRef.current) {
        URL.revokeObjectURL(workletBlobUrlRef.current);
        workletBlobUrlRef.current = null;
      }

      setMicLevel(0);
      setSpeakerLevel(0);
      setActiveToolStatus(null);
      if (resetPhase) setPhase('idle');
    },
    [interruptPlayback],
  );

  const start = useCallback(async () => {
    cleanup(false);
    activeRef.current = true;
    setError(null);
    setUserTranscript('');
    setAssistantTranscript('');
    setActiveToolStatus(null);
    setLiveCitations([]);
    setMicMuted(false);
    micMutedRef.current = false;
    setPhase('connecting');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(
        lang === 'nl'
          ? 'Deze browser ondersteunt geen live microfoonopname.'
          : 'This browser does not support live microphone capture.',
      );
      setPhase('error');
      activeRef.current = false;
      return;
    }

    // 1. Request microphone access
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch {
      setError(
        lang === 'nl'
          ? 'Microfoontoegang geweigerd. Sta de microfoon toe in je browser en probeer opnieuw.'
          : 'Microphone access denied. Please allow microphone permission and try again.',
      );
      setPhase('error');
      activeRef.current = false;
      return;
    }

    if (!activeRef.current) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    mediaStreamRef.current = stream;

    // Anti-hang timeout (12s), armed before audio setup so no step can leave us on "connecting"
    connectTimeoutRef.current = window.setTimeout(() => {
      if (!isReadyRef.current && activeRef.current) {
        cleanup(false);
        setError(
          lang === 'nl'
            ? 'Verbinden met live spraak duurde te lang. Probeer opnieuw.'
            : 'Connecting to live voice took too long. Please try again.',
        );
        setPhase('error');
      }
    }, 12_000);

    // 2. Initialize capture & playback AudioContexts
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const captureCtx = new AudioCtx();
      const playbackCtx = new AudioCtx();
      captureCtxRef.current = captureCtx;
      playbackCtxRef.current = playbackCtx;

      const resumeOnGesture = () => {
        for (const ctx of [captureCtx, playbackCtx]) {
          if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
        }
      };
      gestureResumeRef.current = resumeOnGesture;
      window.addEventListener('pointerdown', resumeOnGesture, true);
      window.addEventListener('keydown', resumeOnGesture, true);

      await Promise.all([resumeWithin(captureCtx, 600), resumeWithin(playbackCtx, 600)]);
      // Session ended or was restarted while we waited
      if (captureCtxRef.current !== captureCtx) return;

      const sourceNode = captureCtx.createMediaStreamSource(stream);
      sourceNodeRef.current = sourceNode;

      const sendFloatChunk = (floatChunk: Float32Array) => {
        if (!activeRef.current) return;
        if (micMutedRef.current) {
          setMicLevel(0);
          return;
        }
        const rms = computeRms(floatChunk);
        setMicLevel(rms);

        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN || !isReadyRef.current) return;

        const pcm16 = downsampleToPcm16(floatChunk, captureCtx.sampleRate, TARGET_IN_RATE);
        // Send in clean ~2048-sample binary frames
        if (pcm16.length <= WORKLET_CHUNK_SAMPLES * 2) {
          ws.send(pcm16.buffer);
        } else {
          for (let off = 0; off < pcm16.length; off += WORKLET_CHUNK_SAMPLES) {
            const slice = pcm16.slice(off, off + WORKLET_CHUNK_SAMPLES);
            ws.send(slice.buffer);
          }
        }
      };

      // Prefer AudioWorkletNode; cleanly fall back to ScriptProcessorNode
      let workletReady = false;
      if (captureCtx.audioWorklet) {
        try {
          const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
          const blobUrl = URL.createObjectURL(blob);
          workletBlobUrlRef.current = blobUrl;
          await captureCtx.audioWorklet.addModule(blobUrl);
          if (captureCtxRef.current !== captureCtx) return;
          const workletNode = new AudioWorkletNode(captureCtx, 'archivist-pcm-capture');
          workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
            if (ev.data instanceof Float32Array) {
              sendFloatChunk(ev.data);
            }
          };
          sourceNode.connect(workletNode);
          workletNodeRef.current = workletNode;
          workletReady = true;
        } catch {
          // fall through to ScriptProcessorNode
        }
      }

      if (!workletReady) {
        const scriptNode = captureCtx.createScriptProcessor(4096, 1, 1);
        scriptNode.onaudioprocess = (ev) => {
          const data = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(data.length);
          copy.set(data);
          sendFloatChunk(copy);
        };
        sourceNode.connect(scriptNode);
        scriptNode.connect(captureCtx.destination);
        scriptNodeRef.current = scriptNode;
      }
    } catch {
      cleanup(false);
      setError(
        lang === 'nl'
          ? 'Kon audio-engine niet starten in deze browser.'
          : 'Could not initialize audio engine in this browser.',
      );
      setPhase('error');
      return;
    }

    // 3. Open authenticated WebSocket to /api/archivist/voice-live
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = new URLSearchParams({ lang });
    if (activePersonId) qs.set('activePersonId', activePersonId);
    const wsUrl = `${proto}//${window.location.host}/api/archivist/voice-live?${qs.toString()}`;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      pingIntervalRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'ping' }));
          } catch {
            // ignore
          }
        }
      }, 20_000);
    };

    ws.onmessage = async (ev: MessageEvent) => {
      if (!activeRef.current) return;

      // Binary 24 kHz mono signed PCM16 Archivist speech audio
      if (ev.data instanceof ArrayBuffer) {
        schedulePcm24kAudio(ev.data);
        return;
      }
      if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
        const ab = await ev.data.arrayBuffer();
        schedulePcm24kAudio(ab);
        return;
      }

      if (typeof ev.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');
      if (type === 'ready') {
        isReadyRef.current = true;
        if (connectTimeoutRef.current !== null) {
          window.clearTimeout(connectTimeoutRef.current);
          connectTimeoutRef.current = null;
        }
        if (typeof msg.model === 'string' && msg.model) {
          const pretty = msg.model.toLowerCase().includes('2.5-flash')
            ? 'Gemini 2.5 Live'
            : 'Gemini Live';
          setModelLabel(pretty);
        }
        setPhase('listening');
      } else if (type === 'user_transcript') {
        const txt = String(msg.text || '');
        if (txt) {
          setUserTranscript(txt);
          setAssistantTranscript('');
        }
      } else if (type === 'assistant_transcript') {
        const txt = String(msg.text || '');
        if (txt) setAssistantTranscript(txt);
      } else if (type === 'tool_status') {
        const status = msg.status === 'done' ? 'done' : 'running';
        const name = String(msg.name || 'search_archive');
        const label = String(msg.label || '');
        const count = typeof msg.count === 'number' ? msg.count : undefined;
        setActiveToolStatus({ status, name, label, count });
        if (status === 'running') {
          setPhase('thinking');
        }
      } else if (type === 'sources') {
        if (Array.isArray(msg.citations)) {
          setLiveCitations(msg.citations as ArchivistCitation[]);
        }
      } else if (type === 'interrupted') {
        interruptPlayback();
      } else if (type === 'turn_complete') {
        const uTxt = String(msg.userTranscript || '').trim();
        const aTxt = String(msg.assistantTranscript || '').trim();
        const citations = Array.isArray(msg.citations) ? (msg.citations as ArchivistCitation[]) : [];
        const people = Array.isArray(msg.people) ? (msg.people as ArchivistPersonChip[]) : [];
        const artifacts = Array.isArray(msg.artifacts) ? (msg.artifacts as ArchivistArtifactChip[]) : [];
        setActiveToolStatus(null);
        if (citations.length > 0) setLiveCitations(citations);
        if (uTxt || aTxt) {
          onTurnCompleteRef.current({
            userTranscript: uTxt,
            assistantTranscript: aTxt,
            citations,
            people,
            artifacts,
            modelLabel: modelLabelRef.current,
          });
        }
        if (activeSourcesRef.current.size === 0) {
          setPhase('listening');
        }
      } else if (type === 'error') {
        const errMsg = String(
          msg.message ||
            (lang === 'nl'
              ? 'Verbinding met live spraak onderbroken.'
              : 'Live voice connection interrupted.'),
        );
        cleanup(false);
        setError(errMsg);
        setPhase('error');
      }
    };

    ws.onerror = () => {
      if (!activeRef.current) return;
      cleanup(false);
      setError(
        lang === 'nl'
          ? 'Kon geen live spraakverbinding maken met de archivaris.'
          : 'Could not establish a live voice connection with the archivist.',
      );
      setPhase('error');
    };

    ws.onclose = (ev) => {
      if (!activeRef.current) return;
      cleanup(false);
      if (ev.code !== 1000) {
        setError(
          lang === 'nl'
            ? 'Live spraakverbinding gesloten. Tik om opnieuw te verbinden.'
            : 'Live voice connection closed. Tap to reconnect.',
        );
        setPhase('error');
      } else {
        setPhase('idle');
      }
    };
  }, [activePersonId, cleanup, interruptPlayback, lang, schedulePcm24kAudio]);

  const stop = useCallback(() => {
    cleanup(true);
    setError(null);
    setUserTranscript('');
    setAssistantTranscript('');
    setLiveCitations([]);
  }, [cleanup]);

  const toggleMicMute = useCallback(() => {
    setMicMuted((prev) => {
      const next = !prev;
      micMutedRef.current = next;
      if (next) setMicLevel(0);
      return next;
    });
  }, []);

  const toggleSpeakerMute = useCallback(() => {
    setSpeakerMuted((prev) => {
      const next = !prev;
      speakerMutedRef.current = next;
      if (next) interruptPlayback();
      return next;
    });
  }, [interruptPlayback]);

  // Cleanup cleanly on unmount
  useEffect(() => {
    return () => cleanup(false);
  }, [cleanup]);

  return {
    phase,
    micMuted,
    speakerMuted,
    userTranscript,
    assistantTranscript,
    activeToolStatus,
    liveCitations,
    error,
    micLevel,
    speakerLevel,
    modelLabel,
    start,
    stop,
    interruptPlayback,
    toggleMicMute,
    toggleSpeakerMute,
  };
}
