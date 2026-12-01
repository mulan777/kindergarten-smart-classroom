import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  GameNo,
  Kid,
  LessonStage,
  LessonState,
  TeacherMatchAction
} from "@smart-classroom/territory-core";
import { DemoStage, type DemoSyncPayload } from "./DemoStage";
import { LotteryStage } from "./LotteryStage";
import { MonitorGrid } from "./MonitorGrid";
import { ReviewAndReport } from "./ReviewAndReport";
import { SettingsDrawer } from "./SettingsDrawer";
import { teacherSound } from "./sound";
import "./territory-teacher.css";

function getApiBase(): string {
  const env = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (env) return env.replace(/\/$/, "");
  if (window.location.port === "5173" || window.location.port === "5174") {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return window.location.origin;
}

const isScreenMode = new URLSearchParams(window.location.search).get("screen") === "1";

const STAGE_TABS: Array<{ id: LessonStage; label: string; icon: string }> = [
  { id: "demo", label: "① 3D演示", icon: "🎬" },
  { id: "game1", label: "② 第一局(骰子1-6)", icon: "🎲" },
  { id: "lottery", label: "③ 3D抽签", icon: "🎡" },
  { id: "game2", label: "④ 第二局(转盘1-7)", icon: "🌀" },
  { id: "review", label: "⑤ 交流评价", icon: "🏆" }
];

export default function TerritoryTeacherApp() {
  const [lesson, setLesson] = useState<LessonState | null>(null);
  const [onlineTablets, setOnlineTablets] = useState<Record<number, boolean>>({});
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [demoExternal, setDemoExternal] = useState<DemoSyncPayload | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket = io(`${getApiBase()}/territory`, {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 800
    });
    socketRef.current = socket;

    const join = () => {
      socket.emit(
        isScreenMode ? "screen:join" : "teacher:join",
        {},
        (res: { ok?: boolean; lesson?: LessonState; onlineTablets?: Record<number, boolean>; demoState?: DemoSyncPayload }) => {
          if (res?.ok && res.lesson) {
            setLesson(res.lesson);
            if (res.onlineTablets) setOnlineTablets(res.onlineTablets);
            if (res.demoState) setDemoExternal(res.demoState);
          }
        }
      );
    };

    socket.on("connect", () => {
      setConnected(true);
      join();
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("server:lesson_state", (p: { lesson: LessonState; onlineTablets: Record<number, boolean> }) => {
      setLesson(p.lesson);
      setOnlineTablets(p.onlineTablets);
    });
    socket.on("server:demo_state", (payload: DemoSyncPayload) => {
      setDemoExternal(payload);
    });

    if (socket.connected) join();
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => {
    socketRef.current?.emit(event, payload, (res: { ok?: boolean; lesson?: LessonState }) => {
      if (res?.ok && res.lesson) setLesson(res.lesson);
    });
  }, []);

  const syncDemo = useCallback((payload: DemoSyncPayload) => {
    socketRef.current?.emit("teacher:demo_state", payload);
  }, []);

  function goStage(target: LessonStage) {
    teacherSound.unlock();
    if (!lesson) return;
    if (target === "game1") {
      if (lesson.currentGame !== 1 || Object.keys(lesson.matches).length === 0) {
        emit("teacher:start_game", { gameNo: 1 });
        return;
      }
    }
    if (target === "game2") {
      if (lesson.currentGame !== 2 || Object.keys(lesson.matches).length === 0) {
        if (!lesson.lottery) {
          emit("teacher:set_stage", { stage: "lottery" });
          return;
        }
        emit("teacher:start_game", { gameNo: 2 });
        return;
      }
    }
    emit("teacher:set_stage", { stage: target });
  }

  function startGame(gameNo: GameNo) {
    teacherSound.unlock();
    emit("teacher:start_game", { gameNo });
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    teacherSound.setMuted(next);
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  }

  if (!lesson) {
    return (
      <div className="th-loading">
        <div className="th-loading-card">
          <h1>🦔 第16课《占地盘》互动课堂</h1>
          <p>正在连接课堂服务器…</p>
        </div>
      </div>
    );
  }

  const activeStage: LessonStage = lesson.stage === "lobby" ? "demo" : lesson.stage;
  const onlineCount = Object.values(onlineTablets).filter(Boolean).length;

  return (
    <div className="th-app-root">
      {/* Top classroom bar (hidden in pure /?screen=1 mode) */}
      {!isScreenMode && (
        <header className="th-topbar">
          <div className="th-brand">
            <span className="logo">🦔</span>
            <div>
              <div className="title">第16课《占地盘》</div>
              <div className="sub">
                <span className={`th-dot ${connected ? "on" : "off"}`} />
                {connected ? `已连接 · ${onlineCount}/${lesson.tabletCount} 台平板在线` : "重连中…"}
              </div>
            </div>
          </div>

          <nav className="th-stage-nav">
            {STAGE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`th-stage-tab ${activeStage === t.id ? "active" : ""}`}
                onClick={() => goStage(t.id)}
              >
                <span>{t.icon}</span>
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          <div className="th-top-tools">
            <button type="button" className="th-icon-btn" onClick={toggleMute} title="开关语音">
              {muted ? "🔇" : "🔊"}
            </button>
            <button type="button" className="th-icon-btn" onClick={toggleFullscreen} title="全屏">
              ⛶
            </button>
            <button type="button" className="th-chip light" onClick={() => setShowSettings(true)}>
              👩‍🏫 名单与设置
            </button>
          </div>
        </header>
      )}

      {/* Main content area */}
      <main className="th-main">
        {activeStage === "demo" && (
          <DemoStage
            pegsPerSide={lesson.pegsPerSide}
            onSync={syncDemo}
            onStartGame1={() => startGame(1)}
            onStartGame2={() => goStage("lottery")}
            readOnly={isScreenMode}
            externalState={demoExternal}
          />
        )}

        {activeStage === "game1" && (
          <MonitorGrid
            lesson={lesson}
            onlineTablets={onlineTablets}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onEndAll={() => emit("teacher:end_all")}
            onNextStage={() => goStage("lottery")}
            nextStageLabel="去 3D 抽签（换对手）→"
          />
        )}

        {activeStage === "lottery" && (
          <LotteryStage
            lesson={lesson}
            onDraw={() => emit("teacher:draw_lottery")}
            onSwap={(kidA, kidB) => emit("teacher:swap_lottery", { kidA, kidB })}
            onStartGame2={() => startGame(2)}
            readOnly={isScreenMode}
          />
        )}

        {activeStage === "game2" && (
          <MonitorGrid
            lesson={lesson}
            onlineTablets={onlineTablets}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onEndAll={() => emit("teacher:end_all")}
            onNextStage={() => goStage("review")}
            nextStageLabel="进入 3D 交流评价 →"
          />
        )}

        {(activeStage === "review" || activeStage === "ended") && (
          <ReviewAndReport
            lesson={lesson}
            onSetFocus={(focus) => emit("teacher:set_review_focus", { focus })}
            readOnly={isScreenMode}
          />
        )}
      </main>

      {showSettings && (
        <SettingsDrawer
          lesson={lesson}
          onSave={(patch: { kids?: Kid[]; pegsPerSide?: number }) => emit("teacher:update_settings", patch)}
          onReset={(keepKids) => emit("teacher:reset_lesson", { keepKids })}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
