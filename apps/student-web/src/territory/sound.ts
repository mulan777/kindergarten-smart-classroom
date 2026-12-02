import { type VoiceKey } from "@smart-classroom/territory-core";

function resolveApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;
    // 兼容本地离线静态资源打包 APK（file:// / capacitor:// / app://）自动回源线上服务器
    if (protocol === "file:" || protocol === "capacitor:" || protocol === "app:") {
      return "https://huaban.huluidc.com";
    }
    if (port === "5174" || port === "5173") {
      return `${protocol}//${hostname}:4000`;
    }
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
  "n8",
  "n9",
  "n10",
  "pick_kid",
  "confirm_kid",
  "pick_first",
  "turn_dice",
  "turn_spinner",
  "plant_done",
  "final_start",
  "final_done",
  "timeup_curtain"
];

/**
 * 在内存中直接合成 16-bit PCM WAV data URI（零外部依赖、零 blob 协议兼容问题），
 * 让安卓 APK WebView 直接走系统标准 MediaPlayer (STREAM_MUSIC) 通道播放清脆木质/骰子/转盘音效，
 * 彻底绕开部分安卓平板 WebView 中 WebAudio OpenSL ES 无声的问题！
 */
function buildWavDataUri(durationSec: number, sampleFn: (t: number) => number): string {
  const sampleRate = 16000;
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const raw = Math.max(-1, Math.min(1, sampleFn(t)));
    view.setInt16(44 + i * 2, Math.round(raw * 32767), true);
  }

  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function envBurst(t: number, start: number, dur: number, amp: number): number {
  const dt = t - start;
  if (dt < 0 || dt > dur) return 0;
  const attack = Math.min(1, dt / 0.004);
  const decay = Math.exp((-4.8 * dt) / dur);
  return amp * attack * decay;
}

function triWave(phase: number): number {
  const p = phase - Math.floor(phase);
  return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
}

interface SfxBank {
  silent: string;
  pickup: string;
  stickSnaps: string[];
  holePlugs: string[];
  returnDish: string;
  ticks: string[];
  diceClatter: string;
  reveal: string;
  fanfare: string;
  oops: string;
}

let cachedBank: SfxBank | null = null;

