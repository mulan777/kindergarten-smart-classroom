import { useEffect, useRef, useState } from "react";
import { teacherSound } from "./sound";

function getApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (window.location.port === "5173" || window.location.port === "5174") {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return window.location.origin;
}

interface SceneSpec {
  id: number;
  image: string;
  clips: Array<{ file: string; pauseAfterMs: number }>;
  /** 镜头起始与结束变换：[startScale, endScale, startX%, endX%, startY%, endY%] */
  cam: [number, number, number, number, number, number];
}

const SCENES: SceneSpec[] = [
  {
    id: 0,
    image: "scene1.webp",
    clips: [
      { file: "s1_a.mp3", pauseAfterMs: 260 },
      { file: "s1_b.mp3", pauseAfterMs: 240 },
      { file: "s1_c.mp3", pauseAfterMs: 420 }
    ],
    cam: [1.07, 1.15, -1.8, 1.8, -0.6, 0.8]
  },
  {
    id: 1,
    image: "scene2.webp",
    clips: [{ file: "s2_a.mp3", pauseAfterMs: 460 }],
    cam: [1.14, 1.07, 0.8, -0.8, -2.2, 1.2]
  },
  {
    id: 2,
    image: "scene3.webp",
    clips: [
      { file: "s3_a.mp3", pauseAfterMs: 280 },
      { file: "s3_b.mp3", pauseAfterMs: 450 }
    ],
    cam: [1.06, 1.16, -1.0, 1.0, 1.2, -1.0]
  },
  {
    id: 3,
    image: "scene4.webp",
    clips: [{ file: "s4_a.mp3", pauseAfterMs: 500 }],
    cam: [1.14, 1.07, 0, 0, 1.0, -0.5]
  }
];

interface Firefly {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
  hue: number;
}

interface Petal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vrot: number;
  tint: string;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface IntroStageProps {
  pegsPerSide?: number;
  onNextToDemo: () => void;
  readOnly?: boolean;
}

/**
 * 环节 ①：网页原生无边框全屏开场动效《森林果园占地盘》
 * - 100% 铺满画布无黑边、无视频边框、零顶部文字框赘述
 * - 一进入页面即刻拥有呼吸镜头、阳光光束、飘落花瓣与萤火虫粒子动效；触控屏幕还会绽放星光
 * - 点击开启后联动 4 幕皮克斯绘本分镜推拉摇移 + 多角色童声配音 + 轻柔八音盒旋律
 */
