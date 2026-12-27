import type { FilmMood } from '../../types/film';

export const FFT_BANDS = 24;

/** -14 dB as linear gain. */
const DUCK_GAIN = Math.pow(10, -14 / 20);
const SCORE_LEVEL = 0.5;
const PRELOAD_AHEAD = 2;
/** Active clip, two preloaded clips, and one spare so a swap never reuses the element that is fading. */
const POOL_SIZE = PRELOAD_AHEAD + 2;
/** Longest time the picture waits for a clip that is still buffering. */
const MAX_BUFFER_WAIT_MS = 5000;

export interface VoiceCue {
  /** Film time in seconds. */
  start: number;
  duration: number;
  url?: string;
}

export interface AudioFrame {
  /** Film time according to the running voice clip, or null when the picture leads. */
  clock: number | null;
  /** The active clip is still buffering: hold the picture. */
  waiting: boolean;
  speaking: boolean;
  level: number;
  bands: Float32Array;
}

interface MoodScore {
  bpm: number;
  /** One chord per bar, as MIDI notes from low to high. */
  chords: number[][];
  /** Chord index per eighth note; -1 is a rest. */
  pattern: number[];
  velocity: number;
  brightness: number;
  drone: number;
}

/** All moods share D as tonal centre, so a scene change can switch mood on any bar line. */
const SCORES: Record<FilmMood, MoodScore> = {
  warm: {
    bpm: 72,
    chords: [
      [50, 57, 62, 66, 69, 74],
      [47, 54, 62, 66, 69, 74],
      [43, 55, 59, 62, 66, 71],
      [45, 57, 61, 64, 69, 73],
    ],
    pattern: [1, 3, 2, 4, 3, 5, 4, 2],
    velocity: 0.8,
    brightness: 1500,
    drone: 0.75,
  },
  dramatic: {
    bpm: 80,
    chords: [
      [38, 50, 57, 62, 65, 69],
      [46, 53, 58, 62, 65, 70],
      [43, 55, 58, 62, 67, 70],
      [45, 52, 57, 61, 64, 69],
    ],
    pattern: [1, 2, 3, 2, 4, 3, 2, 3],
    velocity: 0.95,
    brightness: 1250,
    drone: 1.1,
  },
  solemn: {
    bpm: 58,
    chords: [
      [38, 50, 57, 62, 64, 69],
      [45, 52, 57, 62, 64, 69],
      [43, 50, 57, 59, 62, 69],
      [45, 52, 57, 62, 64, 71],
    ],
    pattern: [1, -1, 3, -1, 4, -1, 2, -1],
    velocity: 0.65,
    brightness: 950,
    drone: 1,
  },
  triumphant: {
    bpm: 84,
    chords: [
      [38, 50, 57, 62, 69, 76],
      [45, 57, 64, 69, 73, 76],
      [43, 55, 62, 67, 71, 74],
      [38, 57, 62, 69, 74, 78],
    ],
    pattern: [1, 2, 3, 4, 5, 4, 3, 4],
    velocity: 1,
    brightness: 2100,
    drone: 0.9,
  },
  intimate: {
    bpm: 62,
    chords: [
      [43, 55, 62, 66, 71, 74],
      [42, 57, 62, 66, 69, 74],
      [40, 55, 59, 62, 67, 71],
      [45, 57, 62, 64, 69, 73],
    ],
    pattern: [1, -1, 3, 4, -1, 5, 3, -1],
    velocity: 0.6,
    brightness: 1100,
    drone: 0.5,
  },
};

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

interface VoiceSlot {
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  /** Index in the cue list, -1 when free. */
  cue: number;
  failed: boolean;
}

/**
 * Voice, score and transition sounds for one open film player.
 *
 * The player calls `frame()` once per animation frame. Exactly one voice clip can be active:
 * every start bumps `token`, and a `play()` promise that resolves with a stale token is paused.
 */