function getSfxBank(): SfxBank {
  if (cachedBank) return cachedBank;

  const silent = buildWavDataUri(0.025, () => 0);

  const pickup = buildWavDataUri(0.095, (t) => {
    const f = 540 + (780 - 540) * Math.min(1, t / 0.08);
    return envBurst(t, 0, 0.085, 0.65) * triWave(f * t) + envBurst(t, 0.01, 0.06, 0.35) * Math.sin(2 * Math.PI * 920 * t);
  });

  const stickSnaps = Array.from({ length: 8 }, (_, idx) => {
    const base = 440 + idx * 44;
    return buildWavDataUri(0.14, (t) => {
      const thud = envBurst(t, 0, 0.055, 0.55) * triWave(230 * t);
      const body = envBurst(t, 0.006, 0.125, 0.72) * triWave(base * t);
      const over = envBurst(t, 0.012, 0.085, 0.36) * Math.sin(2 * Math.PI * base * 1.5 * t);
      return thud + body + over;
    });
  });

  const scale = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5];
  const holePlugs = scale.map((f) =>
    buildWavDataUri(0.2, (t) => {
      const knock = envBurst(t, 0, 0.065, 0.65) * triWave((210 - 60 * Math.min(1, t / 0.065)) * t);
      const chime = envBurst(t, 0.012, 0.18, 0.7) * triWave(f * t);
      const sparkle = envBurst(t, 0.02, 0.12, 0.3) * Math.sin(2 * Math.PI * f * 2 * t);
      return knock + chime + sparkle;
    })
  );

  const returnDish = buildWavDataUri(0.18, (t) => {
    return envBurst(t, 0, 0.095, 0.58) * triWave(440 * t) + envBurst(t, 0.045, 0.13, 0.52) * Math.sin(2 * Math.PI * 330 * t);
  });

  const ticks = Array.from({ length: 5 }, (_, idx) => {
    const f = 780 + idx * 65;
    return buildWavDataUri(0.06, (t) => envBurst(t, 0, 0.055, 0.68) * triWave(f * t));
  });

  const hits = [0, 0.085, 0.18, 0.29, 0.41, 0.53];
  const diceClatter = buildWavDataUri(0.62, (t) => {
    let sum = 0;
    for (let i = 0; i < hits.length; i += 1) {
      const d = hits[i];
      const f1 = 560 + (i % 3) * 135;
      const f2 = 275 + (i % 2) * 75;
      sum += envBurst(t, d, 0.06, 0.65) * triWave(f1 * (t - d));
      sum += envBurst(t, d, 0.05, 0.42) * Math.sin(2 * Math.PI * f2 * (t - d));
    }
    return sum;
  });

  const reveal = buildWavDataUri(0.36, (t) => {
    return (
      envBurst(t, 0, 0.15, 0.62) * triWave(587.33 * t) +
      envBurst(t, 0.1, 0.25, 0.68) * Math.sin(2 * Math.PI * 880 * t)
    );
  });

  const fanfare = buildWavDataUri(0.66, (t) => {
    return (
      envBurst(t, 0, 0.15, 0.62) * triWave(523.25 * t) +
      envBurst(t, 0.1, 0.15, 0.62) * triWave(659.25 * t) +
      envBurst(t, 0.2, 0.18, 0.66) * triWave(783.99 * t) +
      envBurst(t, 0.31, 0.34, 0.72) * Math.sin(2 * Math.PI * 1046.5 * t)
    );
  });

  const oops = buildWavDataUri(0.35, (t) => {
    return (
      envBurst(t, 0, 0.16, 0.58) * triWave(370 * t) +
      envBurst(t, 0.13, 0.21, 0.54) * Math.sin(2 * Math.PI * 311 * t)
    );
  });

  cachedBank = { silent, pickup, stickSnaps, holePlugs, returnDish, ticks, diceClatter, reveal, fanfare, oops };
  return cachedBank;
}

function createInlineAudio(): HTMLAudioElement {
  const a = new Audio();
  a.preload = "auto";
  a.volume = 1.0;
  a.setAttribute("playsinline", "true");
  a.setAttribute("webkit-playsinline", "true");
  return a;
}

class SoundManager {
  private ctx: AudioContext | null = null;
  private masterOut: AudioNode | null = null;
  private voiceGain: GainNode | null = null;
  private muted = false;

  // 安卓 APK WebView 核心通道：预创建的持久化 HTMLAudioElement 池（走系统 STREAM_MUSIC 媒体音量）
  private voiceAudio: HTMLAudioElement | null = null;
  private sfxPool: HTMLAudioElement[] = [];
  private sfxCursor = 0;
  private htmlVoiceUnlocked = false;
  private htmlSfxUnlocked = false;
  private readyListeners = new Set<() => void>();

