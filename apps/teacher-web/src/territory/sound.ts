import { type VoiceKey } from "@smart-classroom/territory-core";

function resolveApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (typeof window !== "undefined" && (window.location.port === "5174" || window.location.port === "5173")) {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return "";
}

const API_BASE = resolveApiBase();

const HOT_KEYS: VoiceKey[] = [
  "rolled_prefix",
  "spun_prefix",
  "n1",
  "n2",
  "n3",
  "n4",
  "n5",
  "n6",
  "n7",
  "rule_step1",
  "rule_step2_ask",
  "rule_step2_ans",
  "rule_step3_ask",
  "rule_step3_ans",
  "rule_step3_end",
  "final_start",
  "lottery_start",
  "lottery_done",
  "game2_intro",
  "review_start",
  "timeup_curtain"
];

class TeacherSoundManager {
  private ctx: AudioContext | null = null;
  private masterOut: AudioNode | null = null;
  private voiceGain: GainNode | null = null;
  private muted = false;
  private currentSource: AudioBufferSourceNode | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  private abortCurrentPlay: (() => void) | null = null;
  private queue: string[] = [];
  private playing = false;
  private playGen = 0;
  private rawCache = new Map<string, ArrayBuffer>();
  private bufCache = new Map<string, AudioBuffer>();
  private inflightFetch = new Map<string, Promise<ArrayBuffer | null>>();
  private preloaded = false;
  private lastSig = "";
  private lastSigAt = 0;

  constructor() {
    if (typeof window !== "undefined") {
      this.installGlobalGestureUnlock();
      window.setTimeout(() => this.preloadHotVoices(), 250);
    }
  }

