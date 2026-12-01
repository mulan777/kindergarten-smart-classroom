import { VOICE_PROMPTS, type VoiceKey } from "@smart-classroom/territory-core";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

class SoundManager {
  private ctx: AudioContext | null = null;
  private muted = false;
  private currentAudio: HTMLAudioElement | null = null;
  private queue: Array<{ url: string; fallbackText: string }> = [];
  private playing = false;
  private playGen = 0;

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
      if (this.ctx && this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
    } catch {
      // ignore
    }
  }

  stopVoice() {
    this.playGen += 1;
    this.queue = [];
    this.playing = false;
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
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

  speakKeys(keys: VoiceKey[], interrupt = true) {
    if (this.muted || keys.length === 0) return;
    if (interrupt) this.stopVoice();
    const gen = this.playGen;
    for (const key of keys) {
      this.queue.push({
        url: `${API_BASE}/territory/audio/${key}.mp3`,
        fallbackText: VOICE_PROMPTS[key] ?? ""
      });
    }
    if (!this.playing) void this.drain(gen);
  }

  speakText(text: string, interrupt = true) {
    if (this.muted || !text.trim()) return;
    if (interrupt) this.stopVoice();
    const gen = this.playGen;
    this.queue.push({
      url: `${API_BASE}/territory/tts?text=${encodeURIComponent(text.trim())}`,
      fallbackText: text.trim()
    });
    if (!this.playing) void this.drain(gen);
  }

  speakMixed(items: Array<{ key?: VoiceKey; text?: string }>, interrupt = true) {
    if (this.muted || items.length === 0) return;
    if (interrupt) this.stopVoice();
    const gen = this.playGen;
    for (const item of items) {
      if (item.key) {
        this.queue.push({
          url: `${API_BASE}/territory/audio/${item.key}.mp3`,
          fallbackText: VOICE_PROMPTS[item.key] ?? ""
        });
      } else if (item.text?.trim()) {
        this.queue.push({
          url: `${API_BASE}/territory/tts?text=${encodeURIComponent(item.text.trim())}`,
          fallbackText: item.text.trim()
        });
      }
    }
    if (!this.playing) void this.drain(gen);
  }

  private async drain(gen: number) {
    this.playing = true;
    while (this.queue.length > 0 && gen === this.playGen && !this.muted) {
      const next = this.queue.shift()!;
      const ok = await this.playAudioUrl(next.url, gen);
      if (!ok && gen === this.playGen && !this.muted && next.fallbackText) {
        await this.fallbackSpeech(next.fallbackText, gen);
      }
    }
    if (gen === this.playGen) this.playing = false;
  }

  private playAudioUrl(url: string, gen: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (gen !== this.playGen || this.muted) return resolve(true);
      const audio = new Audio(url);
      this.currentAudio = audio;
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.currentAudio === audio) this.currentAudio = null;
        resolve(ok);
      };
      audio.onended = () => done(true);
      audio.onerror = () => done(false);
      const timer = window.setTimeout(() => done(false), 9000);
      const cleanup = (ok: boolean) => {
        window.clearTimeout(timer);
        done(ok);
      };
      audio.onended = () => cleanup(true);
      audio.onerror = () => cleanup(false);
      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => cleanup(false));
      }
    });
  }

  private fallbackSpeech(text: string, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.playGen || this.muted || typeof window === "undefined" || !("speechSynthesis" in window)) {
        return resolve();
      }
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "zh-CN";
        u.rate = 0.96;
        u.pitch = 1.1;
        const timer = window.setTimeout(() => resolve(), 5500);
        u.onend = () => {
          window.clearTimeout(timer);
          resolve();
        };
        u.onerror = () => {
          window.clearTimeout(timer);
          resolve();
        };
        window.speechSynthesis.speak(u);
      } catch {
        resolve();
      }
    });
  }

  // --- Synthesized Web Audio sound effects ---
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
      g.gain.exponentialRampToValueAtTime(gainVal, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      // ignore
    }
  }

  sfxPop(pitchBoost = 0) {
    this.tone(420 + pitchBoost * 36, 0.09, "triangle", 0.22);
    this.tone(680 + pitchBoost * 45, 0.06, "sine", 0.12, 0.02);
  }

  sfxRemove() {
    this.tone(300, 0.08, "triangle", 0.16);
    this.tone(220, 0.07, "sine", 0.1, 0.02);
  }

  sfxTick(step = 0) {
    this.tone(760 + (step % 4) * 55, 0.04, "triangle", 0.12);
  }

  sfxPlant(index = 0) {
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    const f = scale[index % scale.length];
    this.tone(f, 0.14, "sine", 0.2);
    this.tone(f * 1.5, 0.09, "triangle", 0.08, 0.03);
  }

  sfxFanfare() {
    this.tone(523.25, 0.14, "triangle", 0.2, 0);
    this.tone(659.25, 0.14, "triangle", 0.2, 0.1);
    this.tone(783.99, 0.16, "triangle", 0.22, 0.2);
    this.tone(1046.5, 0.28, "sine", 0.22, 0.31);
  }

  sfxGentleOops() {
    this.tone(370, 0.16, "sine", 0.16, 0);
    this.tone(311, 0.22, "sine", 0.15, 0.14);
  }
}

export const sound = new SoundManager();
