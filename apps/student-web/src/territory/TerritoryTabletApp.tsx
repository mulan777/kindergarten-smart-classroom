import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  findKid,
  tabletVoiceKey,
  type KidAction,
  type TabletLockInfo,
  type TabletView
} from "@smart-classroom/territory-core";
import { HedgehogSvg } from "./HedgehogSvg";
import { TerritoryBoard } from "./TerritoryBoard";
import { sound } from "./sound";
import "./territory.css";

const STORAGE_TABLET_KEY = "territory:tablet-no";
const STORAGE_DEVICE_KEY = "territory:device-id";

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_DEVICE_KEY);
    if (existing && existing.length >= 8) return existing;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(STORAGE_DEVICE_KEY, id);
    return id;
  } catch {
    return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function getApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (window.location.port === "5174" || window.location.port === "5173") {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return window.location.origin;
}

function readInitialTablet(): number | null {
  const q = new URLSearchParams(window.location.search).get("tablet");
  if (q) {
    const n = Number(q);
    if (Number.isInteger(n) && n >= 1 && n <= 12) {
      try {
        localStorage.setItem(STORAGE_TABLET_KEY, String(n));
      } catch {
        // ignore
      }
      return n;
    }
  }
  try {
    const saved = Number(localStorage.getItem(STORAGE_TABLET_KEY));
    return Number.isInteger(saved) && saved >= 1 && saved <= 12 ? saved : null;
  } catch {
    return null;
  }
}

export default function TerritoryTabletApp() {
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [tablet, setTablet] = useState<number | null>(() => readInitialTablet());
  const [pickingTablet, setPickingTablet] = useState<boolean>(() => readInitialTablet() == null);
  const [tabletLocks, setTabletLocks] = useState<Record<number, TabletLockInfo>>({});
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [view, setView] = useState<TabletView | null>(null);
  const [connected, setConnected] = useState(false);
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const [muted, setMuted] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const tabletRef = useRef<number | null>(tablet);
  tabletRef.current = tablet;
  const lastStage = useRef<string>("");
  const lastLotteryAnnounced = useRef<string>("");
  const forceHoldTimer = useRef<number | null>(null);

  // 常亮唤醒锁
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    const requestWake = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<typeof lock> } }).wakeLock;
        if (wl) lock = await wl.request("screen");
      } catch {
        // ignore
      }
    };
    void requestWake();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void requestWake();
        if (tabletRef.current && socketRef.current?.connected) {
          socketRef.current.emit("tablet:sync", { tablet: tabletRef.current });
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release?.();
    };
  }, []);

  // 常驻单连接 Socket（选号页即可实时看到哪些平板已被别的设备占用！）
  useEffect(() => {
    const socket = io(`${getApiBase()}/territory`, {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionDelayMax: 3500
    });
    socketRef.current = socket;

    const tryAutoRejoin = () => {
      socket.emit("tablet:watch_locks", {}, (res: { tabletLocks?: Record<number, TabletLockInfo> }) => {
        if (res?.tabletLocks) setTabletLocks(res.tabletLocks);
      });
      const cur = tabletRef.current;
      if (cur != null) {
        socket.emit(
          "tablet:join",
          { tablet: cur, deviceId },
          (res: {
            ok?: boolean;
            code?: string;
            error?: string;
            view?: TabletView;
            tabletLocks?: Record<number, TabletLockInfo>;
          }) => {
            if (res?.tabletLocks) setTabletLocks(res.tabletLocks);
            if (res?.ok && res.view) {
              setView(res.view);
              setLockNotice(null);
            } else if (res?.code === "TABLET_OCCUPIED") {
              // 该编号已被其他在线设备占用，自动退回选号页避免撞号！
              setPickingTablet(true);
              setTablet(null);
              try {
                localStorage.removeItem(STORAGE_TABLET_KEY);
              } catch {
                // ignore
              }
              setLockNotice(res.error ?? `${cur}号平板已被其他设备使用，请选空闲编号`);
            }
          }
        );
      }
    };

    socket.on("connect", () => {
      setConnected(true);
      tryAutoRejoin();
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("server:tablet_locks", (locks: Record<number, TabletLockInfo>) => {
      setTabletLocks(locks);
    });
    socket.on("server:tablet_view", (next: TabletView) => {
      setView(next);
    });
    socket.on("server:tablet_kicked", (payload: { tablet: number; reason?: string }) => {
      setTablet(null);
      setView(null);
      setPickingTablet(true);
      try {
        localStorage.removeItem(STORAGE_TABLET_KEY);
      } catch {
        // ignore
      }
      setLockNotice(payload?.reason ?? `${payload?.tablet ?? ""}号平板已被接管，请重新选择编号`);
    });

    if (socket.connected) tryAutoRejoin();
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [deviceId]);

  // 环节与抽签语音播报
  useEffect(() => {
    if (!view) return;
    if (view.stage !== lastStage.current) {
      lastStage.current = view.stage;
      if (view.stage === "demo") sound.speakKeys(["wait_teacher"]);
      else if (view.stage === "review") sound.speakKeys(["review_start"]);
    }
    if (view.stage === "lottery" && view.lotteryPair) {
      const sig = `${view.lessonId}:${view.lotteryPair.kidIds.join("-")}`;
      if (sig !== lastLotteryAnnounced.current) {
        lastLotteryAnnounced.current = sig;
        const k0 = findKid(view, view.lotteryPair.kidIds[0]);
        const k1 = findKid(view, view.lotteryPair.kidIds[1]);
        const tk = tabletVoiceKey(view.tablet);
        sound.sfxFanfare();
        sound.speakMixed([
          { text: `请${k0?.name ?? "小朋友"}和${k1?.name ?? "小朋友"}来到` },
          ...(tk ? [{ key: tk }] : [])
        ]);
      }
    }
  }, [view]);

  function claimTablet(n: number, force = false) {
    sound.unlock();
    setSoundUnlocked(true);
    const sock = socketRef.current;
    if (!sock || !sock.connected) {
      try {
        localStorage.setItem(STORAGE_TABLET_KEY, String(n));
      } catch {
        // ignore
      }
      setTablet(n);
      setPickingTablet(false);
      return;
    }

    sock.emit(
      "tablet:join",
      { tablet: n, deviceId, force },
      (res: {
        ok?: boolean;
        code?: string;
        error?: string;
        view?: TabletView;
        tabletLocks?: Record<number, TabletLockInfo>;
      }) => {
        if (res?.tabletLocks) setTabletLocks(res.tabletLocks);
        if (res?.ok) {
          try {
            localStorage.setItem(STORAGE_TABLET_KEY, String(n));
          } catch {
            // ignore
          }
          setTablet(n);
          setPickingTablet(false);
          setLockNotice(null);
          if (res.view) setView(res.view);
          sound.sfxPop(2);
        } else {
          sound.sfxGentleOops();
          const msg = res?.error ?? `${n}号平板正在使用中，请选其他编号`;
          setLockNotice(msg);
          sound.speakText(`${n}号平板已经有小朋友在用啦，请选别的平板号吧`);
        }
      }
    );
  }

  function openTabletPicker() {
    setLockNotice(null);
    setPickingTablet(true);
    socketRef.current?.emit("tablet:watch_locks");
  }

  function releaseAndSwitch() {
    socketRef.current?.emit("tablet:leave");
    try {
      localStorage.removeItem(STORAGE_TABLET_KEY);
    } catch {
      // ignore
    }
    setTablet(null);
    setView(null);
    setPickingTablet(true);
  }

  function sendAction(action: KidAction, onRejected?: (err: string) => void) {
    if (tablet == null || !socketRef.current) return;
    setSoundUnlocked(true);
    socketRef.current.emit(
      "tablet:action",
      { tablet, action },
      (res: { ok?: boolean; view?: TabletView; error?: string }) => {
        if (res?.view) setView(res.view);
        if (res && !res.ok && res.error) {
          sound.sfxGentleOops();
          onRejected?.(res.error);
        }
      }
    );
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
  }

  // === 平板编号选择页（带实时设备占用防撞锁！） ===
  if (pickingTablet || tablet == null) {
    return (
      <div className="t-splash-root" onPointerDown={() => sound.unlock()}>
        <div className="t-splash-card">
          <div className="t-splash-heroes">
            <HedgehogSvg role="paipai" size={70} />
            <div>
              <h1>第16课《占地盘》</h1>
              <p>请选择本台平板的编号（已被其他平板选中的编号会自动锁定防撞）</p>
            </div>
            <HedgehogSvg role="maimai" size={70} />
          </div>

          {lockNotice && <div className="t-lock-alert">⚠️ {lockNotice}</div>}

          <div className="t-tablet-grid">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
              const lock = tabletLocks[n];
              const isMine = Boolean(lock?.online && lock.holderDeviceId === deviceId);
              const occupiedByOther = Boolean(lock?.online && lock.holderDeviceId && lock.holderDeviceId !== deviceId);
              const names = lock?.kidNames?.filter(Boolean).join(" & ");

              return (
                <button
                  key={n}
                  type="button"
                  className={`t-tablet-choice ${tablet === n || isMine ? "current" : ""} ${occupiedByOther ? "occupied" : ""}`}
                  onPointerDown={() => {
                    if (!occupiedByOther) return;
                    forceHoldTimer.current = window.setTimeout(() => {
                      if (window.confirm(`【老师操作】确定强制由本台设备接管 ${n} 号平板吗？原平板将自动退回选号页。`)) {
                        claimTablet(n, true);
                      }
                    }, 1600);
                  }}
                  onPointerUp={() => {
                    if (forceHoldTimer.current != null) {
                      window.clearTimeout(forceHoldTimer.current);
                      forceHoldTimer.current = null;
                    }
                  }}
                  onPointerLeave={() => {
                    if (forceHoldTimer.current != null) {
                      window.clearTimeout(forceHoldTimer.current);
                      forceHoldTimer.current = null;
                    }
                  }}
                  onClick={() => {
                    if (occupiedByOther) {
                      sound.sfxGentleOops();
                      setLockNotice(`${n}号平板正在使用中（老师如需更换备用机，可长按该按钮 2 秒接管）`);
                      return;
                    }
                    claimTablet(n, false);
                  }}
                >
                  <span className="num">
                    {occupiedByOther ? `🔒 ${n}` : n}
                  </span>
                  <span className="lbl">
                    {occupiedByOther ? "使用中(已锁)" : isMine ? "本机当前编号" : "号平板 · 可选"}
                  </span>
                  {names && <span className="sub-names">{names}</span>}
                </button>
              );
            })}
          </div>

          <div className="t-splash-foot">
            {tablet != null && (
              <>
                <button type="button" className="t-mini-btn" onClick={() => setPickingTablet(false)}>
                  返回 {tablet} 号平板
                </button>
                <button type="button" className="t-mini-btn warn" onClick={releaseAndSwitch}>
                  解绑本机编号
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // === 第一局 / 第二局：左右并坐 3D 真实教具桌面 ===
  if (view && (view.stage === "game1" || view.stage === "game2") && view.match) {
    return (
      <TerritoryBoard
        match={view.match}
        kids={view.kids}
        seatBindings={view.seatBindings}
        connected={connected}
        muted={muted}
        onToggleMute={toggleMute}
        onAction={sendAction}
        onSwitchTablet={openTabletPicker}
      />
    );
  }

  // === 抽签揭晓页：左右并排正向展示本平板两位新搭档（无 180° 倒置！） ===
  if (view?.stage === "lottery" && view.lotteryPair) {
    const k0 = findKid(view, view.lotteryPair.kidIds[0]);
    const k1 = findKid(view, view.lotteryPair.kidIds[1]);
    return (
      <div className="t-sidebyside-lottery" onPointerDown={() => sound.unlock()}>
        <div className="t-top-bar">
          <button type="button" className="t-tablet-pill" onClick={openTabletPicker}>
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            🎡 {tablet}号平板 · 第二局新搭档（1–7 数字转盘）
          </button>
          <button type="button" className="t-tablet-pill" onClick={toggleMute}>
            {muted ? "🔇 已静音" : "🔊 语音已开"}
          </button>
        </div>

        <div className="t-lottery-columns">
          <div className="t-lottery-seat-card left-red">
            <div className="seat-tag red">👈 左边座位 · 红钉派派</div>
            <span className="t-preassign-emoji" style={{ background: k0?.color ?? "#ffe4e6" }}>
              {k0?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k0?.name ?? "小朋友"}</div>
            <div className="t-lottery-sub">请坐到 {tablet} 号平板左边！</div>
          </div>

          <div className="t-lottery-vs">🤝</div>

          <div className="t-lottery-seat-card right-yellow">
            <div className="seat-tag yellow">右边座位 · 黄钉麦麦 👉</div>
            <span className="t-preassign-emoji" style={{ background: k1?.color ?? "#fef3c7" }}>
              {k1?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k1?.name ?? "小朋友"}</div>
            <div className="t-lottery-sub">请坐到 {tablet} 号平板右边！</div>
          </div>
        </div>
      </div>
    );
  }

  // === 等待 / 集体演示 / 交流评价页 ===
  const stageText =
    !view || view.stage === "lobby"
      ? "准备上课啦！两个好朋友一左一右坐好，看大屏幕 👀"
      : view.stage === "demo"
        ? "请看大屏幕，老师和小朋友正在演示《占地盘》哦 🦔"
        : view.stage === "lottery"
          ? "大屏幕正在 3D 抽签，马上揭晓新搭档 🎡"
          : view.stage === "review"
            ? "请放下平板，一起看大屏幕回放和交流吧 🏆"
            : "今天合作得真棒，下课啦 🌟";

  return (
    <div
      className="t-splash-root"
      onPointerDown={() => {
        sound.unlock();
        setSoundUnlocked(true);
      }}
    >
      <div className="t-top-bar">
        <button type="button" className="t-tablet-pill" onClick={openTabletPicker}>
          <span className={`t-dot ${connected ? "on" : "off"}`} />
          {tablet}号平板 {connected ? "已连上" : "连接中…"}（点此换号）
        </button>
        <button type="button" className="t-tablet-pill" onClick={toggleMute}>
          {muted ? "🔇 已静音" : "🔊 语音已开"}
        </button>
      </div>

      <div className="t-wait-card">
        <div className="t-wait-heroes">
          <HedgehogSvg role="paipai" size={102} />
          <div className="t-wait-badge">{tablet}号平板</div>
          <HedgehogSvg role="maimai" size={102} />
        </div>
        <h2>{stageText}</h2>
        {!soundUnlocked && (
          <button
            type="button"
            className="t-big-btn primary"
            onClick={() => {
              sound.unlock();
              setSoundUnlocked(true);
              sound.sfxPop(2);
              sound.speakKeys(["welcome"]);
            }}
          >
            🔊 点一下开启声音
          </button>
        )}
      </div>
    </div>
  );
}
