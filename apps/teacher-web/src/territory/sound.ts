import { type VoiceKey } from "@smart-classroom/territory-core";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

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
  private muted = false;
  private currentAudio: HTMLAudioElement | null = null;
  private queue: string[] = [];
  private playing = false;
  private playGen = 0;
  private blobCache = new Map<string, string>();
  private preloaded = false;
  private lastSig = "";
  private lastSigAt = 0;

  setMuted(m: boolean) {
    this.muted = m;
    if (m) this.stopVoice();
  }

  isMuted() {
    return this.muted;
  }

  unlock() {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!this.ctx && AC) this.ctx = new AC();
      if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
      if (!this.preloaded) {
        this.preloaded = true;
        this.preloadHotVoices();
      }
    } catch {
      // ignore
    }
  }

  private preloadHotVoices() {
    let idx = 0;
    const step = () => {
      if (idx >= HOT_KEYS.length) return;
      const key = HOT_KEYS[idx++];
      const rawUrl = `${API_BASE}/territory/audio/${key}.mp3`;
      fetch(rawUrl)
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => {
          if (b && b.size > 100) this.blobCache.set(rawUrl, URL.createObjectURL(b));
        })
        .catch(() => {})
        .finally(() => {
          window.setTimeout(step, 120);
        });
    };
    window.setTimeout(step, 300);
  }

  private detachAudio(audio: HTMLAudioElement | null) {
    if (!audio) return;
    try {
      audio.onended = null;
      audio.onerror = null;
      audio.onplaying = null;
      audio.onloadedmetadata = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // ignore
    }
  }

  stopVoice() {
    this.playGen += 1;
    this.queue = [];
    this.playing = false;
    if (this.currentAudio) {
      this.detachAudio(this.currentAudio);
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
    if (sig === this.lastSig && now - this.lastSigAt < 1500 && (this.playing || this.queue.length > 0)) {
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
      await this.playAudioUrl(nextUrl, gen);
    }
    if (gen === this.playGen) this.playing = false;
  }

  /**
   * 仅播放统一的服务端神经网络童声 MP3（绝不降级调用浏览器机械音 speechSynthesis，彻底杜绝二次异音重播！）
   */
  private playAudioUrl(url: string, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.playGen || this.muted) return resolve();
      const effectiveUrl = this.blobCache.get(url) ?? url;
      const audio = new Audio(effectiveUrl);
      this.currentAudio = audio;
      let settled = false;
      let loadTimer: number | null = null;
      let endTimer: number | null = null;

      const clearTimers = () => {
        if (loadTimer != null) {
          window.clearTimeout(loadTimer);
          loadTimer = null;
        }
        if (endTimer != null) {
          window.clearTimeout(endTimer);
          endTimer = null;
        }
      };

      const finish = (abortPlayback: boolean) => {
        if (settled) return;
        settled = true;
        clearTimers();
        if (abortPlayback) this.detachAudio(audio);
        if (this.currentAudio === audio) this.currentAudio = null;
        resolve();
      };

      const armEndGuard = () => {
        if (loadTimer != null) {
          window.clearTimeout(loadTimer);
          loadTimer = null;
        }
        if (endTimer != null) window.clearTimeout(endTimer);
        const durMs = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 + 2500 : 35000;
        endTimer = window.setTimeout(() => finish(true), durMs);
      };

      // 加载超时仅在尚未出声前生效；一旦开始播放立即清除！
      loadTimer = window.setTimeout(() => finish(true), 8000);

      audio.onplaying = armEndGuard;
      audio.onloadedmetadata = () => {
        if (!audio.paused) armEndGuard();
      };
      audio.onended = () => finish(false);
      audio.onerror = () => finish(true);

      const p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (!settled) armEndGuard();
        }).catch(() => finish(true));
      }
    });
  }

  private tone(freq: number, dur: number, type: OscillatorType = "sine", gainVal = 0.16, delay = 0) {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gainVal, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      // ignore
    }
  }

  sfxPickup() {
    this.tone(520, 0.055, "triangle", 0.16);
    this.tone(780, 0.045, "sine", 0.09, 0.015);
  }

  sfxStickSnap(slotIdx = 0) {
    this.tone(430 + slotIdx * 38, 0.08, "triangle", 0.22);
    this.tone(690 + slotIdx * 44, 0.05, "sine", 0.12, 0.02);
  }

  sfxHolePlug(count = 0) {
    const scale = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77, 1046.5];
    const f = scale[count % scale.length];
    this.tone(240, 0.06, "triangle", 0.2);
    this.tone(f, 0.13, "sine", 0.2, 0.018);
  }

  sfxReturnDish() {
    this.tone(360, 0.07, "triangle", 0.18);
    this.tone(285, 0.09, "sine", 0.14, 0.03);
  }

  sfxDiceClatter() {
    [0, 0.09, 0.19, 0.31, 0.45, 0.58].forEach((d, idx) => {
      this.tone(580 + (idx % 3) * 110, 0.04, "triangle", 0.14, d);
    });
  }

  sfxPop(pitch = 0) {
    this.sfxStickSnap(pitch);
  }

  sfxTick(step = 0) {
    this.tone(720 + (step % 5) * 60, 0.04, "triangle", 0.13);
  }

  sfxFanfare() {
    this.tone(523.25, 0.14, "triangle", 0.2, 0);
    this.tone(659.25, 0.14, "triangle", 0.2, 0.1);
    this.tone(783.99, 0.16, "triangle", 0.22, 0.2);
    this.tone(1046.5, 0.3, "sine", 0.24, 0.31);
  }

  sfxReveal() {
    this.tone(587.33, 0.12, "sine", 0.18, 0);
    this.tone(880, 0.24, "triangle", 0.2, 0.11);
  }
}

export const teacherSound = new TeacherSoundManager();
