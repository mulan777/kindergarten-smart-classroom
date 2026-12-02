import { useEffect, useRef, useState } from "react";
import {
  FILM_CLIPS,
  FILM_EVENTS,
  FILM_SCENES,
  FILM_TOTAL,
  IntroFilm,
  sceneIndexAt,
  speakerAt,
  type SfxKind
} from "./introFilm";
import { teacherSound } from "./sound";

function getApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (window.location.port === "5173" || window.location.port === "5174") {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return window.location.origin;
}

/** 配音 + 音效 + 八音盒背景乐（同一 AudioContext，口型由音量实时驱动） */
class FilmAudio {
  ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private voiceGain: GainNode | null = null;
  private fxGain: GainNode | null = null;
  private raw = new Map<string, ArrayBuffer>();
  private buffers = new Map<string, AudioBuffer>();
  private sources = new Map<number, AudioBufferSourceNode>();
  private started = new Set<number>();
  private lastBeat = -1;
  private noise: AudioBuffer | null = null;
  private timeBuf = new Uint8Array(512);

  preload(apiBase: string) {
    for (const c of FILM_CLIPS) {
      fetch(`${apiBase}/territory/intro-media/${c.file}`)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((ab) => {
          if (!ab) return;
          this.raw.set(c.file, ab);
          this.decode(c.file);
        })
        .catch(() => {});
    }
  }

  private decode(file: string) {
    const ab = this.raw.get(file);
    if (!this.ctx || !ab || this.buffers.has(file)) return;
    this.ctx
      .decodeAudioData(ab.slice(0))
      .then((buf) => this.buffers.set(file, buf))
      .catch(() => {});
  }

  ensure() {
    if (!this.ctx) {
      const AC =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.voiceGain = ctx.createGain();
      this.voiceGain.connect(this.analyser);
      this.analyser.connect(ctx.destination);
      this.fxGain = ctx.createGain();
      this.fxGain.gain.value = 0.9;
      this.fxGain.connect(ctx.destination);
      const len = Math.floor(ctx.sampleRate * 0.6);
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i += 1) d[i] = Math.random() * 2 - 1;
      for (const c of FILM_CLIPS) this.decode(c.file);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  get ready() {
    return this.buffers.size >= FILM_CLIPS.length;
  }

  hasClip(file: string) {
    return this.buffers.has(file);
  }

  setMuted(m: boolean) {
    if (this.voiceGain) this.voiceGain.gain.value = m ? 0 : 1;
    if (this.fxGain) this.fxGain.gain.value = m ? 0 : 0.9;
  }

  sync(t: number) {
    const ctx = this.ctx;
    if (!ctx || !this.voiceGain) return;
    FILM_CLIPS.forEach((c, i) => {
      if (this.started.has(i)) return;
      if (t < c.start || t >= c.start + c.dur - 0.08) return;
      const buf = this.buffers.get(c.file);
      if (!buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.voiceGain!);
      src.start(0, Math.max(0, t - c.start));
      src.onended = () => {
        if (this.sources.get(i) === src) this.sources.delete(i);
      };
      this.started.add(i);
      this.sources.set(i, src);
    });
  }

  stopAll() {
    for (const s of this.sources.values()) {
      try {
        s.stop();
      } catch {
        // ignore
      }
    }
    this.sources.clear();
    this.started.clear();
  }

  resetBeat(t: number) {
    this.lastBeat = Math.floor(t / 0.45);
  }

  level(): number {
    if (!this.analyser || this.sources.size === 0) return 0;
    this.analyser.getByteTimeDomainData(this.timeBuf);
    let sum = 0;
    for (let i = 0; i < this.timeBuf.length; i += 1) {
      const v = (this.timeBuf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / this.timeBuf.length);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, delay = 0, slideTo?: number) {
    const ctx = this.ctx;
    if (!ctx || !this.fxGain) return;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.fxGain);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  private whoosh(delay = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.fxGain) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(400, t0);
    f.frequency.exponentialRampToValueAtTime(2200, t0 + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
    src.connect(f);
    f.connect(g);
    g.connect(this.fxGain);
    src.start(t0);
    src.stop(t0 + 0.6);
  }

  sfx(kind: SfxKind) {
    switch (kind) {
      case "pop":
        this.tone(620, 0.09, "triangle", 0.16, 0, 980);
        break;
      case "plant":
        this.tone(240, 0.07, "triangle", 0.2);
        this.tone(880 + Math.random() * 200, 0.16, "sine", 0.14, 0.02);
        break;
      case "boing":
        this.tone(280, 0.22, "sine", 0.12, 0, 620);
        break;
      case "dice":
        [0, 0.08, 0.17, 0.28, 0.4, 0.55, 0.72].forEach((d, i) => this.tone(560 + (i % 3) * 120, 0.04, "triangle", 0.13, d));
        break;
      case "sparkle":
        [1318, 1568, 1760, 2093, 2637].forEach((f, i) => this.tone(f, 0.22, "sine", 0.06, i * 0.06));
        break;
      case "thud":
        this.tone(140, 0.25, "sine", 0.25, 0, 70);
        break;
      case "whoosh":
        this.whoosh();
        break;
      case "hoot":
        this.tone(392, 0.28, "sine", 0.14, 0, 350);
        this.tone(392, 0.4, "sine", 0.14, 0.36, 330);
        break;
      case "fanfare":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, i === 3 ? 0.5 : 0.16, "triangle", 0.18, i * 0.11));
        break;
    }
  }

