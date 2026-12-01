import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  applyTimerAction,
  clearAllRecords as localClearAllRecords,
  createLesson,
  startGame as localStartGame,
  type GameNo,
  type Kid,
  type LessonStage,
  type LessonState,
  type TabletLockInfo,
  type TeacherMatchAction,
  type TeacherTimerAction
} from "@smart-classroom/territory-core";
import { DemoStage, type DemoSyncPayload } from "./DemoStage";
import { FinaleStage } from "./FinaleStage";
import { IntroStage } from "./IntroStage";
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
  { id: "intro", label: "① 开场", icon: "🌟" },
  { id: "demo", label: "② 示范", icon: "🎬" },
  { id: "game1", label: "③ 第一局(1-6)", icon: "🎲" },
  { id: "review1", label: "④ 一局回放", icon: "🔍" },
  { id: "lottery", label: "⑤ 抽签签到", icon: "🎡" },
  { id: "game2", label: "⑥ 第二局(1-7)", icon: "🌀" },
  { id: "review2", label: "⑦ 二局回放", icon: "🏆" },
  { id: "finale", label: "⑧ 总结升华", icon: "🌈" }
];

export default function TerritoryTeacherApp() {
  const [lesson, setLesson] = useState<LessonState>(() => createLesson(Date.now()));
  const [uiStage, setUiStage] = useState<LessonStage>("intro");
  const [serverTimeOffset, setServerTimeOffset] = useState<number>(0);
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

    const applyServerLesson = (srvLesson: LessonState, srvTime?: number) => {
      setLesson(srvLesson);
      if (typeof srvTime === "number") {
        setServerTimeOffset(srvTime - Date.now());
      }
      const normStage: LessonStage =
        srvLesson.stage === "lobby"
          ? "intro"
          : srvLesson.stage === "review"
            ? "review1"
            : srvLesson.stage === "ended"
              ? "finale"
              : srvLesson.stage;
      if (isScreenMode || Date.now() > pendingStageUntilRef.current) {
        setUiStage(normStage);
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
          serverTime?: number;
        }) => {
          if (res?.ok && res.lesson) {
            applyServerLesson(res.lesson, res.serverTime);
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
      (p: {
        lesson: LessonState;
        onlineTablets: Record<number, boolean>;
        tabletLocks?: Record<number, TabletLockInfo>;
        serverTime?: number;
      }) => {
        applyServerLesson(p.lesson, p.serverTime);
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
    socket.on("server:timer_timeup", () => {
      teacherSound.sfxFanfare();
      teacherSound.speakText("时间到啦！请小朋友们放下平板，回到小椅子上看大屏幕吧！");
    });

    if (socket.connected) join();
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => {
    socketRef.current?.emit(event, payload, (res: { ok?: boolean; lesson?: LessonState; serverTime?: number }) => {
      if (res?.ok && res.lesson) {
        setLesson(res.lesson);
        if (typeof res.serverTime === "number") setServerTimeOffset(res.serverTime - Date.now());
      }
    });
  }, []);

  const syncDemo = useCallback((payload: DemoSyncPayload) => {
    socketRef.current?.emit("teacher:demo_state", payload);
  }, []);

  function sendTimerAction(action: TeacherTimerAction) {
    setLesson((prev) => ({
      ...prev,
      timer: applyTimerAction(prev.timer, action, Date.now() + serverTimeOffset)
    }));
    emit("teacher:timer_action", { action });
  }

  function goStage(target: LessonStage) {
    teacherSound.unlock();
    pendingStageUntilRef.current = Date.now() + 2500;

    if (target === "game1") {
      setUiStage("game1");
      if (lesson.currentGame !== 1 || Object.keys(lesson.matches).length === 0) {
        setLesson((prev) => localStartGame(prev, 1, Date.now(), false));
        emit("teacher:start_game", { gameNo: 1, autoStartTimer: false });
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
        setLesson((prev) => localStartGame(prev, 2, Date.now(), true));
        emit("teacher:start_game", { gameNo: 2, autoStartTimer: true });
        return;
      }
      setUiStage("game2");
      emit("teacher:set_stage", { stage: "game2" });
      return;
    }

    setUiStage(target);
    emit("teacher:set_stage", { stage: target });
  }

  function startGame(gameNo: GameNo, autoStartTimer = false) {
    teacherSound.unlock();
    pendingStageUntilRef.current = Date.now() + 2500;
    setUiStage(gameNo === 1 ? "game1" : "game2");
    setLesson((prev) => localStartGame(prev, gameNo, Date.now(), autoStartTimer));
    emit("teacher:start_game", { gameNo, autoStartTimer });
  }

  function handleClearRecords() {
    teacherSound.unlock();
    pendingStageUntilRef.current = Date.now() + 2500;
    setLesson((prev) => {
      const next = localClearAllRecords(prev, Date.now());
      setUiStage(next.stage);
      return next;
    });
    emit("teacher:clear_records");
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

  const activeStage: LessonStage =
    uiStage === "lobby" ? "intro" : uiStage === "review" ? "review1" : uiStage === "ended" ? "finale" : uiStage;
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
                {connected ? `${onlineCount}/${lesson.tabletCount}平板在线 · ${lesson.pegsPerSide}钉` : "连接中…"}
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
              👩‍🏫 设置
            </button>
          </div>
        </header>
      )}

      <main className="th-main">
        {activeStage === "intro" && (
          <IntroStage
            pegsPerSide={lesson.pegsPerSide}
            onNextToDemo={() => goStage("demo")}
            readOnly={isScreenMode}
          />
        )}

        {activeStage === "demo" && (
          <DemoStage
            pegsPerSide={lesson.pegsPerSide}
            onSync={syncDemo}
            onStartGame1={() => startGame(1, false)}
            onStartGame2={() => goStage("lottery")}
            readOnly={isScreenMode}
            externalState={demoExternal}
          />
        )}

        {activeStage === "game1" && (
          <MonitorGrid
            lesson={lesson}
            serverTimeOffset={serverTimeOffset}
            onlineTablets={onlineTablets}
            tabletLocks={tabletLocks}
            onTimerAction={sendTimerAction}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onReleaseTablet={(tablet) => emit("teacher:release_tablet", { tablet })}
            onNextStage={() => goStage("review1")}
            nextStageLabel="去一局回放解析 🔍 →"
          />
        )}

        {activeStage === "review1" && (
          <ReviewAndReport
            lesson={lesson}
            defaultFilterGame={1}
            onSetFocus={(focus) => {
              setLesson((prev) => ({ ...prev, reviewFocus: focus }));
              emit("teacher:set_review_focus", { focus });
            }}
            onClearRecords={handleClearRecords}
            onNextStage={() => goStage("lottery")}
            nextStageLabel="去 3D 抽签挑战 7 以内 🎡 →"
            readOnly={isScreenMode}
          />
        )}

        {activeStage === "lottery" && (
          <LotteryStage
            lesson={lesson}
            onDraw={() => emit("teacher:draw_lottery")}
            onSwap={(kidA, kidB) => emit("teacher:swap_lottery", { kidA, kidB })}
            onStartGame2={(autoTimer) => startGame(2, autoTimer)}
            readOnly={isScreenMode}
          />
        )}

        {activeStage === "game2" && (
          <MonitorGrid
            lesson={lesson}
            serverTimeOffset={serverTimeOffset}
            onlineTablets={onlineTablets}
            tabletLocks={tabletLocks}
            onTimerAction={sendTimerAction}
            onMatchAction={(tablet, action: TeacherMatchAction) => emit("teacher:match_action", { tablet, action })}
            onReleaseTablet={(tablet) => emit("teacher:release_tablet", { tablet })}
            onNextStage={() => goStage("review2")}
            nextStageLabel="去二局回放点评 🏆 →"
          />
        )}

        {activeStage === "review2" && (
          <ReviewAndReport
            lesson={lesson}
            defaultFilterGame={2}
            onSetFocus={(focus) => {
              setLesson((prev) => ({ ...prev, reviewFocus: focus }));
              emit("teacher:set_review_focus", { focus });
            }}
            onClearRecords={handleClearRecords}
            onNextStage={() => goStage("finale")}
            nextStageLabel="进入总结升华 🌈 →"
            readOnly={isScreenMode}
          />
        )}

        {activeStage === "finale" && (
          <FinaleStage lesson={lesson} readOnly={isScreenMode} />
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
          onClearRecords={handleClearRecords}
          onReset={(keepKids) => {
            setUiStage("intro");
            emit("teacher:reset_lesson", { keepKids });
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