  private currentSource: AudioBufferSourceNode | null = null;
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
  private pendingReplayKeys: VoiceKey[] | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      this.ensureHtmlAudioPool();
      this.installGlobalGestureUnlock();
      window.setTimeout(() => {
        getSfxBank();
        this.preloadHotVoices();
      }, 200);
    }
  }

  private ensureHtmlAudioPool() {
    if (typeof window === "undefined") return;
    if (!this.voiceAudio) {
      this.voiceAudio = createInlineAudio();
    }
    if (this.sfxPool.length === 0) {
      for (let i = 0; i < 5; i += 1) {
        this.sfxPool.push(createInlineAudio());
      }
    }
  }

  private notifyReady() {
    for (const fn of this.readyListeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  onReady(fn: () => void): () => void {
    this.readyListeners.add(fn);
    return () => {
      this.readyListeners.delete(fn);
    };
  }

  isReady(): boolean {
    return this.htmlVoiceUnlocked || this.htmlSfxUnlocked || this.ctx?.state === "running";
  }

  getState(): string {
    if (this.htmlVoiceUnlocked) return "running";
    return this.ctx?.state ?? "uninitialized";
  }

  private installGlobalGestureUnlock() {
    const onGesture = () => {
      this.unlock();
      if (this.pendingReplayKeys && !this.muted && !this.playing) {
        const keys = this.pendingReplayKeys;
        window.setTimeout(() => {
          if (this.pendingReplayKeys === keys && !this.muted && !this.playing && this.isReady()) {
            this.pendingReplayKeys = null;
            this.speakKeys(keys, true);
          }
        }, 120);
      }
    };
    // 不加 passive: true，确保安卓 System WebView 将 touchend / click 识别为有效媒体激活手势
    const opts: AddEventListenerOptions = { capture: true };
    for (const evt of ["touchend", "click", "pointerup", "mousedown", "touchstart", "pointerdown", "keydown"]) {
      window.addEventListener(evt, onGesture, opts);
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try {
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
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.voiceGain) this.voiceGain.gain.value = m ? 0 : 1.25;
    if (this.voiceAudio) this.voiceAudio.muted = m;
    for (const el of this.sfxPool) el.muted = m;
    if (m) this.stopVoice();
  }

  isMuted() {
    return this.muted;
  }

  unlock() {
    try {
      this.ensureHtmlAudioPool();
      const bank = getSfxBank();

      // 1) 同步在手势内解锁持久化语音 <audio>，解锁后即使在 setTimeout / Socket 回调中换 src 播放也 100% 放行！
      if (this.voiceAudio && !this.htmlVoiceUnlocked && !this.playing) {
        this.voiceAudio.src = bank.silent;
        const vp = this.voiceAudio.play();
        if (vp && typeof vp.then === "function") {
          vp.then(() => {
            if (!this.htmlVoiceUnlocked) {
              this.htmlVoiceUnlocked = true;
              this.notifyReady();
            }
          }).catch(() => {});
        }
      }

      // 2) 同步解锁音效 <audio> 池
      if (!this.htmlSfxUnlocked) {
        for (const el of this.sfxPool) {
          if (el.paused) {
            el.src = bank.silent;
            const sp = el.play();
            if (sp && typeof sp.then === "function") {
              sp.then(() => {
                if (!this.htmlSfxUnlocked) {
                  this.htmlSfxUnlocked = true;
                  this.notifyReady();
                }
              }).catch(() => {});
            }
          }
        }
      }

      // 3) 同步唤醒备用 WebAudio 通道
      const ctx = this.ensureContext();
      if (ctx && ctx.state === "suspended") {
        void ctx
          .resume()
          .then(() => {
            try {
              const b = ctx.createBuffer(1, 1, ctx.sampleRate);
              const s = ctx.createBufferSource();
              s.buffer = b;
              s.connect(ctx.destination);
              s.start(0);
            } catch {
              // ignore
            }
            this.notifyReady();
          })
          .catch(() => {});
      }

      if (!this.preloaded) {
        this.preloaded = true;
        this.preloadHotVoices();
      }
    } catch {
      // ignore
    }
  }

  /** 供界面“点我开声音”按钮一键测试出声 */
  unlockWithChime() {
    this.unlock();
    this.sfxFanfare();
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
      // 预热浏览器 / WebView HTTP 缓存（同时缓存字节供备用 WebAudio 使用）
      void this.fetchRaw(rawUrl).finally(() => {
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
    if (this.voiceAudio) {
      try {
        this.voiceAudio.onended = null;
        this.voiceAudio.onerror = null;
        this.voiceAudio.pause();
      } catch {
        // ignore
      }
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
    if (!this.isReady()) {
      this.pendingReplayKeys = keys;
    } else {
      this.pendingReplayKeys = null;
    }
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

  speakMixed(items: Array<{ key?: VoiceKey; text?: string }>, interrupt = true) {
    if (this.muted || items.length === 0) return;
    const sig = `m:${items.map((x) => x.key ?? x.text ?? "").join("|")}`;
    if (interrupt && this.isDuplicate(sig)) return;
    if (interrupt) {
      this.stopVoice();
      this.lastSig = sig;
      this.lastSigAt = performance.now();
    }
    const gen = this.playGen;
    for (const item of items) {
      if (item.key) {
        this.queue.push(`${API_BASE}/territory/audio/${item.key}.mp3`);
      } else if (item.text?.trim()) {
        this.queue.push(`${API_BASE}/territory/tts?text=${encodeURIComponent(item.text.trim())}`);
      }
    }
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

  /**
   * 优先通过预解锁的单个持久化 HTMLAudioElement 播放 MP3：
   * 1. 在安卓 APK WebView 中直接走系统 MediaPlayer (STREAM_MUSIC)，100% 兼容 24kHz MP3 且受平板媒体音量控制
   * 2. 若持久化 <audio> 尚未被手势解锁，则平滑回退到已唤醒的 WebAudio AudioContext
   * 3. 绝不调用 speechSynthesis 机械音，杜绝二次异音重播
   */
  private async playOne(url: string, gen: number): Promise<void> {
    if (gen !== this.playGen || this.muted) return;
    this.ensureHtmlAudioPool();

    if (this.voiceAudio) {
      const playedByHtml = await new Promise<boolean>((resolve) => {
        if (gen !== this.playGen || this.muted || !this.voiceAudio) return resolve(false);
        const audio = this.voiceAudio;
        let settled = false;
        let guard = 0;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (guard) window.clearTimeout(guard);
          if (this.abortCurrentPlay === abortFn) this.abortCurrentPlay = null;
          audio.onended = null;
          audio.onerror = null;
          resolve(ok);
        };
        const abortFn = () => finish(true);
        this.abortCurrentPlay = abortFn;
        guard = window.setTimeout(() => {
          if (gen === this.playGen) {
            try {
              audio.pause();
            } catch {
              // ignore
            }
          }
          finish(true);
        }, 15000);

        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        audio.muted = this.muted;
        audio.volume = 1.0;
        audio.src = url;
        const p = audio.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (gen !== this.playGen) return;
            this.htmlVoiceUnlocked = true;
            this.pendingReplayKeys = null;
            this.notifyReady();
          }).catch(() => {
            finish(false);
          });
        }
      });

      if (playedByHtml || gen !== this.playGen || this.muted) return;
    }

    // 备用通道：若 HTMLAudio 尚未解锁，尝试通过 WebAudio 播放
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise<void>((r) => window.setTimeout(r, 400))
      ]);
    }
    if (gen !== this.playGen || this.muted) return;

    if (ctx && ctx.state === "running" && this.voiceGain) {
      const buf = await this.loadBuffer(url);
      if (buf && gen === this.playGen && !this.muted) {
        this.pendingReplayKeys = null;
        await new Promise<void>((resolve) => {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.voiceGain!);
          this.currentSource = src;
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            if (this.currentSource === src) this.currentSource = null;
            resolve();
          };
          const guard = window.setTimeout(finish, Math.ceil(buf.duration * 1000) + 1500);
          src.onended = () => {
            window.clearTimeout(guard);
            finish();
          };
          src.start(0);
        });
      }
    }
  }

  /**
   * 播放游戏操作音效：优先走预解锁 HTMLAudioElement + 内存 PCM WAV（安卓 APK 100% 出声），
   * 若 HTMLAudio 尚未解锁则回退到 WebAudio Oscillator
   */
  private playSfxWav(wavUri: string, fallbackOsc: () => void) {
    if (this.muted) return;
    this.pendingReplayKeys = null;
    this.ensureHtmlAudioPool();

    if (this.sfxPool.length > 0) {
      const el = this.sfxPool[this.sfxCursor % this.sfxPool.length];
      this.sfxCursor = (this.sfxCursor + 1) % this.sfxPool.length;
      try {
        el.muted = this.muted;
        el.volume = 0.95;
        el.src = wavUri;
        const p = el.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (!this.htmlSfxUnlocked) {
              this.htmlSfxUnlocked = true;
              this.notifyReady();
            }
          }).catch(() => {
            fallbackOsc();
          });
          return;
        }
        return;
      } catch {
        // fall through to WebAudio
      }
    }
    fallbackOsc();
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
    const bank = getSfxBank();
    this.playSfxWav(bank.pickup, () => {
      this.tone(540, 0.075, "triangle", 0.38, 0, 760);
      this.tone(860, 0.055, "sine", 0.22, 0.012);
    });
  }

  sfxStickSnap(slotIdx = 0) {
    const bank = getSfxBank();
    const clamped = Math.max(0, Math.min(bank.stickSnaps.length - 1, slotIdx));
    this.playSfxWav(bank.stickSnaps[clamped], () => {
      const base = 440 + Math.min(8, slotIdx) * 42;
      this.tone(240, 0.055, "triangle", 0.38);
      this.tone(base, 0.12, "triangle", 0.44, 0.01);
      this.tone(base * 1.5, 0.08, "sine", 0.24, 0.02);
    });
  }

  sfxHolePlug(count = 0) {
    const bank = getSfxBank();
    const idx = Math.abs(count) % bank.holePlugs.length;
    this.playSfxWav(bank.holePlugs[idx], () => {
      const scale = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5];
      const f = scale[idx];
      this.tone(210, 0.07, "triangle", 0.45, 0, 140);
      this.tone(f, 0.18, "triangle", 0.42, 0.015);
      this.tone(f * 2, 0.11, "sine", 0.18, 0.025);
    });
  }

  sfxReturnDish() {
    const bank = getSfxBank();
    this.playSfxWav(bank.returnDish, () => {
      this.tone(440, 0.09, "triangle", 0.36);
      this.tone(330, 0.13, "sine", 0.32, 0.045);
    });
  }

  sfxPop(pitchBoost = 0) {
    this.sfxStickSnap(pitchBoost);
  }

  sfxRemove() {
    this.sfxReturnDish();
  }

  sfxTick(step = 0) {
    const bank = getSfxBank();
    const idx = Math.abs(step) % bank.ticks.length;
    this.playSfxWav(bank.ticks[idx], () => {
      this.tone(760 + idx * 60, 0.05, "triangle", 0.34);
    });
  }

  sfxDiceClatter() {
    const bank = getSfxBank();
    this.playSfxWav(bank.diceClatter, () => {
      [0, 0.085, 0.18, 0.29, 0.42, 0.55].forEach((d, idx) => {
        this.tone(560 + (idx % 3) * 130, 0.055, "triangle", 0.38, d);
        this.tone(280 + (idx % 2) * 70, 0.045, "sine", 0.26, d);
      });
    });
  }

  sfxReveal() {
    const bank = getSfxBank();
    this.playSfxWav(bank.reveal, () => {
      this.tone(587.33, 0.14, "triangle", 0.36, 0);
      this.tone(880, 0.26, "sine", 0.38, 0.1);
    });
  }

  sfxFanfare() {
    const bank = getSfxBank();
    this.playSfxWav(bank.fanfare, () => {
      this.tone(523.25, 0.15, "triangle", 0.38, 0);
      this.tone(659.25, 0.15, "triangle", 0.38, 0.1);
      this.tone(783.99, 0.18, "triangle", 0.4, 0.2);
      this.tone(1046.5, 0.34, "sine", 0.42, 0.31);
    });
  }

  sfxGentleOops() {
    const bank = getSfxBank();
    this.playSfxWav(bank.oops, () => {
      this.tone(370, 0.16, "triangle", 0.34, 0);
      this.tone(311, 0.22, "sine", 0.32, 0.13);
    });
  }
}

export const sound = new SoundManager();
if (typeof window !== "undefined") {
  (window as unknown as { __territorySound?: SoundManager }).__territorySound = sound;
}