  /** 轻快八音盒旋律（有人说话时自动压低） */
  bgm(t: number, voiceActive: boolean) {
    const beat = Math.floor(t / 0.45);
    if (beat === this.lastBeat) return;
    this.lastBeat = beat;
    const mel = [659, 784, 880, 784, 659, 587, 523, 587, 659, 659, 784, 880, 1047, 880, 784, 0];
    const bass = [262, 196, 220, 175];
    const f = mel[beat % mel.length];
    const v = voiceActive ? 0.018 : 0.045;
    if (f) this.tone(f, 0.5, "sine", v);
    if (beat % 4 === 0) this.tone(bass[Math.floor(beat / 4) % bass.length], 0.9, "triangle", v * 0.8);
  }

  dispose() {
    this.stopAll();
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null;
  }
}

type Status = "idle" | "loading" | "playing" | "paused" | "ended";

export interface IntroStageProps {
  pegsPerSide?: number;
  onNextToDemo: () => void;
  readOnly?: boolean;
}

interface TapBurst {
  id: number;
  x: number;
  y: number;
}

const TAP_COLORS = ["#fde047", "#fb923c", "#f472b6", "#86efac", "#ffffff", "#60a5fa"];

/**
 * 环节 ①：3D 卡通开场动画《森林果园占地盘》
 * 派派、麦麦、猫头鹰都是实时骨骼动画：走路、跳跃、挥手、指东西、眨眼、跟着配音张嘴说话，
 * 镜头像动画片一样推拉摇移；全屏无边框、零文字框。
 */