export function IntroStage({ onNextToDemo, readOnly = false }: IntroStageProps) {
  const apiBase = getApiBase();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRefs = useRef<Array<HTMLImageElement | null>>([]);

  const [status, setStatus] = useState<"idle" | "playing" | "paused" | "ended">("idle");
  const [sceneIdx, setSceneIdx] = useState<number>(0);
  const [overallProgress, setOverallProgress] = useState<number>(0);

  const statusRef = useRef(status);
  statusRef.current = status;
  const sceneIdxRef = useRef(sceneIdx);
  sceneIdxRef.current = sceneIdx;

  // 角色语音与资源缓存
  const blobUrlsRef = useRef<Map<string, string>>(new Map());
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const pauseGateRef = useRef<{ paused: boolean; resume?: () => void }>({ paused: false });
  const runIdRef = useRef<number>(0);
  const sceneElapsedRef = useRef<number>(0);
  const sceneStartPerfRef = useRef<number>(performance.now());
  const sparksRef = useRef<Spark[]>([]);

  // 轻柔八音盒背景音合成器
  const bgmCtxRef = useRef<AudioContext | null>(null);

  // 预加载全部 4 张高清插画与 7 段角色配音，确保跨网秒播零卡顿
  useEffect(() => {
    teacherSound.stopVoice();
    let cancelled = false;
    const createdBlobs: string[] = [];

    for (const sc of SCENES) {
      const img = new Image();
      img.src = `${apiBase}/territory/intro-media/${sc.image}`;
      for (const clip of sc.clips) {
        const url = `${apiBase}/territory/intro-media/${clip.file}`;
        fetch(url)
          .then((r) => (r.ok ? r.blob() : null))
          .then((b) => {
            if (!b || b.size < 100) return;
            const objUrl = URL.createObjectURL(b);
            if (cancelled) {
              URL.revokeObjectURL(objUrl);
              return;
            }
            createdBlobs.push(objUrl);
            blobUrlsRef.current.set(clip.file, objUrl);
          })
          .catch(() => {});
      }
    }

    return () => {
      cancelled = true;
      runIdRef.current += 1;
      if (activeAudioRef.current) {
        try {
          activeAudioRef.current.pause();
        } catch {
          // ignore
        }
        activeAudioRef.current = null;
      }
      for (const u of createdBlobs) URL.revokeObjectURL(u);
      if (bgmCtxRef.current) {
        void bgmCtxRef.current.close().catch(() => {});
        bgmCtxRef.current = null;
      }
    };
  }, [apiBase]);

  // 轻柔五声音阶八音盒背景乐（仅在播放中且未静音时轻声伴奏，绝不盖过人声）
  useEffect(() => {
    if (status !== "playing") return;
    const notes = [523.25, 659.25, 783.99, 880.0, 1046.5, 880.0, 783.99, 587.33];
    let step = 0;
    const timer = window.setInterval(() => {
      if (statusRef.current !== "playing" || teacherSound.isMuted()) return;
      try {
        const AC =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!bgmCtxRef.current && AC) bgmCtxRef.current = new AC();
        const ctx = bgmCtxRef.current;
        if (!ctx) return;
        if (ctx.state === "suspended") void ctx.resume();
        const t0 = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(notes[step % notes.length], t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.024, t0 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.62);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.65);
        step += 1;
      } catch {
        // ignore
      }
    }, 680);
    return () => window.clearInterval(timer);
  }, [status]);

  // 60fps 镜头平滑运镜 + 全屏阳光/花瓣/萤火虫/触控星光 Canvas 动效（进入页面第一秒就开始动！）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = (canvas.width = canvas.clientWidth || window.innerWidth);
    let h = (canvas.height = canvas.clientHeight || window.innerHeight);

    const onResize = () => {
      if (!canvas) return;
      w = canvas.width = canvas.clientWidth || window.innerWidth;
      h = canvas.height = canvas.clientHeight || window.innerHeight;
    };
    window.addEventListener("resize", onResize);

    const fireflies: Firefly[] = Array.from({ length: 34 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.45,
      vy: -0.18 - Math.random() * 0.38,
      r: 2.2 + Math.random() * 3.8,
      phase: Math.random() * Math.PI * 2,
      hue: 38 + Math.random() * 24
    }));

    const petals: Petal[] = Array.from({ length: 20 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: 0.35 + Math.random() * 0.65,
      vy: 0.42 + Math.random() * 0.68,
      w: 7 + Math.random() * 6,
      h: 4.5 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.035,
      tint: Math.random() > 0.4 ? "rgba(255, 214, 224, 0.82)" : "rgba(255, 243, 196, 0.82)"
    }));

    let raf = 0;
    let lastNow = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(50, now - lastNow);
      lastNow = now;
      const tSec = now * 0.001;

      // 1) 更新四幕高清图层的无边框推拉摇移镜头（始终带超采样 scale >= 1.06 绝不露边）
      const activeIdx = sceneIdxRef.current;
      const st = statusRef.current;
      if (st === "playing") {
        sceneElapsedRef.current += dt;
      }
      const durEst = activeIdx === 0 ? 14200 : activeIdx === 1 ? 8200 : activeIdx === 2 ? 15000 : 5800;

      for (let i = 0; i < SCENES.length; i += 1) {
        const el = layerRefs.current[i];
        if (!el) continue;
        const [s0, s1, x0, x1, y0, y1] = SCENES[i].cam;
        if (st === "idle" && i === 0) {
          // 未点击播放时，首页就已经在轻柔呼吸漂浮！
          const breatheS = 1.095 + Math.sin(tSec * 0.55) * 0.025;
          const driftX = Math.sin(tSec * 0.38) * 1.5;
          const driftY = Math.cos(tSec * 0.44) * 0.8;
          el.style.transform = `translate3d(${driftX.toFixed(3)}%, ${driftY.toFixed(3)}%, 0) scale(${breatheS.toFixed(4)})`;
        } else if (i === activeIdx) {
          const rawP = Math.min(1, sceneElapsedRef.current / durEst);
          // Smoothstep 缓动 + 播完后继续柔和呼吸
          const ease = rawP * rawP * (3 - 2 * rawP);
          const extraBreath = st === "ended" ? Math.sin(tSec * 0.8) * 0.015 : 0;
          const curS = s0 + (s1 - s0) * ease + extraBreath;
          const curX = x0 + (x1 - x0) * ease + (st === "ended" ? Math.cos(tSec * 0.5) * 0.7 : 0);
          const curY = y0 + (y1 - y0) * ease;
          el.style.transform = `translate3d(${curX.toFixed(3)}%, ${curY.toFixed(3)}%, 0) scale(${curS.toFixed(4)})`;
        }
      }

      // 2) 绘制全屏晨光光束 + 萤火虫 + 花瓣 + 触屏星光
      ctx.clearRect(0, 0, w, h);

      // 森林暖阳斜射光束
      ctx.save();
      for (let b = 0; b < 3; b += 1) {
        const sway = Math.sin(tSec * 0.45 + b * 1.4) * 0.04;
        const alpha = 0.075 + Math.sin(tSec * 0.7 + b) * 0.025;
        ctx.save();
        ctx.translate(w * (0.12 + b * 0.22), -h * 0.1);
        ctx.rotate(0.42 + sway);
        const grad = ctx.createLinearGradient(0, 0, 0, h * 1.25);
        grad.addColorStop(0, `rgba(255, 244, 185, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.65, `rgba(255, 235, 150, ${(alpha * 0.45).toFixed(3)})`);
        grad.addColorStop(1, "rgba(255, 235, 150, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(-w * 0.07, 0, w * 0.14, h * 1.3);
        ctx.restore();
      }
      ctx.restore();

      // 飘落果园花瓣
      for (const p of petals) {
        p.x += p.vx + Math.sin(tSec * 1.1 + p.rot) * 0.28;
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.y > h + 20) {
          p.y = -16;
          p.x = Math.random() * w;
        }
        if (p.x > w + 20) p.x = -16;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.tint;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.w, p.h, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 金色萤火虫与魔法微粒
      for (const f of fireflies) {
        f.x += f.vx + Math.sin(tSec * 0.9 + f.phase) * 0.25;
        f.y += f.vy;
        if (f.y < -15) {
          f.y = h + 12;
          f.x = Math.random() * w;
        }
        if (f.x < -15) f.x = w + 12;
        if (f.x > w + 15) f.x = -12;

        const glowAlpha = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(tSec * 2.4 + f.phase));
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 3.2);
        g.addColorStop(0, `hsla(${f.hue}, 100%, 88%, ${glowAlpha.toFixed(3)})`);
        g.addColorStop(0.45, `hsla(${f.hue}, 96%, 68%, ${(glowAlpha * 0.5).toFixed(3)})`);
        g.addColorStop(1, `hsla(${f.hue}, 96%, 68%, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // 触屏与转场星光爆发粒子
      const sparks = sparksRef.current;
      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const sp = sparks[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.045;
        sp.life += 1;
        if (sp.life >= sp.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        const a = 1 - sp.life / sp.maxLife;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = sp.color;
        ctx.translate(sp.x, sp.y);
        ctx.rotate(sp.life * 0.12);
        // 四角小星芒
        const r = sp.size * (0.6 + 0.4 * a);
        ctx.beginPath();
        for (let k = 0; k < 4; k += 1) {
          const ang = (k * Math.PI) / 2;
          ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
          ctx.lineTo(Math.cos(ang + Math.PI / 4) * r * 0.38, Math.sin(ang + Math.PI / 4) * r * 0.38);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      raf = window.requestAnimationFrame(frame);
    };

    raf = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  function spawnSparkBurst(clientX: number, clientY: number, count = 16) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const palette = ["#fde047", "#fb923c", "#f472b6", "#86efac", "#ffffff"];
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 1.6 + Math.random() * 4.2;
      sparksRef.current.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.8,
        life: 0,
        maxLife: 28 + Math.floor(Math.random() * 20),
        size: 5 + Math.random() * 6,
        color: palette[i % palette.length]
      });
    }
  }

  function waitIfPaused(myRun: number): Promise<boolean> {
    if (myRun !== runIdRef.current) return Promise.resolve(false);
    if (!pauseGateRef.current.paused) return Promise.resolve(true);
    return new Promise((resolve) => {
      pauseGateRef.current.resume = () => {
        resolve(myRun === runIdRef.current);
      };
    });
  }

  function sleepControllable(ms: number, myRun: number): Promise<boolean> {
    return new Promise((resolve) => {
      const start = performance.now();
      const tick = () => {
        if (myRun !== runIdRef.current) return resolve(false);
        if (pauseGateRef.current.paused) {
          void waitIfPaused(myRun).then((ok) => {
            if (!ok) return resolve(false);
            resolve(true);
          });
          return;
        }
        if (performance.now() - start >= ms) return resolve(true);
        window.setTimeout(tick, 60);
      };
      tick();
    });
  }

  function playSingleClip(file: string, myRun: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (myRun !== runIdRef.current) return resolve(false);
      const src = blobUrlsRef.current.get(file) ?? `${apiBase}/territory/intro-media/${file}`;
      const audio = new Audio(src);
      audio.volume = teacherSound.isMuted() ? 0 : 1;
      activeAudioRef.current = audio;

      let finished = false;
      const finish = (ok: boolean) => {
        if (finished) return;
        finished = true;
        if (activeAudioRef.current === audio) activeAudioRef.current = null;
        resolve(ok && myRun === runIdRef.current);
      };

      const guard = window.setTimeout(() => finish(true), 12_000);
      audio.onended = () => {
        window.clearTimeout(guard);
        finish(true);
      };
      audio.onerror = () => {
        window.clearTimeout(guard);
        // 即使网络偶发波动，也保持画面节奏优雅推进
        window.setTimeout(() => finish(true), 2500);
      };

      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          window.clearTimeout(guard);
          window.setTimeout(() => finish(true), 2500);
        });
      }
    });
  }

  async function runStoryFrom(startScene: number) {
    teacherSound.unlock();
    teacherSound.stopVoice();

    const myRun = ++runIdRef.current;
    pauseGateRef.current = { paused: false };

    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.pause();
      } catch {
        // ignore
      }
      activeAudioRef.current = null;
    }

    const totalClips = SCENES.reduce((acc, s) => acc + s.clips.length, 0);
    let doneClips = SCENES.slice(0, startScene).reduce((acc, s) => acc + s.clips.length, 0);

    setStatus("playing");

    for (let s = startScene; s < SCENES.length; s += 1) {
      if (myRun !== runIdRef.current) return;
      setSceneIdx(s);
      sceneIdxRef.current = s;
      sceneElapsedRef.current = 0;
      sceneStartPerfRef.current = performance.now();

      // 转场时在屏幕中央绽放一簇柔和魔法星尘
      const rect = canvasRef.current?.getBoundingClientRect();
      if (rect && s > startScene) {
        spawnSparkBurst(rect.left + rect.width * 0.5, rect.top + rect.height * 0.52, 20);
      }

      const scene = SCENES[s];
      for (const clip of scene.clips) {
        const okGate = await waitIfPaused(myRun);
        if (!okGate) return;
        setOverallProgress(doneClips / totalClips);
        const okPlay = await playSingleClip(clip.file, myRun);
        if (!okPlay) return;
        doneClips += 1;
        setOverallProgress(doneClips / totalClips);
        const okGap = await sleepControllable(clip.pauseAfterMs, myRun);
        if (!okGap) return;
      }
    }

    if (myRun === runIdRef.current) {
      setOverallProgress(1);
      setStatus("ended");
      const rect = canvasRef.current?.getBoundingClientRect();
      if (rect) {
        spawnSparkBurst(rect.left + rect.width * 0.35, rect.top + rect.height * 0.45, 22);
        spawnSparkBurst(rect.left + rect.width * 0.65, rect.top + rect.height * 0.45, 22);
      }
      teacherSound.sfxReveal();
    }
  }

  function handleStageClick(clientX: number, clientY: number) {
    spawnSparkBurst(clientX, clientY, 14);
    if (readOnly) return;

    if (status === "idle" || status === "ended") {
      void runStoryFrom(0);
      return;
    }

    if (status === "playing") {
      pauseGateRef.current.paused = true;
      activeAudioRef.current?.pause();
      setStatus("paused");
      return;
    }

    if (status === "paused") {
      pauseGateRef.current.paused = false;
      if (activeAudioRef.current) {
        activeAudioRef.current.volume = teacherSound.isMuted() ? 0 : 1;
        void activeAudioRef.current.play().catch(() => {});
      }
      pauseGateRef.current.resume?.();
      pauseGateRef.current.resume = undefined;
      setStatus("playing");
    }
  }

  return (
    <div
      ref={stageRef}
      className="th-motion-stage"
      onClick={(e) => handleStageClick(e.clientX, e.clientY)}
    >
      {/* 4 层无边框全画幅绘本图层：GPU 平滑推拉摇移 + 柔和叠化转场 */}
      {SCENES.map((sc, idx) => (
        <img
          key={sc.id}
          ref={(el) => {
            layerRefs.current[idx] = el;
          }}
          src={`${apiBase}/territory/intro-media/${sc.image}`}
          alt=""
          draggable={false}
          className={`th-motion-layer ${sceneIdx === idx ? "is-active" : ""}`}
        />
      ))}

      {/* 60fps 全屏晨光、花瓣、萤火虫与触控星光粒子层 */}
      <canvas ref={canvasRef} className="th-motion-fx-canvas" />

      {/* 底部极细流光进度线（无边框不挡画面） */}
      {status !== "idle" && (
        <div className="th-motion-progress-track">
          <div
            className="th-motion-progress-fill"
            style={{ width: `${Math.round(overallProgress * 100)}%` }}
          />
        </div>
      )}

      {/* 初始待播放时的中央晶莹悬浮徽章（点击即消融进入全屏动画，绝无文字框赘述） */}
      {status === "idle" && !readOnly && (
        <button
          type="button"
          className="th-motion-play-orb"
          onClick={(e) => {
            e.stopPropagation();
            spawnSparkBurst(e.clientX, e.clientY, 24);
            void runStoryFrom(0);
          }}
        >
          <span className="orb-icon">▶</span>
          <span className="orb-label">开启开场动画</span>
        </button>
      )}

      {/* 暂停时的轻巧继续按钮 */}
      {status === "paused" && !readOnly && (
        <button
          type="button"
          className="th-motion-play-orb paused"
          onClick={(e) => {
            e.stopPropagation();
            handleStageClick(e.clientX, e.clientY);
          }}
        >
          <span className="orb-icon">▶</span>
          <span className="orb-label">继续播放</span>
        </button>
      )}

      {/* 播放完成后的柔和底部按钮（零多余文字遮挡） */}
      {status === "ended" && !readOnly && (
        <div className="th-motion-end-cta" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="th-motion-pill-btn secondary"
            onClick={(e) => {
              spawnSparkBurst(e.clientX, e.clientY, 18);
              void runStoryFrom(0);
            }}
          >
            🔄 再看一遍
          </button>
          <button
            type="button"
            className="th-motion-pill-btn primary"
            onClick={() => {
              teacherSound.sfxFanfare();
              onNextToDemo();
            }}
          >
            🎬 进入游戏示范 →
          </button>
        </div>
      )}

      {/* 右下角半透明极简控场胶囊（播放中自动半隐，不抢幼儿视线） */}
      {!readOnly && (
        <div
          className={`th-motion-dock ${status === "playing" ? "dimmed" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="th-motion-dots" title="点击切换分幕">
            {SCENES.map((sc, idx) => (
              <button
                key={sc.id}
                type="button"
                className={`m-dot ${sceneIdx === idx ? "active" : ""}`}
                onClick={() => void runStoryFrom(idx)}
              >
                {idx + 1}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="m-ctrl"
            onClick={(e) => handleStageClick(e.clientX, e.clientY)}
            title={status === "playing" ? "暂停" : "播放"}
          >
            {status === "playing" ? "⏸" : "▶"}
          </button>
          <button
            type="button"
            className="m-ctrl"
            onClick={() => void runStoryFrom(0)}
            title="从头重播"
          >
            🔄
          </button>
          <button
            type="button"
            className="m-ctrl go"
            onClick={() => {
              runIdRef.current += 1;
              activeAudioRef.current?.pause();
              onNextToDemo();
            }}
          >
            进入示范 →
          </button>
        </div>
      )}
    </div>
  );
}
