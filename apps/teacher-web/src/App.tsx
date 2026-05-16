import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  applyOperationEvent,
  createInitialState,
  describeOperationEvent
} from "@smart-classroom/game-engine";
import {
  StudentThumbnailGame,
  StudentZoomGame
} from "@smart-classroom/game-renderer";
import ActivityDesigner from "./ActivityDesigner";
import type {
  ActivityConfig,
  DesignedActivity,
  LessonSnapshot,
  OperationEvent,
  ReplayPayload,
  StudentGameState,
  StudentRealtimeView
} from "@smart-classroom/shared-types";
import {
  DEFAULT_CLASSIFY_ACTIVITY,
  DEFAULT_SAFE_ROUTE_ACTIVITY
} from "@smart-classroom/shared-types";

const API_URL = import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:4000`;
const DESIGNED_ACTIVITY_STORAGE_KEY = "smart-classroom:designed-activities";

type ViewName = "login" | "create" | "designer" | "wait" | "monitor" | "zoom" | "results";
type ApiAck<T> = ({ ok: true } & T) | { ok: false; error: string };

interface ActivityOption {
  id: string;
  title: string;
  description: string;
  config: ActivityConfig;
  source: "builtin" | "prepared";
}

export default function App() {
  const socketRef = useRef<Socket | null>(null);
  const [view, setView] = useState<ViewName>("login");
  const [teacherName, setTeacherName] = useState("王老师");
  const [className, setClassName] = useState("向日葵班");
  const [snapshot, setSnapshot] = useState<LessonSnapshot | null>(null);
  const [focusedStudentId, setFocusedStudentId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [replayEvents, setReplayEvents] = useState<OperationEvent[]>([]);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayState, setReplayState] = useState<StudentGameState | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [savedPreparedActivities, setSavedPreparedActivities] = useState<DesignedActivity[]>(() => loadPreparedActivities());
  const [selectedActivityId, setSelectedActivityId] = useState(DEFAULT_SAFE_ROUTE_ACTIVITY.activityId);

  useEffect(() => {
    const socket = io(API_URL, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      setError("");
      // 刷新页面后自动重连之前的课堂
      const savedLessonId = localStorage.getItem("smart-classroom:teacher:lessonId");
      const savedTeacherName = localStorage.getItem("smart-classroom:teacher:name");
      const savedClassName = localStorage.getItem("smart-classroom:teacher:className");
      const savedView = localStorage.getItem("smart-classroom:teacher:view") as ViewName | null;
      if (savedTeacherName) setTeacherName(savedTeacherName);
      if (savedClassName) setClassName(savedClassName);
      if (savedLessonId) {
        socket.emit(
          "teacher:join_lesson",
          { lessonId: savedLessonId },
          (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
            if (response && response.ok) {
              setSnapshot(response.snapshot);
              // 恢复上次的视图（monitor/wait/zoom）
              if (savedView === "monitor" || savedView === "wait" || savedView === "zoom" || savedView === "results") {
                setView(savedView);
              } else {
                setView(response.snapshot.lesson.status === "running" ? "monitor" : "wait");
              }
            } else {
              // lesson 不存在了，清掉
              localStorage.removeItem("smart-classroom:teacher:lessonId");
              localStorage.removeItem("smart-classroom:teacher:view");
            }
          }
        );
      }
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on("connect_error", (connectError) => {
      setConnected(false);
      setError(`无法连接课堂服务：${connectError.message}`);
    });

    socket.on("server:lesson_snapshot", (nextSnapshot: LessonSnapshot) => {
      setSnapshot(nextSnapshot);
      if (nextSnapshot.lesson.status === "running") {
        setView((current) => (current === "wait" || current === "create" ? "monitor" : current));
      }
    });

    socket.on("server:student_state_update", (studentView: StudentRealtimeView) => {
      setSnapshot((current) =>
        current
          ? {
              ...current,
              students: current.students.map((student) =>
                student.student.id === studentView.student.id ? studentView : student
              )
            }
          : current
      );
    });

    socket.on("server:lesson_summary", (nextSnapshot: LessonSnapshot) => {
      setSnapshot(nextSnapshot);
      setView("results");
    });

    socket.on("server:error", (payload: { message: string }) => {
      setError(payload.message);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!replaying || !snapshot || !focusedStudentId) {
      return;
    }

    if (replayIndex >= replayEvents.length) {
      setReplaying(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const event = replayEvents[replayIndex];
      setReplayState((current) =>
        applyOperationEvent(
          current ?? createInitialState(snapshot.activityConfig, focusedStudentId, event.timestamp),
          event,
          snapshot.activityConfig
        )
      );
      setReplayIndex((index) => index + 1);
    }, getReplayDelay(replayEvents, replayIndex));

    return () => window.clearTimeout(timer);
  }, [focusedStudentId, replayEvents, replayIndex, replaying, snapshot]);

  const focusedStudent = useMemo(
    () => snapshot?.students.find((student) => student.student.id === focusedStudentId) ?? null,
    [focusedStudentId, snapshot]
  );
  const availableActivityOptions = useMemo(
    () => buildActivityOptions(savedPreparedActivities),
    [savedPreparedActivities]
  );
  const selectedActivityOption = useMemo(
    () =>
      availableActivityOptions.find((activity) => activity.id === selectedActivityId) ??
      availableActivityOptions[0] ??
      null,
    [availableActivityOptions, selectedActivityId]
  );

  useEffect(() => {
    if (view !== "create" && view !== "wait") {
      return;
    }

    const nextActivities = loadPreparedActivities();
    setSavedPreparedActivities(nextActivities);
    const nextOptions = buildActivityOptions(nextActivities);
    setSelectedActivityId((current) => {
      if (nextOptions.some((activity) => activity.id === current)) {
        return current;
      }
      return nextOptions[0]?.id ?? DEFAULT_CLASSIFY_ACTIVITY.activityId;
    });
  }, [view]);

  const createLesson = () => {
    setError("");

    const socket = socketRef.current;
    if (!socket?.connected) {
      setError("课堂服务还没有连接成功，请确认 API 正在运行后再试。");
      return;
    }

    socket.timeout(5_000).emit(
      "teacher:create_lesson",
      { title: buildLessonTitle(className, selectedActivityOption) },
      (timeoutError: Error | null, response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (timeoutError) {
          setError("生成课堂码超时，请检查 API / WebSocket 服务。");
          return;
        }

        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
        setView("wait");
        localStorage.setItem("smart-classroom:teacher:lessonId", response.snapshot.lesson.id);
        localStorage.setItem("smart-classroom:teacher:name", teacherName);
        localStorage.setItem("smart-classroom:teacher:className", className);
        localStorage.setItem("smart-classroom:teacher:view", "wait");
      }
    );
  };

  const startActivity = () => {
    if (!snapshot) {
      return;
    }

    socketRef.current?.emit(
      "teacher:start_activity",
      {
        lessonId: snapshot.lesson.id,
        title: buildLessonTitle(className, selectedActivityOption),
        activityConfig: selectedActivityOption?.config ?? DEFAULT_CLASSIFY_ACTIVITY
      },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
        setView("monitor");
        localStorage.setItem("smart-classroom:teacher:view", "monitor");
      }
    );
  };

  const endLesson = () => {
    if (!snapshot) {
      return;
    }

    localStorage.removeItem("smart-classroom:teacher:lessonId");
    localStorage.removeItem("smart-classroom:teacher:view");
    socketRef.current?.emit(
      "teacher:end_lesson",
      { lessonId: snapshot.lesson.id },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
        setView("results");
      }
    );
  };

  const openStudent = (studentId: string) => {
    setFocusedStudentId(studentId);
    setReplayEvents([]);
    setReplayState(null);
    setReplayIndex(0);
    setReplaying(false);
    setView("zoom");
  };

  const startReplay = async () => {
    if (!snapshot || !focusedStudentId) {
      return;
    }

    const response = await fetch(`${API_URL}/lessons/${snapshot.lesson.id}/replay/${focusedStudentId}`);
    const payload = (await response.json()) as { ok: boolean; replay?: ReplayPayload; error?: string };
    if (!payload.ok || !payload.replay) {
      setError(payload.error ?? "无法读取回放数据");
      return;
    }

    setReplayEvents(payload.replay.events);
    setReplayState(createInitialState(snapshot.activityConfig, focusedStudentId));
    setReplayIndex(0);
    setReplaying(true);
  };

  const stopReplay = () => {
    setReplaying(false);
    setReplayState(null);
    setReplayEvents([]);
    setReplayIndex(0);
  };

  return (
    <main className="teacher-app">
      <div className={connected ? "connection connection--on" : "connection"}>
        {connected ? "课堂服务已连接" : "课堂服务连接中"}
      </div>
      {error ? <div className="toast">{error}</div> : null}

      {view === "designer" ? <ActivityDesigner onBack={() => setView("create")} /> : null}

      {view === "login" ? (
        <section className="entry-panel">
          <div>
            <p className="eyebrow">教师端</p>
            <h1>幼儿园智慧课堂</h1>
            <p className="entry-copy">用课堂码连接平板，实时查看每个孩子的游戏操作画面。</p>
          </div>
          <label>
            教师姓名
            <input value={teacherName} onChange={(event) => setTeacherName(event.target.value)} />
          </label>
          <button type="button" onClick={() => setView("create")}>进入教师端</button>
        </section>
      ) : null}

      {view === "create" ? (
        <section className="entry-panel">
          <div>
            <p className="eyebrow">{teacherName}</p>
            <h1>创建课堂</h1>
            <p className="entry-copy">第一版活动：水果蔬菜分类。</p>
          </div>
          <label>
            班级
            <input value={className} onChange={(event) => setClassName(event.target.value)} />
          </label>
          <PreparedActivityPicker
            activities={availableActivityOptions}
            selectedId={selectedActivityOption?.id ?? ""}
            onChange={setSelectedActivityId}
          />
          <div className="entry-actions">
            <button type="button" disabled={!connected} onClick={createLesson}>生成课堂码</button>
            <button type="button" onClick={() => setView("designer")}>备课设计</button>
          </div>
        </section>
      ) : null}

      {view === "wait" && snapshot ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} />
          <div className="wait-layout">
            <div className="room-code-panel">
              <p>课堂码</p>
              <strong>{snapshot.lesson.roomCode}</strong>
              <span>学生端输入课堂码后选择自己的编号加入。</span>
            </div>
            <div className="wait-side">
              <h2>已加入 {snapshot.students.filter((student) => student.online).length}/16</h2>
              <PreparedActivityPicker
                activities={availableActivityOptions}
                selectedId={selectedActivityOption?.id ?? ""}
                onChange={setSelectedActivityId}
              />
              <StudentStatusList students={snapshot.students} />
              <button type="button" onClick={startActivity}>开始活动</button>
            </div>
          </div>
        </section>
      ) : null}

      {view === "monitor" && snapshot ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} />
          <StudentGrid snapshot={snapshot} onOpenStudent={openStudent} />
        </section>
      ) : null}

      {view === "zoom" && snapshot && focusedStudent ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} />
          <button className="back-button" type="button" onClick={() => setView("monitor")}>返回 16 宫格</button>
          <div className="zoom-layout">
            <div className="zoom-stage">
              <StudentZoomGame
                config={snapshot.activityConfig}
                state={replayState ?? focusedStudent.state}
                studentId={focusedStudent.student.id}
                studentName={focusedStudent.student.displayName}
              />
            </div>
            <aside className="analysis-panel">
              <h2>{focusedStudent.student.displayName}</h2>
              <Metric label="完成进度" value={`${Math.round(focusedStudent.progress * 100)}%`} />
              <Metric label="正确数量" value={`${focusedStudent.correctCount}/${focusedStudent.state?.totalCount ?? 0}`} />
              <Metric label="错误次数" value={`${focusedStudent.wrongCount} 次`} />
              <Metric label="用时" value={formatDuration(focusedStudent.state)} />
              <Metric label="最后操作" value={describeOperationEvent(focusedStudent.lastEvent)} />
              <Metric label="当前状态" value={focusedStudent.result ? "已完成" : focusedStudent.online ? "进行中" : "离线"} />
              <div className="analysis-actions">
                <button type="button" onClick={startReplay} disabled={replaying}>回放过程</button>
                <button type="button" onClick={stopReplay} disabled={!replaying && replayEvents.length === 0}>停止回放</button>
              </div>
              {replayEvents.length > 0 ? <p className="replay-line">回放进度 {Math.min(replayIndex, replayEvents.length)}/{replayEvents.length}</p> : null}
            </aside>
          </div>
        </section>
      ) : null}

      {view === "results" && snapshot ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} />
          <div className="results-head">
            <h1>课堂结果</h1>
            <button type="button" onClick={() => setView("monitor")}>查看课堂画面</button>
          </div>
          <div className="results-grid">
            {snapshot.students.map((student) => (
              <div className="result-row" key={student.student.id}>
                <strong>{student.student.displayName}</strong>
                <span>正确 {student.correctCount}/{student.state?.totalCount ?? 0}</span>
                <span>错误 {student.wrongCount}</span>
                <span>{student.result ? `${student.result.score} 分` : "未提交"}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}

function Header({ snapshot, onEndLesson }: { snapshot: LessonSnapshot; onEndLesson: () => void }) {
  return (
    <header className="teacher-header">
      <div>
        <p className="eyebrow">课堂码 {snapshot.lesson.roomCode}</p>
        <h1>{snapshot.lesson.title}</h1>
      </div>
      <div className="header-actions">
        <span className={`lesson-status lesson-status--${snapshot.lesson.status}`}>{statusLabel(snapshot.lesson.status)}</span>
        <button type="button" onClick={onEndLesson}>结束课堂</button>
      </div>
    </header>
  );
}

function StudentGrid({
  snapshot,
  onOpenStudent
}: {
  snapshot: LessonSnapshot;
  onOpenStudent: (studentId: string) => void;
}) {
  return (
    <div className="student-grid">
      {snapshot.students.map((student) => (
        <button
          className="student-tile"
          type="button"
          key={student.student.id}
          onClick={() => onOpenStudent(student.student.id)}
        >
          <div className="student-tile__top">
            <strong>{student.student.displayName}</strong>
            <span className={student.online ? "online-dot online-dot--on" : "online-dot"}>{student.online ? "在线" : "离线"}</span>
          </div>
          <StudentThumbnailGame
            config={snapshot.activityConfig}
            state={student.state}
            studentId={student.student.id}
            studentName={student.student.displayName}
          />
          <div className="student-tile__bottom">
            <span>{Math.round(student.progress * 100)}%</span>
            <span>对 {student.correctCount}</span>
            <span>错 {student.wrongCount}</span>
          </div>
        </button>
      ))}
    </div>
  );
}

function StudentStatusList({ students }: { students: StudentRealtimeView[] }) {
  return (
    <div className="status-list">
      {students.map((student) => (
        <span key={student.student.id} className={student.online ? "status-pill status-pill--on" : "status-pill"}>
          {student.student.displayName}
        </span>
      ))}
    </div>
  );
}

function PreparedActivityPicker({
  activities,
  selectedId,
  onChange
}: {
  activities: ActivityOption[];
  selectedId: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="prepared-picker">
      授课备课
      <select value={selectedId} onChange={(event) => onChange(event.target.value)} disabled={activities.length === 0}>
        {activities.length === 0 ? <option value="">暂无可授课的已保存分类备课</option> : null}
        {activities.map((activity) => (
          <option key={activity.id} value={activity.id}>
            {activity.source === "builtin" ? `内置 · ${activity.title}` : `备课 · ${activity.title}`}
          </option>
        ))}
      </select>
      {activities.length === 0 ? <span>先到“备课设计”里保存一个分类备课，再回来开始授课。</span> : null}
    </label>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    waiting: "等待加入",
    running: "活动中",
    paused: "已暂停",
    ended: "已结束"
  };
  return labels[status] ?? status;
}

function formatDuration(state: StudentGameState | null | undefined) {
  if (!state) {
    return "0 秒";
  }

  const end = state.finishedAt ?? Date.now();
  const seconds = Math.max(0, Math.floor((end - state.startedAt) / 1000));
  return `${seconds} 秒`;
}

function getReplayDelay(events: OperationEvent[], index: number) {
  if (index === 0) {
    return 80;
  }

  const previous = events[index - 1];
  const current = events[index];
  if (!previous || !current) {
    return 60;
  }

  const sourceDelay = Math.max(16, current.timestamp - previous.timestamp);
  return Math.min(120, Math.max(16, sourceDelay / 1.8));
}

function loadPreparedActivities() {
  try {
    const raw = window.localStorage.getItem(DESIGNED_ACTIVITY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as DesignedActivity[]) : [];
  } catch {
    return [];
  }
}

function buildLessonTitle(className: string, activity: ActivityOption | null) {
  const activityTitle = activity?.title?.trim() || DEFAULT_CLASSIFY_ACTIVITY.title;
  return `${className} ${activityTitle}`;
}

function buildActivityConfigFromPreparedActivity(activity: DesignedActivity): ActivityConfig {
  const targetNames = activity.rule.classify?.level1Targets?.filter(Boolean) ?? [];
  const targetSource = targetNames.length > 0 ? targetNames : DEFAULT_CLASSIFY_ACTIVITY.targets.map((target) => target.name);
  const targets = targetSource.map((name, index) => ({
    id: slugifyTargetId(name, index),
    name,
    color: pickTargetColor(index)
  }));
  const targetIdByDefaultId = new Map(
    DEFAULT_CLASSIFY_ACTIVITY.targets.map((target, index) => [target.id, targets[index]?.id ?? target.id])
  );

  return {
    activityId: activity.id,
    type: "classify",
    title: activity.title || DEFAULT_CLASSIFY_ACTIVITY.title,
    description: activity.description || DEFAULT_CLASSIFY_ACTIVITY.description,
    targets,
    items: DEFAULT_CLASSIFY_ACTIVITY.items.map((item) => ({
      ...item,
      correctTargetId: targetIdByDefaultId.get(item.correctTargetId) ?? targets[0]?.id ?? item.correctTargetId
    }))
  };
}

function buildActivityOptions(savedActivities: DesignedActivity[]): ActivityOption[] {
  const builtinOptions: ActivityOption[] = [
    {
      id: DEFAULT_SAFE_ROUTE_ACTIVITY.activityId,
      title: DEFAULT_SAFE_ROUTE_ACTIVITY.title,
      description: DEFAULT_SAFE_ROUTE_ACTIVITY.description ?? "",
      config: DEFAULT_SAFE_ROUTE_ACTIVITY,
      source: "builtin"
    },
    {
      id: DEFAULT_CLASSIFY_ACTIVITY.activityId,
      title: DEFAULT_CLASSIFY_ACTIVITY.title,
      description: DEFAULT_CLASSIFY_ACTIVITY.description ?? "",
      config: DEFAULT_CLASSIFY_ACTIVITY,
      source: "builtin"
    }
  ];

  const preparedOptions = savedActivities
    .filter((activity) => activity.rule.logicType === "classify")
    .map((activity) => ({
      id: activity.id,
      title: activity.title,
      description: activity.description,
      config: buildActivityConfigFromPreparedActivity(activity),
      source: "prepared" as const
    }));

  return [...builtinOptions, ...preparedOptions];
}

function slugifyTargetId(name: string, index: number) {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_\u4e00-\u9fa5]/g, "");
  return normalized || `target_${index + 1}`;
}

function pickTargetColor(index: number) {
  const colors = ["#18a058", "#f08c00", "#4c6ef5", "#d9480f"];
  return colors[index % colors.length];
}