export function IntroStage({ onNextToDemo, readOnly = false }: IntroStageProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [progress, setProgress] = useState(0);
  const [sceneIdx, setSceneIdx] = useState(0);
  const [taps, setTaps] = useState<TapBurst[]>([]);

  const statusRef = useRef<Status>("idle");
  const tRef = useRef(0);
  const lastTRef = useRef(0);
  const audioRef = useRef<FilmAudio>(new FilmAudio());
  const tapIdRef = useRef(0);
  const loadTimerRef = useRef<number | null>(null);

  function setStatusBoth(s: Status) {
    statusRef.current = s;
    setStatus(s);
  }

  useEffect(() => {
    teacherSound.stopVoice();
    const host = hostRef.current;
    if (!host) return;
    const audio = audioRef.current;
    audio.preload(getApiBase());

    let film: IntroFilm;
    try {
      film = new IntroFilm();
    } catch {
      return;
    }
    host.appendChild(film.renderer.domElement);
    const resize = () => film.resize(host.clientWidth, host.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    let mPai = 0;
    let mMai = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = statusRef.current;
      audio.setMuted(teacherSound.isMuted());

      if (st === "playing") {
        const t = Math.min(FILM_TOTAL, tRef.current + dt);
        tRef.current = t;
        audio.sync(t);
        for (const ev of FILM_EVENTS) {
          if (ev.t > lastTRef.current && ev.t <= t) audio.sfx(ev.kind);
        }
        audio.bgm(t, Boolean(speakerAt(t)));
        lastTRef.current = t;
        if (t >= FILM_TOTAL) {
          audio.stopAll();
          statusRef.current = "ended";
          setStatus("ended");
        }
      }

      // 口型同步：说话角色的嘴巴跟随配音音量开合
      const clip = st === "playing" ? speakerAt(tRef.current) : null;
      let target = 0;
      if (clip && clip.speaker !== "narr") {
        const lv = audio.level();
        target = lv > 0 ? Math.min(1, Math.max(0, (lv - 0.012) * 7)) : !audio.hasClip(clip.file) ? 0.5 + 0.5 * Math.sin(now * 0.02) : 0;
      }
      mPai += ((clip?.speaker === "pai" ? target : 0) - mPai) * 0.5;
      mMai += ((clip?.speaker === "mai" ? target : 0) - mMai) * 0.5;

      film.render({
        t: tRef.current,
        rt: now / 1000,
        idle: st === "idle" || st === "loading",
        mouthPai: mPai,
        mouthMai: mMai
      });

      if (now - lastUi > 250) {
        lastUi = now;
        setProgress(tRef.current / FILM_TOTAL);
        setSceneIdx(sceneIndexAt(tRef.current));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      if (loadTimerRef.current != null) {
        window.clearInterval(loadTimerRef.current);
        loadTimerRef.current = null;
      }
      cancelAnimationFrame(raf);
      ro.disconnect();
      audio.dispose();
      film.dispose();
      if (film.renderer.domElement.parentElement === host) host.removeChild(film.renderer.domElement);
    };
  }, []);

  function seek(t: number) {
    const a = audioRef.current;
    a.stopAll();
    a.resetBeat(t);
    tRef.current = t;
    lastTRef.current = t;
    setProgress(t / FILM_TOTAL);
    setSceneIdx(sceneIndexAt(t));
  }

  function playFrom(t: number) {
    teacherSound.unlock();
    teacherSound.stopVoice();
    if (loadTimerRef.current != null) {
      window.clearInterval(loadTimerRef.current);
      loadTimerRef.current = null;
    }
    const a = audioRef.current;
    a.ensure();
    seek(t);
    if (a.ready) {
      setStatusBoth("playing");
      return;
    }
    setStatusBoth("loading");
    const startedAt = performance.now();
    loadTimerRef.current = window.setInterval(() => {
      if (statusRef.current !== "loading") {
        if (loadTimerRef.current != null) {
          window.clearInterval(loadTimerRef.current);
          loadTimerRef.current = null;
        }
        return;
      }
      if (a.ready || performance.now() - startedAt > 6000) {
        if (loadTimerRef.current != null) {
          window.clearInterval(loadTimerRef.current);
          loadTimerRef.current = null;
        }
        seek(t);
        setStatusBoth("playing");
      }
    }, 120);
  }

  function togglePause() {
    const st = statusRef.current;
    const a = audioRef.current;
    if (st === "playing") {
      a.stopAll();
      setStatusBoth("paused");
    } else if (st === "paused") {
      a.ensure();
      a.resetBeat(tRef.current);
      setStatusBoth("playing");
    } else if (st === "idle" || st === "ended") {
      playFrom(0);
    }
  }

  function spawnTap(clientX: number, clientY: number) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const id = ++tapIdRef.current;
    setTaps((prev) => [...prev.slice(-5), { id, x: clientX - rect.left, y: clientY - rect.top }]);
    window.setTimeout(() => setTaps((prev) => prev.filter((p) => p.id !== id)), 900);
  }

  function goDemo() {
    audioRef.current.stopAll();
    statusRef.current = "paused";
    teacherSound.sfxFanfare();
    onNextToDemo();
  }

  return (
    <div
      ref={stageRef}
      className="th-motion-stage"
      onPointerDown={(e) => spawnTap(e.clientX, e.clientY)}
      onClick={() => {
        if (readOnly) return;
        if (status === "playing" || status === "paused" || status === "idle") togglePause();
      }}
    >
      <div ref={hostRef} className="th-film-host" />

      {taps.map((tp) => (
        <span key={tp.id} className="th-tap-burst" style={{ left: tp.x, top: tp.y }}>
          {Array.from({ length: 10 }, (_, i) => (
            <i
              key={i}
              style={{ ["--a" as string]: `${i * 36}deg`, ["--c" as string]: TAP_COLORS[i % TAP_COLORS.length] }}
            />
          ))}
        </span>
      ))}

      {status !== "idle" && (
        <div className="th-motion-progress-track">
          <div className="th-motion-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}

      {(status === "idle" || status === "loading") && !readOnly && (
        <button
          type="button"
          className={`th-motion-play-orb ${status === "loading" ? "loading" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            if (status === "idle") playFrom(0);
          }}
        >
          <span className="orb-icon">{status === "loading" ? "✦" : "▶"}</span>
          <span className="orb-label">{status === "loading" ? "动画准备中…" : "播放故事导入"}</span>
        </button>
      )}

      {status === "paused" && !readOnly && (
        <button
          type="button"
          className="th-motion-play-orb paused"
          onClick={(e) => {
            e.stopPropagation();
            togglePause();
          }}
        >
          <span className="orb-icon">▶</span>
          <span className="orb-label">继续播放</span>
        </button>
      )}

      {status === "ended" && !readOnly && (
        <div className="th-motion-end-cta" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="th-motion-pill-btn secondary" onClick={() => playFrom(0)}>
            🔄 再看一遍
          </button>
          <button type="button" className="th-motion-pill-btn primary" onClick={goDemo}>
            📖 揭秘游戏规则 →
          </button>
        </div>
      )}

      {!readOnly && (
        <div
          className={`th-motion-dock ${status === "playing" ? "dimmed" : ""}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="th-motion-dots" title="跳到第几幕">
            {FILM_SCENES.map((s, idx) => (
              <button
                key={s}
                type="button"
                className={`m-dot ${status !== "idle" && sceneIdx === idx ? "active" : ""}`}
                onClick={() => playFrom(s)}
              >
                {idx + 1}
              </button>
            ))}
          </div>
          <button type="button" className="m-ctrl" onClick={togglePause} title={status === "playing" ? "暂停" : "播放"}>
            {status === "playing" ? "⏸" : "▶"}
          </button>
          <button type="button" className="m-ctrl" onClick={() => playFrom(0)} title="从头重播">
            🔄
          </button>
          <button type="button" className="m-ctrl go" onClick={goDemo}>
            揭秘规则 →
          </button>
        </div>
      )}
    </div>
  );
}
