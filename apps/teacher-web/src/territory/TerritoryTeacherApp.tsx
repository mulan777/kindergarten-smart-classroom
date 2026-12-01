import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  createLesson,
  startGame as localStartGame,
  type GameNo,
  type Kid,
  type LessonStage,
  type LessonState,
  type TabletLockInfo,
  type TeacherMatchAction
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
  { id: "demo", label: "① 3D师生示范", icon: "🎬" },
  { id: "game1", label: "② 第一局(骰子1-6)", icon: "🎲" },
  { id: "lottery", label: "③ 3D抽签", icon: "🎡" },
  { id: "game2", label: "④ 第二局(转盘1-7)", icon: "🌀" },
  { id: "review", label: "⑤ 交流与3D回放", icon: "🏆" }
];

export default function TerritoryTeacherApp() {
  // 首屏立即用本地默认 20 颗状态秒开界面，不等远程连接建立！
  const [lesson, setLesson] = useState<LessonState>(() => createLesson(Date.now()));
  /** 0ms 乐观切页：点顶部标签立即切换本地视图，彻底根除“点一个页面卡顿很久” */
  const [uiStage, setUiStage] = useState<LessonStage>("demo");
  const [onlineTablets, setOnlineTablets] = useState<Record<number, boolean>>({});
  const [tabletLocks, setTabletLocks] = useState<Record<number, TabletLockInfo>>({});
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [demoExternal, setDemoExternal] = useState<DemoSyncPayload | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const pendingStageUntilRef = useRef<number>(0);

  useEffect(() => {
    const socket = io(`${getApiBase()}/territory`, {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 600
    });
    socketRef.current = socket;

    const applyServerLesson = (srvLesson: LessonState) => {
      setLesson(srvLesson);
      const srvStage: LessonStage = srvLesson.stage === "lobby" ? "demo" : srvLesson.stage;
      if (isScreenMode || Date.now() > pendingStageUntilRef.current) {
        setUiStage(srvStage);
      }
    };

    const join = () => {
      socket.emit(
        isScreenMode ? "screen:join" : "teacher:join",
        {},
        (res: {
          ok?: boolean;
          lesson?: LessonState;
          onlineTablets?: Record<number, boolean>;
          tabletLocks?: Record<number, TabletLockInfo>;
          demoState?: DemoSyncPayload;
        }) => {
          if (res?.ok && res.lesson) {
            applyServerLesson(res.lesson);
            if (res.onlineTablets) setOnlineTablets(res.onlineTablets);
            if (res.tabletLocks) setTabletLocks(res.tabletLocks);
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
    socket.on(
      "server:lesson_state",
      (p: { lesson: LessonState; onlineTablets: Record<number, boolean>; tabletLocks?: Record<number, TabletLockInfo> }) => {
        applyServerLesson(p.lesson);
        setOnlineTablets(p.onlineTablets);
        if (p.tabletLocks) setTabletLocks(p.tabletLocks);
      }
    );
    socket.on("server:tablet_locks", (locks: Record<number, TabletLockInfo>) => {
      setTabletLocks(locks);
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
    // 0ms 本地乐观切页！
    pendingStageUntilRef.current = Date.now() + 2500;

    if (target === "game1") {
      setUiStage("game1");
      if (lesson.currentGame !== 1 || Object.keys(lesson.matches).length === 0) {
        setLesson((prev) => localStartGame(prev, 1, Date.now()));
        emit("teacher:start_game", { gameNo: 1 });
        return;
      }
      emit("teacher:set_stage", { stage: "game1" });
      return;
    }

    if (target === "game2") {
      if (lesson.currentGame !== 2 || Object.keys(lesson.matches).length === 0) {
        if (!lesson.lottery) {
          setUiStage("lottery");
          emit("teacher:set_stage", { stage: "lottery" });
          return;
        }
        setUiStage("game2");
        setLesson((prev) => localStartGame(prev, 2, Date.now()));
        emit("teacher:start_game", { gameNo: 2 });
        return;
      }
      setUiStage("game2");
      emit("teacher:set_stage", { stage: "game2" });
      return;
    }

    setUiStage(target);
    emit("teacher:set_stage", { stage: target });
  }

  function startGame(gameNo: GameNo) {
    teacherSound.unlock();
    pendingStageUntilRef.current = Date.now() + 2500;
    setUiStage(gameNo === 1 ? "game1" : "game2");
    setLesson((prev) => localStartGame(prev, gameNo, Date.now()));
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

  const activeStage: LessonStage = uiStage === "lobby" ? "demo" : uiStage;
  const onlineCount = Object.values(onlineTablets).filter(Boolean).length;

  return (
    <div className="th-app-root">
      {!isScreenMode && (
        <header className="th-topbar">
          <div className="th-brand">
            <span className="logo">🦔</span>
            <div>
              <div className="title">第16课《占地盘》</div>
              <div className="sub">
                <span className={`th-dot ${connected ? "on" : "off"}`} />
                {connected ? `已连接 · ${onlineCount}/${lesson.tabletCount} 台平板在线 · 每方${lesson.pegsPerSide}钉` : "本地就绪 · 连接服务器中…"}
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
            tabletLocks={tabletLocks}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onReleaseTablet={(tablet) => emit("teacher:release_tablet", { tablet })}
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
            tabletLocks={tabletLocks}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onReleaseTablet={(tablet) => emit("teacher:release_tablet", { tablet })}
            onEndAll={() => emit("teacher:end_all")}
            onNextStage={() => goStage("review")}
            nextStageLabel="进入交流与 3D 回放 →"
          />
        )}

        {(activeStage === "review" || activeStage === "ended") && (
          <ReviewAndReport
            lesson={lesson}
            onSetFocus={(focus) => {
              setLesson((prev) => ({ ...prev, reviewFocus: focus }));
              emit("teacher:set_review_focus", { focus });
            }}
            readOnly={isScreenMode}
          />
        )}
      </main>

      {showSettings && (
        <SettingsDrawer
          lesson={lesson}
          onSave={(patch: { kids?: Kid[]; pegsPerSide?: number }) => {
            setLesson((prev) => ({
              ...prev,
              kids: patch.kids ?? prev.kids,
              pegsPerSide: patch.pegsPerSide ?? prev.pegsPerSide
            }));
            emit("teacher:update_settings", patch);
          }}
          onReset={(keepKids) => emit("teacher:reset_lesson", { keepKids })}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
