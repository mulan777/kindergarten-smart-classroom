import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  findKid,
  tabletVoiceKey,
  type KidAction,
  type SideIndex,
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
  if (
    window.location.protocol === "file:" ||
    window.location.protocol === "capacitor:" ||
    window.location.protocol === "app:"
  ) {
    return "https://huaban.huluidc.com";
  }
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
  const [serverTimeOffset, setServerTimeOffset] = useState<number>(0);
  const [localCheckIn, setLocalCheckIn] = useState<[boolean, boolean]>([false, false]);
  const [connected, setConnected] = useState(false);
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const [muted, setMuted] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const tabletRef = useRef<number | null>(tablet);
  tabletRef.current = tablet;
  const lastStage = useRef<string>("");
  const lastLotterySig = useRef<string>("");
  const forceHoldTimer = useRef<number | null>(null);
  const switchHoldTimer = useRef<number | null>(null);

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

  const applyServerView = (next: TabletView) => {
    setView(next);
    if (typeof next.serverTime === "number") {
      setServerTimeOffset(next.serverTime - Date.now());
    }
    if (next.lotteryPair) {
      setLocalCheckIn([Boolean(next.lotteryPair.checkedIn?.[0]), Boolean(next.lotteryPair.checkedIn?.[1])]);
    } else {
      setLocalCheckIn([false, false]);
    }
  };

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
              applyServerView(res.view);
              setLockNotice(null);
            } else if (res?.code === "TABLET_OCCUPIED") {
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
      applyServerView(next);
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

  useEffect(() => {
    if (!view) return;
    if (view.stage !== lastStage.current) {
      lastStage.current = view.stage;
      if (view.stage === "demo") sound.speakKeys(["wait_teacher"]);
      else if (view.stage === "review1" || view.stage === "review2" || view.stage === "review") {
        sound.speakKeys(["review_start"]);
      }
    }
    if (view.stage === "lottery" && view.lotteryPair) {
      const sig = `${view.lessonId}:${view.lotteryPair.kidIds.join("-")}`;
      if (sig !== lastLotterySig.current) {
        lastLotterySig.current = sig;
        setLocalCheckIn(view.lotteryPair.checkedIn ?? [false, false]);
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
          if (res.view) applyServerView(res.view);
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

  // 老师长按左上角 1.5 秒（或点击“退出/换号”确认）打开 1–8 号平板设置与缓存刷新页
  function startHoldOpenPicker() {
    cancelHoldOpenPicker();
    switchHoldTimer.current = window.setTimeout(() => {
      setLockNotice(null);
      setPickingTablet(true);
      socketRef.current?.emit("tablet:watch_locks");
    }, 1500);
  }
  function cancelHoldOpenPicker() {
    if (switchHoldTimer.current != null) {
      window.clearTimeout(switchHoldTimer.current);
      switchHoldTimer.current = null;
    }
  }

  function openTeacherMenuFromBoard() {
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

  function forceReloadLatest() {
    const bridge = (window as unknown as { HuabanNative?: { reloadFresh?: () => void } }).HuabanNative;
    if (bridge?.reloadFresh) {
      bridge.reloadFresh();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("_t", String(Date.now()));
    window.location.replace(url.toString());
  }

  function sendAction(action: KidAction, onDone?: (ok: boolean, err?: string, latestView?: TabletView) => void) {
    if (tablet == null || !socketRef.current) {
      onDone?.(false, "未连接服务器");
      return;
    }
    setSoundUnlocked(true);
    socketRef.current.emit(
      "tablet:action",
      { tablet, action },
      (res: { ok?: boolean; view?: TabletView; error?: string }) => {
        if (res?.view) applyServerView(res.view);
        if (res && !res.ok) {
          onDone?.(false, res.error, res.view);
        } else {
          onDone?.(true, undefined, res?.view);
        }
      }
    );
  }

  function sendLotteryCheckIn(side: SideIndex) {
    sound.unlock();
    setSoundUnlocked(true);
    sound.sfxFanfare();
    setLocalCheckIn((prev) => (side === 0 ? [true, prev[1]] : [prev[0], true]));
    if (tablet != null && socketRef.current) {
      socketRef.current.emit("tablet:lottery_checkin", { tablet, side, checked: true });
    }
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
  }

  // === 1–8 号平板设置页（仅供老师课前设定一次，带实时占用锁） ===
  if (pickingTablet || tablet == null) {
    return (
      <div className="t-splash-root" onPointerDown={() => sound.unlock()}>
        <div className="t-splash-card">
          <div className="t-splash-heroes">
            <HedgehogSvg role="paipai" size={70} />
            <div>
              <h1>第16课《占地盘》平板编号设置</h1>
              <p>课前依次为 8 台平板选定 1–8 号（设定后自动锁定，课中需长按左上角 3 秒才能修改）</p>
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
                      if (window.confirm(`【老师操作】确定由本机接管 ${n} 号平板吗？原平板将自动退回选号页。`)) {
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
                      setLockNotice(`${n}号平板已被占用（如需替换备用机，长按此按钮 2 秒接管）`);
                      return;
                    }
                    claimTablet(n, false);
                  }}
                >
                  <span className="num">{occupiedByOther ? `🔒 ${n}` : n}</span>
                  <span className="lbl">
                    {occupiedByOther ? "已占用" : isMine ? "本机当前编号" : "号平板 · 可选"}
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
                  解除本机编号绑定
                </button>
              </>
            )}
            <button
              type="button"
              className="t-mini-btn"
              onClick={() => {
                sound.unlockWithChime();
                sound.speakKeys(["welcome"]);
              }}
            >
              🔊 测试平板声音
            </button>
            <button type="button" className="t-mini-btn" onClick={forceReloadLatest}>
              🔄 刷新到最新版本
            </button>
          </div>
        </div>
      </div>
    );
  }

  // === 第一局 / 第二局对局桌面 ===
  if (view && (view.stage === "game1" || view.stage === "game2") && view.match) {
    return (
      <TerritoryBoard
        match={view.match}
        kids={view.kids}
        seatBindings={view.seatBindings}
        timer={view.timer}
        serverTimeOffset={serverTimeOffset}
        connected={connected}
        muted={muted}
        onToggleMute={toggleMute}
        onAction={sendAction}
        onHoldSwitchStart={startHoldOpenPicker}
        onHoldSwitchCancel={cancelHoldOpenPicker}
        onOpenTeacherSettings={openTeacherMenuFromBoard}
        onReloadLatest={forceReloadLatest}
      />
    );
  }

  // === 环节 ⑤：3D 抽签揭晓 + 左右双人现场签到页（签到后老师一点开始直接进 3D 转盘棋盘！） ===
  if (view?.stage === "lottery" && view.lotteryPair) {
    const k0 = findKid(view, view.lotteryPair.kidIds[0]);
    const k1 = findKid(view, view.lotteryPair.kidIds[1]);
    const c0 = localCheckIn[0];
    const c1 = localCheckIn[1];

    return (
      <div className="t-sidebyside-lottery" onPointerDown={() => sound.unlock()}>
        <div className="t-top-bar">
          <button
            type="button"
            className="t-tablet-pill"
            onPointerDown={startHoldOpenPicker}
            onPointerUp={cancelHoldOpenPicker}
            onPointerLeave={cancelHoldOpenPicker}
            onPointerCancel={cancelHoldOpenPicker}
            title="老师长按 1.5 秒可切换平板编号"
          >
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            🎡 {tablet}号平板 · 挑战 7 以内大转盘
          </button>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button type="button" className="t-tablet-pill" onClick={toggleMute}>
              {muted ? "🔇 已静音" : "🔊 语音已开"}
            </button>
            <button
              type="button"
              className="t-tablet-pill"
              onClick={() => forceReloadLatest()}
              title="清理旧缓存并刷新到最新版本"
            >
              🔄 刷新缓存
            </button>
            <button
              type="button"
              className="t-tablet-pill"
              onClick={() => {
                if (window.confirm(`【老师操作】确定退出 ${tablet} 号平板、返回选号与设置页吗？`)) {
                  openTeacherMenuFromBoard();
                }
              }}
            >
              🚪 退出/换号
            </button>
          </div>
        </div>

        <div className="t-lottery-columns">
          <div className={`t-lottery-seat-card left-red ${c0 ? "checked" : ""}`}>
            <div className="seat-tag red">👈 左边座位 · 红钉派派</div>
            <span className="t-preassign-emoji" style={{ background: k0?.color ?? "#ffe4e6" }}>
              {k0?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k0?.name ?? "小朋友"}</div>
            {c0 ? (
              <div className="t-checkin-ok">✅ 已签到就位！等好朋友和老师开始</div>
            ) : (
              <button type="button" className="t-big-btn primary t-checkin-btn" onClick={() => sendLotteryCheckIn(0)}>
                👋 我到啦！点我签到
              </button>
            )}
          </div>

          <div className="t-lottery-vs">🤝</div>

          <div className={`t-lottery-seat-card right-yellow ${c1 ? "checked" : ""}`}>
            <div className="seat-tag yellow">右边座位 · 黄钉麦麦 👉</div>
            <span className="t-preassign-emoji" style={{ background: k1?.color ?? "#fef3c7" }}>
              {k1?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k1?.name ?? "小朋友"}</div>
            {c1 ? (
              <div className="t-checkin-ok">✅ 已签到就位！等好朋友和老师开始</div>
            ) : (
              <button type="button" className="t-big-btn primary t-checkin-btn" onClick={() => sendLotteryCheckIn(1)}>
                👋 我到啦！点我签到
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // === 开场 / 示范 / 一局回放 / 二局回放 / 总结升华 等待大屏页 ===
  const stageText =
    !view || view.stage === "lobby" || view.stage === "intro"
      ? "森林果园故事开始啦！请看大屏幕，听派派和麦麦的故事 🌟"
      : view.stage === "demo"
        ? "请看大屏幕，老师和小嘉宾正在示范《占地盘》怎么玩 🦔"
        : view.stage === "lottery"
          ? "大屏幕正在 3D 随机抽签，看看你的新搭档是谁 🎡"
          : view.stage === "review1" || view.stage === "review2" || view.stage === "review"
            ? "请回到座位坐好，一起看大屏幕回放我们的棋盘吧 🏆"
            : "太棒啦！请看大屏幕，一起领取森林合作勋章 🌈";

  return (
    <div
      className="t-splash-root"
      onPointerDown={() => {
        sound.unlock();
        setSoundUnlocked(true);
      }}
    >
      <div className="t-top-bar">
        <button
          type="button"
          className="t-tablet-pill"
          onPointerDown={startHoldOpenPicker}
          onPointerUp={cancelHoldOpenPicker}
          onPointerLeave={cancelHoldOpenPicker}
          onPointerCancel={cancelHoldOpenPicker}
          title="老师长按 1.5 秒可切换平板编号"
        >
          <span className={`t-dot ${connected ? "on" : "off"}`} />
          {tablet}号平板 {connected ? "已就绪" : "连接中…"}
        </button>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" className="t-tablet-pill" onClick={toggleMute}>
            {muted ? "🔇 已静音" : "🔊 语音已开"}
          </button>
          <button
            type="button"
            className="t-tablet-pill"
            onClick={(e) => {
              e.stopPropagation();
              forceReloadLatest();
            }}
            title="清理旧缓存并刷新到最新版本"
          >
            🔄 刷新缓存
          </button>
          <button
            type="button"
            className="t-tablet-pill"
            onClick={(e) => {
              e.stopPropagation();
              openTeacherMenuFromBoard();
            }}
          >
            🚪 退出/换号
          </button>
        </div>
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