  private installGlobalGestureUnlock() {
    const onGesture = () => this.unlock();
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    for (const evt of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "click", "keydown"]) {
      window.addEventListener(evt, onGesture, opts);
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      comp.connect(ctx.destination);
      this.masterOut = comp;

      const vg = ctx.createGain();
      vg.gain.value = 1.25;
      vg.connect(comp);
      this.voiceGain = vg;
    }
    return this.ctx;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.voiceGain) this.voiceGain.gain.value = m ? 0 : 1.25;
    if (m) this.stopVoice();
  }

  isMuted() {
    return this.muted;
  }

  unlock() {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        void ctx.resume().then(() => {
          try {
            const b = ctx.createBuffer(1, 1, ctx.sampleRate);
            const s = ctx.createBufferSource();
            s.buffer = b;
            s.connect(ctx.destination);
            s.start(0);
          } catch {
            // ignore
          }
        });
      }
      if (!this.preloaded) {
        this.preloaded = true;
        this.preloadHotVoices();
      }
    } catch {
      // ignore
    }
  }

  private fetchRaw(url: string): Promise<ArrayBuffer | null> {
    const cached = this.rawCache.get(url);
    if (cached) return Promise.resolve(cached);
    const existing = this.inflightFetch.get(url);
    if (existing) return existing;
    const job = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => {
        if (ab && ab.byteLength > 100) {
          this.rawCache.set(url, ab);
          return ab;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        this.inflightFetch.delete(url);
      });
    this.inflightFetch.set(url, job);
    return job;
  }

  private async loadBuffer(url: string): Promise<AudioBuffer | null> {
    const hit = this.bufCache.get(url);
    if (hit) return hit;
    const ab = await this.fetchRaw(url);
    if (!ab) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      this.bufCache.set(url, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private preloadHotVoices() {
    let idx = 0;
    const step = () => {
      if (idx >= HOT_KEYS.length) return;
      const key = HOT_KEYS[idx++];
      const rawUrl = `${API_BASE}/territory/audio/${key}.mp3`;
      void this.fetchRaw(rawUrl)
        .then(() => {
          if (this.ctx) return this.loadBuffer(rawUrl);
          return null;
        })
        .finally(() => {
          window.setTimeout(step, 90);
        });
    };
    step();
  }

  stopVoice() {
    this.playGen += 1;
    this.queue = [];
    this.playing = false;
    if (this.abortCurrentPlay) {
      const abort = this.abortCurrentPlay;
      this.abortCurrentPlay = null;
      abort();
    }
    if (this.currentSource) {
      try {
        this.currentSource.onended = null;
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // ignore
      }
      this.currentSource = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.onended = null;
        this.currentAudio.onerror = null;
        this.currentAudio.pause();
        this.currentAudio.removeAttribute("src");
      } catch {
        // ignore
      }
      this.currentAudio = null;
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
  }

  private isDuplicate(sig: string): boolean {
    const now = performance.now();
    if (sig === this.lastSig && now - this.lastSigAt < 1200 && (this.playing || this.queue.length > 0)) {
      return true;
    }
    this.lastSig = sig;
    this.lastSigAt = now;
    return false;
  }

  speakKeys(keys: VoiceKey[], interrupt = true) {
    if (this.muted || keys.length === 0) return;
    const sig = `k:${keys.join(",")}`;
    if (interrupt && this.isDuplicate(sig)) return;
    if (interrupt) {
      this.stopVoice();
      this.lastSig = sig;
      this.lastSigAt = performance.now();
    }
    const gen = this.playGen;
    for (const key of keys) {
      this.queue.push(`${API_BASE}/territory/audio/${key}.mp3`);
    }
    if (!this.playing) void this.drain(gen);
  }

  speakText(text: string, interrupt = true) {
    const clean = text.trim();
    if (this.muted || !clean) return;
    const sig = `t:${clean}`;
    if (interrupt && this.isDuplicate(sig)) return;
    if (interrupt) {
      this.stopVoice();
      this.lastSig = sig;
      this.lastSigAt = performance.now();
    }
    const gen = this.playGen;
    this.queue.push(`${API_BASE}/territory/tts?text=${encodeURIComponent(clean)}`);
    if (!this.playing) void this.drain(gen);
  }

  private async drain(gen: number) {
    this.playing = true;
    while (this.queue.length > 0 && gen === this.playGen && !this.muted) {
      const nextUrl = this.queue.shift()!;
      await this.playOne(nextUrl, gen);
    }
    if (gen === this.playGen) this.playing = false;
  }

  private async playOne(url: string, gen: number): Promise<void> {
    if (gen !== this.playGen || this.muted) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise<void>((r) => window.setTimeout(r, 450))
      ]);
    }

    if (gen !== this.playGen || this.muted) return;

    if (ctx && ctx.state === "running" && this.voiceGain) {
      const buf = await this.loadBuffer(url);
      if (buf && gen === this.playGen && !this.muted) {
        await new Promise<void>((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.voiceGain!);
          this.currentSource = src;
          let done = false;
          let guard = 0;
          const finish = () => {
            if (done) return;
            done = true;
            if (guard) window.clearTimeout(guard);
            if (this.abortCurrentPlay === finish) this.abortCurrentPlay = null;
            if (this.currentSource === src) this.currentSource = null;
            resolve();
          };
          this.abortCurrentPlay = finish;
          guard = window.setTimeout(finish, Math.ceil(buf.duration * 1000) + 1500);
          src.onended = finish;
          src.start(0);
        });
        return;
      }
    }

    await new Promise<void>((resolve) => {
      if (gen !== this.playGen || this.muted) return resolve();
      const audio = new Audio(url);
      this.currentAudio = audio;
      let done = false;
      let guard = 0;
      const finish = () => {
        if (done) return;
        done = true;
        if (guard) window.clearTimeout(guard);
        if (this.abortCurrentPlay === finish) this.abortCurrentPlay = null;
        if (this.currentAudio === audio) this.currentAudio = null;
        resolve();
      };
      this.abortCurrentPlay = finish;
      guard = window.setTimeout(() => {
        try {
          audio.pause();
        } catch {
          // ignore
        }
        finish();
      }, 15000);
      audio.onended = finish;
      audio.onerror = finish;
      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => finish());
      }
    });
  }

  private tone(freq: number, dur: number, type: OscillatorType = "sine", gainVal = 0.34, delay = 0, slideTo?: number) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterOut) return;

    const fire = () => {
      if (this.muted || ctx.state !== "running" || !this.masterOut) return;
      try {
        const t0 = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(gainVal, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(this.masterOut);
        osc.start(t0);
        osc.stop(t0 + dur + 0.025);
      } catch {
        // ignore
      }
    };

    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => fire())
        .catch(() => {});
    } else {
      fire();
    }
  }

  sfxPickup() {
    this.tone(540, 0.075, "triangle", 0.38, 0, 760);
    this.tone(860, 0.055, "sine", 0.22, 0.012);
  }

  sfxStickSnap(slotIdx = 0) {
    const base = 440 + Math.min(8, slotIdx) * 42;
    this.tone(240, 0.055, "triangle", 0.38);
    this.tone(base, 0.12, "triangle", 0.44, 0.01);
    this.tone(base * 1.5, 0.08, "sine", 0.24, 0.02);
  }

  sfxHolePlug(count = 0) {
    const scale = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5];
    const f = scale[count % scale.length];
    this.tone(210, 0.07, "triangle", 0.45, 0, 140);
    this.tone(f, 0.18, "triangle", 0.42, 0.015);
    this.tone(f * 2, 0.11, "sine", 0.18, 0.025);
  }

  sfxReturnDish() {
    this.tone(440, 0.09, "triangle", 0.36);
    this.tone(330, 0.13, "sine", 0.32, 0.045);
  }

  sfxDiceClatter() {
    [0, 0.085, 0.18, 0.29, 0.42, 0.55].forEach((d, idx) => {
      this.tone(560 + (idx % 3) * 130, 0.055, "triangle", 0.38, d);
      this.tone(280 + (idx % 2) * 70, 0.045, "sine", 0.26, d);
    });
  }

  sfxPop(pitch = 0) {
    this.sfxStickSnap(pitch);
  }

  sfxTick(step = 0) {
    this.tone(760 + (step % 5) * 60, 0.05, "triangle", 0.34);
  }

  sfxFanfare() {
    this.tone(523.25, 0.15, "triangle", 0.38, 0);
    this.tone(659.25, 0.15, "triangle", 0.38, 0.1);
    this.tone(783.99, 0.18, "triangle", 0.4, 0.2);
    this.tone(1046.5, 0.34, "sine", 0.42, 0.31);
  }

  sfxReveal() {
    this.tone(587.33, 0.14, "triangle", 0.36, 0);
    this.tone(880, 0.26, "sine", 0.38, 0.1);
  }
}

export const teacherSound = new TeacherSoundManager();