export class CinematicAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voiceBus: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private voiceAnalyser: AnalyserNode | null = null;
  private scoreGain: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private scoreAnalyser: AnalyserNode | null = null;
  private pianoBus: GainNode | null = null;
  private droneBus: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  private cues: VoiceCue[] = [];
  private slots: VoiceSlot[] = [];
  private active: VoiceSlot | null = null;
  private activeStarted = false;
  private waitingSince = 0;
  private token = 0;

  private playing = false;
  private rate = 1;
  private voiceOn = true;
  private scoreOn = true;
  private sfxOn = true;
  private ducked = false;
  private mood: FilmMood = 'warm';

  private nextStepAt = 0;
  private step = 0;
  private barScore: MoodScore = SCORES.warm;
  private suspendTimer: number | null = null;
  private disposed = false;

  private readonly timeData = new Float32Array(1024);
  private readonly freqData = new Uint8Array(512);
  private readonly bands = new Float32Array(FFT_BANDS);
  private level = 0;

  /* ---------------------------- lifecycle ---------------------------- */

  loadFilm(cues: VoiceCue[]) {
    this.stopVoice();
    for (const s of this.slots) this.releaseSlot(s);
    this.cues = cues;
    this.step = 0;
  }

  setPlaying(on: boolean) {
    if (this.disposed || on === this.playing) return;
    this.playing = on;
    if (on) {
      this.cancelSuspend();
      this.ensureContext();
      if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {});
      this.nextStepAt = 0;
      this.ramp(this.master, 1, 0.12);
    } else {
      this.stopVoice();
      this.ramp(this.master, 0, 0.07);
      this.cancelSuspend();
      this.suspendTimer = window.setTimeout(() => {
        this.suspendTimer = null;
        if (!this.playing && this.ctx?.state === 'running') void this.ctx.suspend().catch(() => {});
      }, 450);
    }
  }

  /** Jump in film time: silence the running clip now, the next frame starts the right one. */
  seek() {
    this.stopVoice();
  }

  setRate(rate: number) {
    this.rate = rate;
    if (this.active) this.active.el.playbackRate = rate;
  }

  setVoiceEnabled(on: boolean) {
    this.voiceOn = on;
    this.ramp(this.voiceGain, on ? 1 : 0, 0.05);
    for (const s of this.slots) if (!s.source) s.el.muted = !on;
  }

  setScoreEnabled(on: boolean) {
    this.scoreOn = on;
    this.ramp(this.scoreGain, on ? SCORE_LEVEL : 0, 0.18);
  }

  setSfxEnabled(on: boolean) {
    this.sfxOn = on;
  }

  setMood(mood: FilmMood) {
    this.mood = mood;
  }

  dispose() {
    if (this.disposed) return;
    this.stopVoice();
    this.disposed = true;
    this.playing = false;
    this.cancelSuspend();
    for (const s of this.slots) {
      this.releaseSlot(s);
      s.source?.disconnect();
    }
    this.slots = [];
    this.cues = [];
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null;
  }

  /* ------------------------------ frame ------------------------------ */

  /** `cueIndex` is the beat under the playhead, or -1 in the breath between scenes. */
  frame(filmTime: number, cueIndex: number): AudioFrame {
    let clock: number | null = null;
    let waiting = false;

    if (this.playing && !this.disposed) {
      this.scheduleScore();
      const cue = cueIndex >= 0 ? this.cues[cueIndex] : undefined;
      if (cue?.url) {
        if (this.active?.cue !== cueIndex) this.startVoice(cueIndex, filmTime - cue.start);
        const slot = this.active;
        if (slot && !slot.failed && !slot.el.ended) {
          if (this.activeStarted && slot.el.readyState >= 3) {
            clock = cue.start + slot.el.currentTime;
            this.waitingSince = 0;
          } else {
            const now = performance.now();
            if (!this.waitingSince) this.waitingSince = now;
            if (now - this.waitingSince < MAX_BUFFER_WAIT_MS) waiting = true;
            else this.failActive();
          }
        }
      } else if (this.active) {
        this.stopVoice();
      }
      this.preloadAfter(cueIndex >= 0 ? cueIndex : this.nextCueAfter(filmTime) - 1);
    }

    const speaking = clock !== null;
    this.applyDuck(speaking && this.voiceOn);
    this.analyse(speaking, filmTime);
    return { clock, waiting, speaking, level: this.level, bands: this.bands };
  }

  /* ------------------------------ voice ------------------------------ */

  private nextCueAfter(t: number): number {
    const i = this.cues.findIndex((c) => c.start >= t);
    return i === -1 ? this.cues.length : i;
  }

  private slotFor(cueIndex: number): VoiceSlot | null {
    const url = this.cues[cueIndex]?.url;
    if (!url) return null;
    const existing = this.slots.find((s) => s.cue === cueIndex);
    if (existing) return existing;

    let slot = this.slots.find((s) => s.cue === -1 && s !== this.active);
    if (!slot && this.slots.length < POOL_SIZE) {
      slot = this.createSlot();
      this.slots.push(slot);
    }
    if (!slot) {
      // Recycle whatever lies furthest from the clip we need now.
      slot = this.slots
        .filter((s) => s !== this.active)
        .sort((a, b) => Math.abs(b.cue - cueIndex) - Math.abs(a.cue - cueIndex))[0];
      if (!slot) return null;
      this.releaseSlot(slot);
    }
    slot.cue = cueIndex;
    slot.failed = false;
    slot.el.src = url;
    slot.el.load();
    return slot;
  }

  private createSlot(): VoiceSlot {
    const el = new Audio();
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    el.preservesPitch = true;
    const slot: VoiceSlot = { el, source: null, cue: -1, failed: false };
    el.addEventListener('error', () => {
      if (slot.cue !== -1) slot.failed = true;
    });
    this.ensureContext();
    if (this.ctx && this.voiceBus) {
      try {
        slot.source = this.ctx.createMediaElementSource(el);
        slot.source.connect(this.voiceBus);
      } catch {
        // The element then plays straight to the speakers and the waveform is synthesised.
        slot.source = null;
      }
    }
    if (!slot.source) el.muted = !this.voiceOn;
    return slot;
  }

  private releaseSlot(slot: VoiceSlot) {
    slot.cue = -1;
    slot.failed = false;
    slot.el.pause();
    slot.el.removeAttribute('src');
    slot.el.load();
  }

  private startVoice(cueIndex: number, offset: number) {
    this.stopVoice();
    const slot = this.slotFor(cueIndex);
    if (!slot) return;
    const token = ++this.token;
    this.active = slot;
    this.activeStarted = false;
    this.waitingSince = 0;
    slot.el.playbackRate = this.rate;
    try {
      slot.el.currentTime = offset > 0.12 ? offset : 0;
    } catch {
      // No metadata yet: the clip starts at 0 and the picture follows it.
    }
    slot.el.play().then(
      () => {
        if (token !== this.token) {
          if (this.active !== slot) slot.el.pause();
          return;
        }
        this.activeStarted = true;
      },
      () => {
        if (token === this.token) this.failActive();
      }
    );
  }

  private stopVoice() {
    this.token += 1;
    this.active?.el.pause();
    this.active = null;
    this.activeStarted = false;
    this.waitingSince = 0;
  }

  /** Keep the slot assigned but marked, so the film runs on without asking for the clip again. */
  private failActive() {
    if (!this.active) return;
    this.active.failed = true;
    this.active.el.pause();
    this.waitingSince = 0;
  }

  private preloadAfter(cueIndex: number) {
    let found = 0;
    for (let i = cueIndex + 1; i < this.cues.length && found < PRELOAD_AHEAD; i++) {
      if (!this.cues[i].url) continue;
      found += 1;
      this.slotFor(i);
    }
  }

  /* ------------------------------ graph ------------------------------ */

  private ensureContext() {
    if (this.ctx || this.disposed) return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -8;
      limiter.ratio.value = 6;
      limiter.connect(ctx.destination);
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(limiter);
      this.master = master;

      // Voice: the analyser sits before the mute gain, so the waveform still moves when muted.
      this.voiceBus = ctx.createGain();
      this.voiceAnalyser = ctx.createAnalyser();
      this.voiceAnalyser.fftSize = 1024;
      this.voiceAnalyser.smoothingTimeConstant = 0.72;
      this.voiceGain = ctx.createGain();
      this.voiceGain.gain.value = this.voiceOn ? 1 : 0;
      this.voiceBus.connect(this.voiceAnalyser);
      this.voiceBus.connect(this.voiceGain);
      this.voiceGain.connect(master);

      // Score: instruments -> duck -> on/off -> master, with a small hall beside the dry signal.
      this.scoreGain = ctx.createGain();
      this.scoreGain.gain.value = this.scoreOn ? SCORE_LEVEL : 0;
      this.scoreGain.connect(master);
      this.duckGain = ctx.createGain();
      this.duckGain.connect(this.scoreGain);
      const mix = ctx.createGain();
      mix.connect(this.duckGain);
      this.scoreAnalyser = ctx.createAnalyser();
      this.scoreAnalyser.fftSize = 1024;
      this.scoreAnalyser.smoothingTimeConstant = 0.82;
      mix.connect(this.scoreAnalyser);

      const hall = ctx.createConvolver();
      hall.buffer = this.makeImpulse(ctx, 2.6);
      const wet = ctx.createGain();
      wet.gain.value = 0.42;
      hall.connect(wet);
      wet.connect(mix);

      this.pianoBus = ctx.createGain();
      this.pianoBus.gain.value = 0.5;
      this.pianoBus.connect(mix);
      this.pianoBus.connect(hall);
      this.droneBus = ctx.createGain();
      this.droneBus.gain.value = 0.16;
      this.droneBus.connect(mix);
      this.droneBus.connect(hall);

      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = 0.1;
      this.sfxGain.connect(master);
      this.sfxGain.connect(hall);

      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  private makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 3.2);
        low += ((Math.random() * 2 - 1) * decay - low) * 0.35;
        d[i] = low;
      }
    }
    return buf;
  }

  private ramp(node: GainNode | null, value: number, tau: number) {
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(value, now, tau);
  }

  private applyDuck(on: boolean) {
    if (on === this.ducked) return;
    this.ducked = on;
    this.ramp(this.duckGain, on ? DUCK_GAIN : 1, on ? 0.09 : 0.5);
  }

  private cancelSuspend() {
    if (this.suspendTimer !== null) window.clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
  }

  /* ------------------------------ score ------------------------------ */

  /** Schedules eighth notes a fraction ahead; stops by itself when frames stop coming. */
  private scheduleScore() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.nextStepAt < ctx.currentTime) this.nextStepAt = ctx.currentTime + 0.08;
    while (this.nextStepAt < ctx.currentTime + 0.3) {
      const inBar = this.step % 8;
      if (inBar === 0) this.barScore = SCORES[this.mood];
      const s = this.barScore;
      const eighth = 30 / s.bpm;
      const chord = s.chords[Math.floor(this.step / 8) % s.chords.length];
      const at = this.nextStepAt;

      if (inBar === 0) {
        this.playDrone(chord, at, eighth * 8, s);
        this.playFelt(chord[0] < 45 ? chord[0] + 12 : chord[0], at, s.velocity * 0.75, s.brightness * 0.7);
      }
      const idx = s.pattern[inBar];
      if (idx >= 0) {
        // Small, repeatable variation in touch and timing keeps the arpeggio human.
        const wobble = Math.sin(this.step * 12.9898) * 0.5 + 0.5;
        this.playFelt(
          chord[idx],
          at + wobble * 0.014,
          s.velocity * (0.55 + wobble * 0.25 + (inBar === 4 ? 0.1 : 0)),
          s.brightness
        );
      }
      this.step += 1;
      this.nextStepAt += eighth;
    }
  }

  private playFelt(midi: number, at: number, velocity: number, brightness: number) {
    const ctx = this.ctx;
    if (!ctx || !this.pianoBus) return;
    const hz = midiToHz(midi);
    const length = 2.6;
    const env = ctx.createGain();
    const peak = 0.3 * velocity;
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(peak, at + 0.012);
    env.gain.setTargetAtTime(peak * 0.3, at + 0.012, 0.22);
    env.gain.setTargetAtTime(0, at + 0.7, 0.5);
    const felt = ctx.createBiquadFilter();
    felt.type = 'lowpass';
    felt.frequency.setValueAtTime(brightness + hz, at);
    felt.frequency.setTargetAtTime(brightness * 0.45 + hz * 0.5, at, 0.25);
    felt.connect(env);
    env.connect(this.pianoBus);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = hz;
    body.connect(felt);
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.value = hz * 2.003;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.22;
    shimmer.connect(shimmerGain);
    shimmerGain.connect(felt);
    body.start(at);
    shimmer.start(at);
    body.stop(at + length);
    shimmer.stop(at + length);
    body.onended = () => {
      env.disconnect();
      felt.disconnect();
      shimmerGain.disconnect();
    };

    if (this.noise) {
      const hammer = ctx.createBufferSource();
      hammer.buffer = this.noise;
      const hammerTone = ctx.createBiquadFilter();
      hammerTone.type = 'lowpass';
      hammerTone.frequency.value = 520;
      const hammerGain = ctx.createGain();
      hammerGain.gain.setValueAtTime(0.05 * velocity, at);
      hammerGain.gain.setTargetAtTime(0, at, 0.016);
      hammer.connect(hammerTone);
      hammerTone.connect(hammerGain);
      hammerGain.connect(this.pianoBus);
      hammer.start(at, (midi * 0.013) % 0.8, 0.12);
      hammer.onended = () => {
        hammerTone.disconnect();
        hammerGain.disconnect();
      };
    }
  }

  private playDrone(chord: number[], at: number, bar: number, s: MoodScore) {
    const ctx = this.ctx;
    if (!ctx || !this.droneBus) return;
    const root = chord[0] > 48 ? chord[0] - 12 : chord[0];
    const end = at + bar * 1.45;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(s.drone, at + bar * 0.4);
    env.gain.setValueAtTime(s.drone, at + bar * 0.9);
    env.gain.linearRampToValueAtTime(0, end);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 340;
    tone.Q.value = 0.6;
    tone.connect(env);
    env.connect(this.droneBus);

    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = 4.6;
    const depth = ctx.createGain();
    depth.gain.value = 3.5;
    vibrato.connect(depth);
    vibrato.start(at);
    vibrato.stop(end);

    [
      [root, -5],
      [root, 5],
      [root + 7, 2],
    ].forEach(([note, detune]) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = midiToHz(note);
      osc.detune.value = detune;
      depth.connect(osc.detune);
      osc.connect(tone);
      osc.start(at);
      osc.stop(end);
    });
    vibrato.onended = () => {
      env.disconnect();
      tone.disconnect();
      depth.disconnect();
    };
  }

  /* ------------------------------- sfx ------------------------------- */

  /** A page brush with a soft chime, for a change of scene. */
  playTransition() {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain || !this.sfxOn || !this.playing || ctx.state !== 'running') return;
    const at = ctx.currentTime + 0.01;
    if (this.noise) {
      const brush = ctx.createBufferSource();
      brush.buffer = this.noise;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.8;
      band.frequency.setValueAtTime(900, at);
      band.frequency.exponentialRampToValueAtTime(3200, at + 0.42);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(0.4, at + 0.14);
      env.gain.linearRampToValueAtTime(0, at + 0.5);
      brush.connect(band);
      band.connect(env);
      env.connect(this.sfxGain);
      brush.start(at, 0, 0.55);
      brush.onended = () => {
        band.disconnect();
        env.disconnect();
      };
    }
    [74, 81].forEach((note, i) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = midiToHz(note);
      const env = ctx.createGain();
      const t = at + 0.1 + i * 0.09;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.42 - i * 0.14, t + 0.01);
      env.gain.setTargetAtTime(0, t + 0.01, 0.32);
      osc.connect(env);
      env.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 2);
      osc.onended = () => env.disconnect();
    });
  }

  /* ----------------------------- analysis ---------------------------- */

  private analyse(speaking: boolean, t: number) {
    const live = speaking && this.active?.source ? this.voiceAnalyser : speaking ? null : this.scoreAnalyser;
    let target = 0;
    if (this.playing && live && this.ctx?.state === 'running') {
      live.getFloatTimeDomainData(this.timeData);
      let sum = 0;
      for (let i = 0; i < this.timeData.length; i++) sum += this.timeData[i] * this.timeData[i];
      target = Math.min(1, Math.sqrt(sum / this.timeData.length) * (speaking ? 5 : 2.4));
      live.getByteFrequencyData(this.freqData);
      const binHz = this.ctx.sampleRate / live.fftSize;
      const top = speaking ? 7000 : 2600;
      for (let b = 0; b < FFT_BANDS; b++) {
        const lo = 80 * Math.pow(top / 80, b / FFT_BANDS);
        const hi = 80 * Math.pow(top / 80, (b + 1) / FFT_BANDS);
        const from = Math.max(1, Math.floor(lo / binHz));
        const to = Math.min(this.freqData.length - 1, Math.max(from, Math.ceil(hi / binHz)));
        let peak = 0;
        for (let i = from; i <= to; i++) peak = Math.max(peak, this.freqData[i]);
        // Lift the treble a little: speech spectra fall off steeply.
        const v = Math.min(1, (peak / 255) * (0.8 + (b / FFT_BANDS) * 0.6));
        this.bands[b] += (v - this.bands[b]) * (v > this.bands[b] ? 0.6 : 0.22);
      }
    } else if (this.playing) {
      // No readable signal (audio blocked or cross-origin): a calm wave derived from film time.
      target = 0.3 + 0.16 * Math.sin(t * 5.1) + 0.1 * Math.sin(t * 11.7);
      for (let b = 0; b < FFT_BANDS; b++) {
        const v = 0.28 + 0.2 * Math.sin(t * 4.3 + b * 0.7) + 0.14 * Math.sin(t * 9.1 - b * 1.3);
        this.bands[b] += (Math.max(0.04, v) - this.bands[b]) * 0.3;
      }
    }
    this.level += (target - this.level) * (target > this.level ? 0.45 : 0.14);
  }
}
