import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  findKid,
  tabletVoiceKey,
  type KidAction,
  type TabletView
} from "@smart-classroom/territory-core";
import { HedgehogSvg } from "./HedgehogSvg";
import { TerritoryBoard } from "./TerritoryBoard";
import { sound } from "./sound";
import "./territory.css";

const STORAGE_KEY = "territory:tablet-no";

function getApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  // Same-origin when served behind nginx/Caddy; fallback to :4000 during Vite dev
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
      localStorage.setItem(STORAGE_KEY, String(n));
      return n;
    }
  }
  const saved = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isInteger(saved) && saved >= 1 && saved <= 12 ? saved : null;
}

export default function TerritoryTabletApp() {
  const [tablet, setTablet] = useState<number | null>(() => readInitialTablet());
  const [pickingTablet, setPickingTablet] = useState<boolean>(() => readInitialTablet() == null);
  const [view, setView] = useState<TabletView | null>(null);
  const [connected, setConnected] = useState(false);
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const [muted, setMuted] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const lastStage = useRef<string>("");
  const lastLotteryAnnounced = useRef<string>("");

  // Keep screen awake if supported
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
        if (tablet && socketRef.current?.connected) {
          socketRef.current.emit("tablet:sync", { tablet });
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release?.();
    };
  }, [tablet]);

  // Connect Socket.IO /territory
  useEffect(() => {
    if (tablet == null) return;
    const base = getApiBase();
    const socket = io(`${base}/territory`, {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 4000
    });
    socketRef.current = socket;

    const join = () => {
      socket.emit("tablet:join", { tablet }, (res: { ok?: boolean; view?: TabletView }) => {
        if (res?.ok && res.view) setView(res.view);
      });
    };

    socket.on("connect", () => {
      setConnected(true);
      join();
    });
    socket.on("disconnect", () => {
      setConnected(false);
    });
    socket.on("server:tablet_view", (next: TabletView) => {
      setView(next);
    });

    if (socket.connected) join();

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [tablet]);

  // Announce stage changes & lottery assignment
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

  function selectTablet(n: number) {
    sound.unlock();
    setSoundUnlocked(true);
    localStorage.setItem(STORAGE_KEY, String(n));
    setTablet(n);
    setPickingTablet(false);
  }

  function sendAction(action: KidAction) {
    if (tablet == null || !socketRef.current) return;
    setSoundUnlocked(true);
    socketRef.current.emit("tablet:action", { tablet, action }, (res: { ok?: boolean; view?: TabletView; error?: string }) => {
      if (res?.view) setView(res.view);
      if (res && !res.ok && res.error) {
        sound.sfxGentleOops();
        if (res.error.includes("已经选")) sound.speakKeys(["conflict"]);
      }
    });
  }

  function unlockSound() {
    sound.unlock();
    setSoundUnlocked(true);
    sound.sfxPop(2);
    sound.speakKeys(["welcome"]);
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
  }

  // Tablet number setup screen
  if (pickingTablet || tablet == null) {
    return (
      <div className="t-splash-root">
        <div className="t-splash-card">
          <div className="t-splash-heroes">
            <HedgehogSvg role="paipai" size={76} />
            <div>
              <h1>第16课《占地盘》</h1>
              <p>请老师为这台平板设置编号（只需设置一次）</p>
            </div>
            <HedgehogSvg role="maimai" size={76} />
          </div>
          <div className="t-tablet-grid">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <button
                key={n}
                type="button"
                className={`t-tablet-choice ${tablet === n ? "current" : ""}`}
                onClick={() => selectTablet(n)}
              >
                <span className="num">{n}</span>
                <span className="lbl">号平板</span>
              </button>
            ))}
          </div>
          {tablet != null && (
            <button type="button" className="t-mini-btn" onClick={() => setPickingTablet(false)}>
              取消返回 {tablet} 号平板
            </button>
          )}
        </div>
      </div>
    );
  }

  // Active Game 1 or Game 2
  if (view && (view.stage === "game1" || view.stage === "game2") && view.match) {
    return (
      <TerritoryBoard
        match={view.match}
        kids={view.kids}
        takenKidIds={view.takenKidIds}
        connected={connected}
        onAction={sendAction}
        onSwitchTablet={() => setPickingTablet(true)}
      />
    );
  }

  // Lottery result screen: show the two kids assigned to THIS tablet (top rotated 180°, bottom upright!)
  if (view?.stage === "lottery" && view.lotteryPair) {
    const k0 = findKid(view, view.lotteryPair.kidIds[0]);
    const k1 = findKid(view, view.lotteryPair.kidIds[1]);
    return (
      <div className="t-setup-root t-lottery-tablet">
        <div className="t-setup-half t-rotated">
          <div className="t-lottery-seat">
            <span className="t-preassign-emoji" style={{ background: k1?.color ?? "#eee" }}>
              {k1?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k1?.name ?? "小朋友"}</div>
            <div className="t-lottery-sub">请坐到 {tablet} 号平板这里！</div>
          </div>
        </div>
        <div className="t-setup-divider">
          <span className="t-tablet-pill">
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            🎡 {tablet}号平板 · 第二局新搭档（数字转盘 1–7）
          </span>
        </div>
        <div className="t-setup-half">
          <div className="t-lottery-seat">
            <span className="t-preassign-emoji" style={{ background: k0?.color ?? "#eee" }}>
              {k0?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{k0?.name ?? "小朋友"}</div>
            <div className="t-lottery-sub">请坐到 {tablet} 号平板这里！</div>
          </div>
        </div>
      </div>
    );
  }

  // Waiting / Demo / Review / Ended screen
  const stageText =
    !view || view.stage === "lobby"
      ? "准备上课啦！请看大屏幕"
      : view.stage === "demo"
        ? "看大屏幕，派派和麦麦正在演示《占地盘》哦 👀"
        : view.stage === "lottery"
          ? "大屏幕正在抽签，马上揭晓新搭档 🎡"
          : view.stage === "review"
            ? "放下平板，看大屏幕一起交流吧 🏆"
            : "今天合作得真棒，下课啦 🌟";

  return (
    <div className="t-splash-root" onPointerDown={() => { sound.unlock(); setSoundUnlocked(true); }}>
      <div className="t-top-bar">
        <button type="button" className="t-tablet-pill" onClick={() => setPickingTablet(true)}>
          <span className={`t-dot ${connected ? "on" : "off"}`} />
          {tablet}号平板 {connected ? "已连上" : "连接中..."}
        </button>
        <button type="button" className="t-tablet-pill" onClick={toggleMute}>
          {muted ? "🔇 已静音" : "🔊 语音已开"}
        </button>
      </div>

      <div className="t-wait-card">
        <div className="t-wait-heroes">
          <HedgehogSvg role="paipai" size={108} />
          <div className="t-wait-badge">{tablet}号平板</div>
          <HedgehogSvg role="maimai" size={108} />
        </div>
        <h2>{stageText}</h2>
        {!soundUnlocked && (
          <button type="button" className="t-big-btn primary t-pulse" onClick={unlockSound}>
            🔊 点一下开启语音
          </button>
        )}
      </div>
    </div>
  );
}
