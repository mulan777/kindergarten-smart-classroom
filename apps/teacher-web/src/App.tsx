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
  SafeRouteActivityConfig,
  StudentGameState,
  StudentRealtimeView
} from "@smart-classroom/shared-types";
import {
  DEFAULT_CLASSIFY_ACTIVITY,
  DEFAULT_SAFE_ROUTE_ACTIVITY,
  DEFAULT_SEQUENCE_ACTIVITY,
  DEFAULT_SORT_ACTIVITY
} from "@smart-classroom/shared-types";

const API_URL = import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:4000`;
const DESIGNED_ACTIVITY_STORAGE_KEY = "smart-classroom:designed-activities";
const SEAT_STORAGE_KEY = "smart-classroom:teacher:seats";

function loadSeatNames(): string[] {
  try {
    const raw = localStorage.getItem(SEAT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed)) {
      return Array.from({ length: 16 }, (_, index) => String(parsed[index] ?? ""));
    }
  } catch {
    // 本地数据损坏就回到空名单
  }
  return Array.from({ length: 16 }, () => "");
}

function saveSeatNames(names: string[]) {
  try {
    localStorage.setItem(SEAT_STORAGE_KEY, JSON.stringify(names.map((name) => name.trim())));
  } catch {
    // 忽略存储失败
  }
}

type ViewName = "login" | "create" | "designer" | "wait" | "monitor" | "zoom" | "results" | "history";
type ApiAck<T> = ({ ok: true } & T) | { ok: false; error: string };

interface TeacherAccount {
  id: string;
  name: string;
  school: string | null;
  className: string | null;
  seatNames: string[];
  isAdmin: boolean;
}

interface HistoryItem {
  id: string;
  roomCode: string;
  title: string;
  className: string | null;
  teacherName: string | null;
  status: string;
  activityTitles: string[];
  seatCount: number;
  onlineCount: number;
  avgScore: number;
  startedAt: string | null;
  endedAt: string | null;
}

interface HistoryDetail extends HistoryItem {
  summary: Array<Record<string, unknown>>;
}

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
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  // 选定的关卡限制：null 表示全部回放，否则只回放该关 [start, end] 范围
  const [replayTaskRange, setReplayTaskRange] = useState<{ taskIndex: number; start: number; end: number } | null>(null);
  const [savedPreparedActivities, setSavedPreparedActivities] = useState<DesignedActivity[]>(() => loadPreparedActivities());
  const [selectedActivityId, setSelectedActivityId] = useState(DEFAULT_SAFE_ROUTE_ACTIVITY.activityId);
  // 课堂令牌：创建课堂时服务端下发，之后所有教师操作都要带上，防止别人误操作/结束课堂
  const [lessonToken, setLessonToken] = useState<string>(() => localStorage.getItem("smart-classroom:teacher:token") ?? "");
  // 本班 16 个座位的真实姓名（存本地，下次建课自动带出）
  const [seatNames, setSeatNames] = useState<string[]>(() => loadSeatNames());
  // 一节课的环节队列（按勾选顺序），空 = 只用上面选中的那一个
  const [queueIds, setQueueIds] = useState<string[]>([]);
  // 教师账号会话（登录后才有，用于课堂归属与历史课堂）
  const [sessionToken, setSessionToken] = useState<string>(() => localStorage.getItem("smart-classroom:teacher:session") ?? "");
  const [teacher, setTeacher] = useState<TeacherAccount | null>(null);
  const [loginPassword, setLoginPassword] = useState("");
  const [adminPin, setAdminPin] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  // 服务端课件库
  const [serverActivities, setServerActivities] = useState<DesignedActivity[]>([]);
  // 历史课堂
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyDetail, setHistoryDetail] = useState<HistoryDetail | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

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
          { lessonId: savedLessonId, token: localStorage.getItem("smart-classroom:teacher:token") ?? "" },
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

    socket.on("server:student_help", (studentView: StudentRealtimeView) => {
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

  // 刷新页面后恢复教师登录态，并拉取服务端课件库
  useEffect(() => {
    if (!sessionToken) {
      return;
    }
    void (async () => {
      try {
        const response = await fetch(`${API_URL}/auth/me`, {
          headers: { "x-teacher-token": sessionToken }
        });
        const payload = (await response.json()) as { ok: boolean; teacher?: TeacherAccount };
        if (payload.ok && payload.teacher) {
          setTeacher(payload.teacher);
          setTeacherName(payload.teacher.name);
          if (payload.teacher.className) setClassName(payload.teacher.className);
          if (payload.teacher.seatNames?.length) setSeatNames(payload.teacher.seatNames);
          void loadActivities(sessionToken);
          // 独立使用：这台设备登录过就直接进建课页；正在上课的话不打断
          if (!localStorage.getItem("smart-classroom:teacher:lessonId")) {
            setView((current) => (current === "login" ? "create" : current));
          }
        } else {
          setSessionToken("");
          localStorage.removeItem("smart-classroom:teacher:session");
        }
      } catch {
        // 网络不通就先保持原状，上课不受影响
      }
    })();
    // 只在首次挂载时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 浏览器历史集成：让物理后退键 / 手势能在各视图间导航，而不是直接离开网站。
  // 思路：view 变化时 pushState 一条历史记录，popstate（后退）时把 view 还原回去。
  useEffect(() => {
    const seedView = (window.history.state as { view?: ViewName } | null)?.view;
    if (seedView !== view) {
      window.history.replaceState({ view }, "");
    }
    const onPopState = (event: PopStateEvent) => {
      const targetView = (event.state as { view?: ViewName } | null)?.view;
      if (targetView) {
        setView(targetView);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // 只在挂载时绑定一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const currentHistoryView = (window.history.state as { view?: ViewName } | null)?.view;
    if (currentHistoryView !== view) {
      window.history.pushState({ view }, "");
    }
  }, [view]);

  // 统一的"返回上一步"入口：优先用浏览器历史回退，保证和后退键行为一致。
  const goBack = () => {
    window.history.back();
  };

  // view 变化时持续同步到 localStorage，防止刷新后丢失授课状态（zoom/results 等也需要保存）
  useEffect(() => {
    const lessonId = localStorage.getItem("smart-classroom:teacher:lessonId");
    if (!lessonId) return;
    const persistableViews: ViewName[] = ["wait", "monitor", "zoom", "results"];
    if (persistableViews.includes(view)) {
      localStorage.setItem("smart-classroom:teacher:view", view);
    }
  }, [view]);

  useEffect(() => {
    if (!replaying || !snapshot || !focusedStudentId) {
      return;
    }

    // 关卡范围限制：到达关卡末尾时停止
    const upperBound = replayTaskRange ? replayTaskRange.end : replayEvents.length;
    if (replayIndex >= upperBound) {
      setReplaying(false);
      return;
    }

    const baseDelay = getReplayDelay(replayEvents, replayIndex);
    const adjustedDelay = Math.max(8, Math.round(baseDelay / Math.max(0.1, replaySpeed)));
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
    }, adjustedDelay);

    return () => window.clearTimeout(timer);
  }, [focusedStudentId, replayEvents, replayIndex, replaying, replaySpeed, replayTaskRange, snapshot]);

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

    // 环节队列：勾选了就按勾选顺序排，没勾就用当前选中的单个活动
    const queueActivities = queueIds
      .map((id) => availableActivityOptions.find((option) => option.id === id))
      .filter((option): option is ActivityOption => Boolean(option))
      .map((option) => ({ id: option.id, title: option.title, config: option.config }));
    const activities =
      queueActivities.length > 0
        ? queueActivities
        : selectedActivityOption
          ? [{ id: selectedActivityOption.id, title: selectedActivityOption.title, config: selectedActivityOption.config }]
          : [];

    socket.timeout(5_000).emit(
      "teacher:create_lesson",
      {
        // 一节课有多个环节时，课程名不能用单个活动名
        title: `${className.trim() || "本班"} · 智慧课堂`,
        seats: seatNames.map((name) => name.trim()),
        activities,
        className: className.trim(),
        teacherToken: sessionToken
      },
      (timeoutError: Error | null, response: ApiAck<{ snapshot: LessonSnapshot; teacherToken: string }>) => {
        if (timeoutError) {
          setError("生成课堂码超时，请检查 API / WebSocket 服务。");
          return;
        }

        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
        setLessonToken(response.teacherToken);
        setView("wait");
        localStorage.setItem("smart-classroom:teacher:lessonId", response.snapshot.lesson.id);
        localStorage.setItem("smart-classroom:teacher:token", response.teacherToken);
        localStorage.setItem("smart-classroom:teacher:name", teacherName);
        localStorage.setItem("smart-classroom:teacher:className", className);
        localStorage.setItem("smart-classroom:teacher:view", "wait");
        saveSeatNames(seatNames);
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
        token: lessonToken
        // 不传 activityConfig：服务端用建课时排好的环节队列，避免课堂上播放的活动与队列不一致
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

  // ------------------------------------------------------------ 教师账号

  const authHeaders = (): Record<string, string> =>
    sessionToken ? { "x-teacher-token": sessionToken } : {};

  const doLogin = async () => {
    const name = teacherName.trim();
    if (!name) {
      setError("请填教师姓名");
      return;
    }
    if (!loginPassword) {
      setError("请填密码");
      return;
    }
    setLoggingIn(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password: loginPassword, adminPin: adminPin || undefined })
      });
      const payload = (await response.json()) as {
        ok: boolean;
        token?: string;
        teacher?: TeacherAccount;
        error?: string;
      };
      if (!payload.ok || !payload.token || !payload.teacher) {
        setError(payload.error ?? "登录失败");
        return;
      }
      setSessionToken(payload.token);
      setTeacher(payload.teacher);
      setTeacherName(payload.teacher.name);
      if (payload.teacher.className) setClassName(payload.teacher.className);
      if (payload.teacher.seatNames?.length) setSeatNames(payload.teacher.seatNames);
      localStorage.setItem("smart-classroom:teacher:session", payload.token);
      localStorage.setItem("smart-classroom:teacher:name", payload.teacher.name);
      setLoginPassword("");
      setAdminPin("");
      setView("create");
      void loadActivities(payload.token);
      void migrateLocalActivities(payload.token);
    } catch (error) {
      setError("连不上服务器：" + String(error));
    } finally {
      setLoggingIn(false);
    }
  };

  const doLogout = async () => {
    try {
      await fetch(`${API_URL}/auth/logout`, { method: "POST", headers: authHeaders() });
    } catch {
      // 忽略
    }
    setSessionToken("");
    setTeacher(null);
    localStorage.removeItem("smart-classroom:teacher:session");
    setView("login");
  };

  // ------------------------------------------------------------ 课件库

  /** 把"我的班"和名单存到服务器：以后换设备、清缓存都不用再填 */
  const saveProfile = async () => {
    if (!sessionToken) {
      setError("请先登录教师账号");
      return;
    }
    try {
      const response = await fetch(`${API_URL}/auth/profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          className: className.trim(),
          seatNames: seatNames.map((name) => name.trim())
        })
      });
      const payload = (await response.json()) as { ok: boolean; teacher?: TeacherAccount; error?: string };
      if (!payload.ok || !payload.teacher) {
        setError(payload.error ?? "保存名单失败");
        return;
      }
      setTeacher(payload.teacher);
      saveSeatNames(seatNames);
      setError("");
    } catch (error) {
      setError("保存名单失败：" + String(error));
    }
  };

  const loadActivities = async (token = sessionToken) => {
    if (!token) {
      return;
    }
    try {
      const response = await fetch(`${API_URL}/activities`, { headers: { "x-teacher-token": token } });
      const payload = (await response.json()) as {
        ok: boolean;
        activities?: Array<{ payload?: unknown; activityConfig?: unknown; id: string }>;
        error?: string;
      };
      if (!payload.ok) {
        if (response.status === 401) {
          setSessionToken("");
          localStorage.removeItem("smart-classroom:teacher:session");
        }
        return;
      }
      const designed = (payload.activities ?? [])
        .map((record) => record.payload as DesignedActivity | null | undefined)
        .filter((activity): activity is DesignedActivity => Boolean(activity && activity.rule));
      setServerActivities(designed);
      setSavedPreparedActivities(designed);
    } catch {
      // 网络抖动时不打断上课
    }
  };

  const saveActivityToServer = async (activity: DesignedActivity) => {
    if (!sessionToken) {
      setError("请先登录教师账号，课件才能保存到服务器");
      return;
    }
    try {
      const response = await fetch(`${API_URL}/activities`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          id: activity.id,
          title: activity.title,
          description: activity.description,
          logicType: activity.rule.logicType,
          activityConfig: buildActivityConfigFromPreparedActivity(activity),
          pages: activity.pages ?? null,
          payload: activity
        })
      });
      const payload = (await response.json()) as { ok: boolean; error?: string };
      if (!payload.ok) {
        setError(payload.error ?? "课件保存失败");
        return;
      }
      setServerActivities((current) => [activity, ...current.filter((item) => item.id !== activity.id)]);
      setSavedPreparedActivities((current) => [activity, ...current.filter((item) => item.id !== activity.id)]);
    } catch (error) {
      setError("课件保存失败：" + String(error));
    }
  };

  /** 第一次登录时，把浏览器里攒的旧课件一次性搬到服务器 */
  const migrateLocalActivities = async (token: string) => {
    const local = loadPreparedActivities();
    if (!local.length) {
      return;
    }
    const uploaded = new Set(serverActivities.map((activity) => activity.id));
    for (const activity of local) {
      if (uploaded.has(activity.id)) {
        continue;
      }
      try {
        await fetch(`${API_URL}/activities`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-teacher-token": token },
          body: JSON.stringify({
            id: activity.id,
            title: activity.title,
            description: activity.description,
            logicType: activity.rule.logicType,
            activityConfig: buildActivityConfigFromPreparedActivity(activity),
            pages: activity.pages ?? null,
            payload: activity
          })
        });
      } catch {
        // 单个失败不影响其他
      }
    }
    void loadActivities(token);
  };

  // ------------------------------------------------------------ 历史课堂

  const loadHistory = async () => {
    if (!sessionToken) {
      setError("请先登录教师账号");
      return;
    }
    setHistoryLoading(true);
    try {
      const response = await fetch(`${API_URL}/lessons/history?limit=50`, { headers: authHeaders() });
      const payload = (await response.json()) as { ok: boolean; lessons?: HistoryItem[]; error?: string };
      if (payload.ok && payload.lessons) {
        setHistory(payload.lessons);
      } else {
        setError(payload.error ?? "读取历史课堂失败");
      }
    } catch (error) {
      setError("读取历史课堂失败：" + String(error));
    } finally {
      setHistoryLoading(false);
    }
  };

  const openHistory = async (lessonId: string) => {
    try {
      const response = await fetch(`${API_URL}/lessons/history/${lessonId}`, { headers: authHeaders() });
      const payload = (await response.json()) as { ok: boolean; lesson?: HistoryDetail; error?: string };
      if (payload.ok && payload.lesson) {
        setHistoryDetail(payload.lesson);
      } else {
        setError(payload.error ?? "读取课堂详情失败");
      }
    } catch (error) {
      setError("读取课堂详情失败：" + String(error));
    }
  };

  const exportHistory = async (lessonId: string) => {
    try {
      const response = await fetch(`${API_URL}/lessons/history/${lessonId}/export.csv`, {
        headers: authHeaders()
      });
      if (!response.ok) {
        setError("导出失败（HTTP " + response.status + "）");
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `课堂结果-${lessonId.slice(-6)}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setError("导出失败：" + String(error));
    }
  };

  const endLesson = () => {
    if (!snapshot) {
      return;
    }

    localStorage.removeItem("smart-classroom:teacher:lessonId");
    localStorage.removeItem("smart-classroom:teacher:view");
    socketRef.current?.emit(
      "teacher:end_lesson",
      { lessonId: snapshot.lesson.id, token: lessonToken },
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

  /** 暂停/继续：老师讲规则时孩子的手拖不动 */
  const togglePause = () => {
    if (!snapshot) return;
    const nextPaused = !snapshot.lesson.paused;
    socketRef.current?.emit(
      "teacher:pause",
      { lessonId: snapshot.lesson.id, token: lessonToken, paused: nextPaused },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
      }
    );
  };

  /** 下一个环节：整班进入下一关，保留上一环节的事件用于回放 */
  const nextActivity = () => {
    if (!snapshot) return;
    socketRef.current?.emit(
      "teacher:next_activity",
      { lessonId: snapshot.lesson.id, token: lessonToken },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
        setError("");
      }
    );
  };

  /** 重做当前环节（整班），需要二次确认，避免误点毁掉进度 */
  const resetAllStudents = () => {
    if (!snapshot) return;
    if (!window.confirm("确定让全班重新开始当前环节吗？孩子们的进度会被清空。")) {
      return;
    }
    socketRef.current?.emit(
      "teacher:reset_all",
      { lessonId: snapshot.lesson.id, token: lessonToken },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
      }
    );
  };

  /** 释放座位：孩子换了平板 / 平板死机时用，释放后可以重新选这个座位 */
  const releaseSeat = (studentId: string) => {
    if (!snapshot) return;
    if (!window.confirm("释放这个座位后，那台平板需要重新选择座位，确定吗？")) {
      return;
    }
    socketRef.current?.emit(
      "teacher:release_seat",
      { lessonId: snapshot.lesson.id, token: lessonToken, seatId: studentId },
      (response: ApiAck<{ snapshot: LessonSnapshot }>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSnapshot(response.snapshot);
      }
    );
  };

  /** 导出本次课堂结果 CSV（下课交园里用） */
  const exportResults = () => {
    if (!snapshot) return;
    const url = `${API_URL}/lessons/${snapshot.lesson.id}/export.csv?token=${encodeURIComponent(lessonToken)}`;
    window.open(url, "_blank");
  };

  const openStudent = (studentId: string) => {
    setFocusedStudentId(studentId);
    setReplayEvents([]);
    setReplayState(null);
    setReplayIndex(0);
    setReplaying(false);
    setView("zoom");
  };

  const loadReplay = async () => {
    if (!snapshot || !focusedStudentId) return;
    const response = await fetch(`${API_URL}/lessons/${snapshot.lesson.id}/replay/${focusedStudentId}`);
    const payload = (await response.json()) as { ok: boolean; replay?: ReplayPayload; error?: string };
    if (!payload.ok || !payload.replay) {
      setError(payload.error ?? "无法读取回放数据");
      return null;
    }
    setReplayEvents(payload.replay.events);
    setReplayState(createInitialState(snapshot.activityConfig, focusedStudentId));
    setReplayIndex(0);
    setReplaying(false);
    return payload.replay.events;
  };

  const startReplay = async () => {
    const events = await loadReplay();
    if (events) setReplaying(true);
  };

  const togglePlay = () => {
    if (!replayEvents.length) {
      startReplay();
      return;
    }
    const upperBound = replayTaskRange ? replayTaskRange.end : replayEvents.length;
    const lowerBound = replayTaskRange ? replayTaskRange.start : 0;
    if (replayIndex >= upperBound) {
      // 已到末尾，重置到 range 起点（或全局开头）
      seekReplay(lowerBound);
      setReplaying(true);
      return;
    }
    setReplaying((p) => !p);
  };

  const stopReplay = () => {
    setReplaying(false);
    setReplayState(null);
    setReplayEvents([]);
    setReplayIndex(0);
    setReplayTaskRange(null);
  };

  // 跳转到指定 event index（重新 walk 累积 state 保证正确）
  const seekReplay = (targetIndex: number) => {
    if (!snapshot || !focusedStudentId || !replayEvents.length) return;
    const safe = Math.max(0, Math.min(replayEvents.length, targetIndex));
    let st = createInitialState(snapshot.activityConfig, focusedStudentId, replayEvents[0]?.timestamp);
    for (let i = 0; i < safe; i++) {
      st = applyOperationEvent(st, replayEvents[i], snapshot.activityConfig);
    }
    setReplayState(st);
    setReplayIndex(safe);
  };

  const stepReplay = (delta: number) => {
    if (!replayEvents.length) return;
    setReplaying(false);
    seekReplay(replayIndex + delta);
  };

  return (
    <main className="teacher-app">
      <div className={connected ? "connection connection--on" : "connection"}>
        {connected ? "课堂服务已连接" : "课堂服务连接中"}
      </div>
      {error ? <div className="toast">{error}</div> : null}

      {view === "designer" ? (
        <ActivityDesigner
          onBack={() => setView("create")}
          activities={serverActivities}
          onSaved={(activity) => void saveActivityToServer(activity)}
        />
      ) : null}

      {view === "login" ? (
        <section className="entry-panel">
          <div>
            <p className="eyebrow">教师端</p>
            <h1>幼儿园智慧课堂</h1>
            <p className="entry-copy">用课堂码连接平板，实时查看每个孩子的游戏操作画面。</p>
          </div>
          <label>
            教师姓名
            <input
              value={teacherName}
              placeholder="例如 王老师"
              onChange={(event) => setTeacherName(event.target.value)}
            />
          </label>
          <label>
            密码
            <input
              type="password"
              value={loginPassword}
              placeholder="第一次使用请让管理员初始化"
              onChange={(event) => setLoginPassword(event.target.value)}
            />
          </label>
          <details className="admin-pin">
            <summary>管理员初始化账号 / 重置密码</summary>
            <label>
              管理口令
              <input
                type="password"
                value={adminPin}
                placeholder="园所管理口令"
                onChange={(event) => setAdminPin(event.target.value)}
              />
            </label>
            <p className="field-hint">
              第一次给某位老师开账号，或老师忘记密码时填这里；不填就是普通登录。
            </p>
          </details>
          <div className="entry-actions">
            <button type="button" disabled={loggingIn} onClick={() => void doLogin()}>
              {loggingIn ? "登录中…" : "登录"}
            </button>
            {sessionToken ? (
              <button type="button" onClick={() => setView("create")}>
                直接进入{teacher?.name ? `（${teacher.name}）` : ""}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {view === "create" ? (
        <section className="entry-panel">
          <div>
            <p className="eyebrow">
              {teacher?.name ?? teacherName}
              {className.trim() ? ` · ${className.trim()}` : ""}
            </p>
            <h1>创建课堂</h1>
            <p className="entry-copy">把班级名单填好，选好今天的环节，就可以上课了。</p>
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
          <div className="queue-picker">
            <p className="field-label">本节课环节（按勾选顺序，可多选）</p>
            <div className="queue-list">
              {availableActivityOptions.map((option) => {
                const order = queueIds.indexOf(option.id);
                const checked = order >= 0;
                return (
                  <label className={checked ? "queue-item queue-item--on" : "queue-item"} key={option.id}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setQueueIds((current) =>
                          checked ? current.filter((id) => id !== option.id) : [...current, option.id]
                        )
                      }
                    />
                    <span className="queue-order">{checked ? order + 1 : ""}</span>
                    <span className="queue-title">{option.title}</span>
                  </label>
                );
              })}
            </div>
            <p className="field-hint">上课时点「下一环节」就整班进入下一个活动；不勾选则只上上面选中的那一个。</p>
          </div>

          <details className="seat-editor">
            <summary>
              我们班的座位名单（已填 {seatNames.filter((name) => name.trim()).length}/16）
              {teacher?.seatNames?.filter(Boolean).length ? " · 已保存到账号" : ""}
            </summary>
            <p className="field-hint">
              填一次就行，存到账号里，以后换设备也不用重填；留空的位置学生端显示「小朋友 N」。
            </p>
            <div className="seat-grid">
              {seatNames.map((name, index) => (
                <label className="seat-field" key={index}>
                  <span>{index + 1}</span>
                  <input
                    value={name}
                    maxLength={12}
                    placeholder={`小朋友 ${index + 1}`}
                    onChange={(event) =>
                      setSeatNames((current) =>
                        current.map((value, position) => (position === index ? event.target.value : value))
                      )
                    }
                  />
                </label>
              ))}
            </div>
            <div className="seat-bulk">
              <textarea
                rows={3}
                placeholder={"批量粘贴：一行一个名字\n张小满\n李思远\n……"}
                onChange={(event) => {
                  const lines = event.target.value
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .slice(0, 16);
                  setSeatNames(Array.from({ length: 16 }, (_, index) => lines[index] ?? ""));
                }}
              />
              <div className="seat-bulk__actions">
                <button type="button" className="action-primary" onClick={() => void saveProfile()}>
                  保存到我的班
                </button>
                <button type="button" onClick={() => setSeatNames(Array.from({ length: 16 }, () => ""))}>
                  清空名单
                </button>
              </div>
            </div>
          </details>
          <div className="entry-actions">
            <button type="button" disabled={!connected} onClick={createLesson}>生成课堂码</button>
            <button type="button" onClick={() => setView("designer")}>备课设计</button>
            <button
              type="button"
              onClick={() => {
                void loadHistory();
                setHistoryDetail(null);
                setView("history");
              }}
            >
              历史课堂
            </button>
            {sessionToken ? (
              <button type="button" className="action-quiet" onClick={() => void doLogout()}>退出登录</button>
            ) : null}
          </div>
        </section>
      ) : null}

      {view === "wait" && snapshot ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} onBack={() => setView("create")} onPause={togglePause} onNextActivity={nextActivity} onResetAll={resetAllStudents} />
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
          <Header snapshot={snapshot} onEndLesson={endLesson} onBack={() => setView("wait")} onPause={togglePause} onNextActivity={nextActivity} onResetAll={resetAllStudents} />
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
              <ReplayControls
                events={replayEvents}
                index={replayIndex}
                isPlaying={replaying}
                speed={replaySpeed}
                config={snapshot.activityConfig}
                taskRange={replayTaskRange}
                onLoad={startReplay}
                onTogglePlay={togglePlay}
                onStop={stopReplay}
                onStep={stepReplay}
                onSeek={seekReplay}
                onSpeedChange={setReplaySpeed}
                onSelectTask={(range) => {
                  setReplayTaskRange(range);
                  if (range) {
                    seekReplay(range.start);
                    setReplaying(true);
                  }
                }}
              />
              <button type="button" className="action-quiet release-seat" onClick={() => releaseSeat(focusedStudent.student.id)}>
                释放这个座位
              </button>
            </aside>
          </div>
        </section>
      ) : null}

      {view === "history" ? (
        <section className="teacher-page">
          <header className="teacher-header">
            <div className="header-lead">
              <button type="button" className="header-back" onClick={() => setView("create")} aria-label="返回">
                ← 返回
              </button>
              <div>
                <p className="eyebrow">{teacher?.name ?? teacherName} 的课堂记录</p>
                <h1>历史课堂</h1>
              </div>
            </div>
            <div className="header-actions">
              <button type="button" onClick={() => void loadHistory()}>刷新</button>
            </div>
          </header>

          {historyLoading ? <p className="field-hint">正在读取…</p> : null}
          {!historyLoading && history.length === 0 ? (
            <p className="field-hint">还没有上过课。上完第一节课、点过「结束课堂」之后，这里就会出现记录。</p>
          ) : null}

          <div className="history-list">
            {history.map((item) => (
              <button
                className={historyDetail?.id === item.id ? "history-row history-row--on" : "history-row"}
                type="button"
                key={item.id}
                onClick={() => void openHistory(item.id)}
              >
                <div className="history-row__main">
                  <strong>{item.title}</strong>
                  <span>
                    {item.className || "未填班级"}
                    {item.activityTitles.length ? ` · ${item.activityTitles.join(" → ")}` : ""}
                  </span>
                </div>
                <div className="history-row__meta">
                  <span>{formatDateTime(item.endedAt ?? item.startedAt)}</span>
                  <span>平均 {item.avgScore} 分</span>
                  <span>
                    到课 {item.onlineCount}/{item.seatCount}
                  </span>
                </div>
              </button>
            ))}
          </div>

          {historyDetail ? (
            <div className="history-detail">
              <div className="results-head">
                <h2>
                  {historyDetail.title}
                  {historyDetail.className ? ` · ${historyDetail.className}` : ""}
                </h2>
                <div className="results-actions">
                  <button type="button" className="action-primary" onClick={() => void exportHistory(historyDetail.id)}>
                    导出结果 CSV
                  </button>
                  <button type="button" onClick={() => setHistoryDetail(null)}>收起</button>
                </div>
              </div>
              <div className="results-grid">
                {historyDetail.summary.map((row, index) => (
                  <div className="result-row" key={String(row.seatId ?? index)}>
                    <strong>{String(row.displayName ?? "")}</strong>
                    <span>
                      正确 {String(row.correctCount ?? 0)}/{String(row.totalCount ?? 0)}
                    </span>
                    <span>错误 {String(row.wrongCount ?? 0)}</span>
                    <span>{row.finished ? `${String(row.score ?? 0)} 分` : row.joined ? "未提交" : "未参加"}</span>
                    {Array.isArray(row.details) && (row.details as Array<Record<string, unknown>>).some((detail) => detail.correct === false) ? (
                      <span className="result-row__wrong">
                        卡在：
                        {(row.details as Array<Record<string, unknown>>)
                          .filter((detail) => detail.correct === false)
                          .map((detail) => String(detail.name ?? ""))
                          .join("、")}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {view === "results" && snapshot ? (
        <section className="teacher-page">
          <Header snapshot={snapshot} onEndLesson={endLesson} />
          <div className="results-head">
            <h1>课堂结果</h1>
            <div className="results-actions">
              <button type="button" className="action-primary" onClick={exportResults}>导出结果 CSV</button>
              <button type="button" onClick={() => setView("monitor")}>查看课堂画面</button>
            </div>
          </div>
          <div className="results-grid">
            {snapshot.students.map((student) => {
              const wrongItems = (student.result?.details ?? []).filter((detail) => detail.correct === false);
              return (
                <div className="result-row" key={student.student.id}>
                  <strong>{student.student.displayName}</strong>
                  <span>正确 {student.correctCount}/{student.state?.totalCount ?? 0}</span>
                  <span>错误 {student.wrongCount}</span>
                  <span>{student.result ? `${student.result.score} 分` : "未提交"}</span>
                  {wrongItems.length ? (
                    <span className="result-row__wrong">卡在：{wrongItems.map((detail) => detail.name).join("、")}</span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </main>
  );
}

function formatDateTime(iso: string | null) {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function Header({
  snapshot,
  onEndLesson,
  onBack,
  onPause,
  onNextActivity,
  onResetAll
}: {
  snapshot: LessonSnapshot;
  onEndLesson: () => void;
  onBack?: () => void;
  onPause?: () => void;
  onNextActivity?: () => void;
  onResetAll?: () => void;
}) {
  const index = (snapshot.lesson.activityIndex ?? 0) + 1;
  const count = snapshot.lesson.activityCount ?? 1;
  const hasNext = count > 1 && index < count;
  const paused = Boolean(snapshot.lesson.paused);
  return (
    <header className="teacher-header">
      <div className="header-lead">
        {onBack ? (
          <button type="button" className="header-back" onClick={onBack} aria-label="返回上一步">← 返回</button>
        ) : null}
        <div>
          <p className="eyebrow">
            课堂码 {snapshot.lesson.roomCode}
            {count > 1 ? ` · 第 ${index}/${count} 环节 · ${snapshot.activityConfig.title}` : ""}
          </p>
          <h1>{snapshot.lesson.title}</h1>
        </div>
      </div>
      <div className="header-actions">
        <span className={`lesson-status lesson-status--${snapshot.lesson.status}`}>{statusLabel(snapshot.lesson.status)}</span>
        {paused ? <span className="lesson-paused-badge">已暂停</span> : null}
        {onPause ? (
          <button type="button" className={paused ? "action-primary" : ""} onClick={onPause}>
            {paused ? "继续上课" : "暂停"}
          </button>
        ) : null}
        {onNextActivity && hasNext ? (
          <button type="button" className="action-primary" onClick={onNextActivity}>
            下一环节 →
          </button>
        ) : null}
        {onResetAll ? (
          <button type="button" className="action-quiet" onClick={onResetAll}>重做本环节</button>
        ) : null}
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
          className={student.needsHelp ? "student-tile student-tile--help" : "student-tile"}
          type="button"
          key={student.student.id}
          onClick={() => onOpenStudent(student.student.id)}
        >
          <div className="student-tile__top">
            <strong>{student.student.displayName}</strong>
            {student.needsHelp ? <span className="help-dot">求助</span> : null}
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
  // 排序游戏：卡片文字顺序即正确顺序
  if (activity.rule.logicType === "sort") {
    const names = (activity.rule.sort?.cards ?? []).map((name) => name.trim()).filter(Boolean);
    const cards = (names.length ? names : ["1", "2", "3", "4"]).map((name, index) => ({
      id: `sort_${activity.id}_${index}`,
      name
    }));
    return {
      activityId: activity.id,
      type: "sort",
      title: activity.title || "排一排顺序",
      description: activity.description,
      prompt: activity.rule.sort?.prompt ?? "按顺序排好",
      cards,
      successFeedback: activity.successFeedback,
      failureFeedback: activity.failureFeedback
    } satisfies import("@smart-classroom/shared-types").SortActivityConfig;
  }

  // 安全路线游戏：从设计器的 safeRoute 规则直接构建配置
  if (activity.rule.logicType === "safe_route") {
    const tasks = activity.rule.safeRoute?.tasks ?? DEFAULT_SAFE_ROUTE_ACTIVITY.tasks;
    return {
      activityId: activity.id,
      type: "safe_route",
      title: activity.title || DEFAULT_SAFE_ROUTE_ACTIVITY.title,
      description: activity.description || DEFAULT_SAFE_ROUTE_ACTIVITY.description,
      tasks,
      successFeedback: activity.successFeedback,
      failureFeedback: activity.failureFeedback
    } satisfies SafeRouteActivityConfig;
  }

  // 分类游戏（默认）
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
    successFeedback: activity.successFeedback,
    failureFeedback: activity.failureFeedback,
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
    },
    {
      id: DEFAULT_SORT_ACTIVITY.activityId,
      title: DEFAULT_SORT_ACTIVITY.title,
      description: DEFAULT_SORT_ACTIVITY.description ?? "",
      config: DEFAULT_SORT_ACTIVITY,
      source: "builtin"
    },
    {
      id: DEFAULT_SEQUENCE_ACTIVITY.activityId,
      title: DEFAULT_SEQUENCE_ACTIVITY.title,
      description: DEFAULT_SEQUENCE_ACTIVITY.description ?? "",
      config: DEFAULT_SEQUENCE_ACTIVITY,
      source: "builtin"
    }
  ];

  const preparedOptions = savedActivities
    .filter(
      (activity) =>
        activity.rule.logicType === "classify" ||
        activity.rule.logicType === "safe_route" ||
        activity.rule.logicType === "sort"
    )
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


interface ReplayMarker {
  index: number;
  taskIndex: number;
  taskTitle: string;
  kind: "task_start" | "check_ok" | "check_fail" | "submit";
  label: string;
}

function buildReplayMarkers(
  events: OperationEvent[],
  config: ActivityConfig
): ReplayMarker[] {
  const markers: ReplayMarker[] = [];
  if (config.type !== "safe_route") return markers;
  const tasks = config.tasks;
  const taskById = new Map(tasks.map((t, i) => [t.id, { task: t, index: i }]));

  // 给每个任务一个起点 marker（第一次看到该 taskId 的事件）
  const seenTask = new Set<string>();
  events.forEach((event, i) => {
    const taskId = (event as { taskId?: string }).taskId;
    if (taskId && !seenTask.has(taskId)) {
      seenTask.add(taskId);
      const meta = taskById.get(taskId);
      if (meta) {
        markers.push({
          index: i,
          taskIndex: meta.index,
          taskTitle: meta.task.sceneTitle,
          kind: "task_start",
          label: `第${meta.index + 1}关 · ${meta.task.characterName}`
        });
      }
    }
  });

  // 模拟应用 events，在 route_check 后判定 isCorrect 是否变化
  events.forEach((event, i) => {
    if (event.eventType !== "route_check") return;
    const taskId = (event as { taskId?: string }).taskId;
    if (!taskId) return;
    let s: StudentGameState | null = null;
    for (let k = 0; k <= i; k++) {
      const ev = events[k];
      s = applyOperationEvent(
        s ?? createInitialState(config, "preview", ev.timestamp),
        ev,
        config
      );
    }
    const taskState = (s as { tasks?: Record<string, { isSolved?: boolean; isCorrect?: boolean | null }> })?.tasks?.[taskId];
    if (!taskState) return;
    const meta = taskById.get(taskId);
    if (!meta) return;
    if (taskState.isSolved || taskState.isCorrect === true) {
      markers.push({
        index: i,
        taskIndex: meta.index,
        taskTitle: meta.task.sceneTitle,
        kind: "check_ok",
        label: `第${meta.index + 1}关 · 正确`
      });
    } else if (taskState.isCorrect === false) {
      markers.push({
        index: i,
        taskIndex: meta.index,
        taskTitle: meta.task.sceneTitle,
        kind: "check_fail",
        label: `第${meta.index + 1}关 · 错误`
      });
    }
  });

  // 提交事件
  events.forEach((event, i) => {
    if (event.eventType === "submit") {
      markers.push({
        index: i,
        taskIndex: -1,
        taskTitle: "提交",
        kind: "submit",
        label: "提交"
      });
    }
  });

  markers.sort((a, b) => a.index - b.index);
  return markers;
}

const REPLAY_SPEEDS = [0.1, 0.5, 1, 2, 4];

interface ReplayControlsProps {
  events: OperationEvent[];
  index: number;
  isPlaying: boolean;
  speed: number;
  config: ActivityConfig;
  taskRange: { taskIndex: number; start: number; end: number } | null;
  onLoad: () => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onStep: (delta: number) => void;
  onSeek: (index: number) => void;
  onSpeedChange: (speed: number) => void;
  onSelectTask: (range: { taskIndex: number; start: number; end: number } | null) => void;
}

function ReplayControls({
  events,
  index,
  isPlaying,
  speed,
  config,
  taskRange,
  onLoad,
  onTogglePlay,
  onStop,
  onStep,
  onSeek,
  onSpeedChange,
  onSelectTask
}: ReplayControlsProps) {
  const markers = useMemo(() => buildReplayMarkers(events, config), [events, config]);
  const total = events.length;
  const hasReplay = total > 0;

  if (!hasReplay) {
    return (
      <div className="replay-controls replay-controls--empty">
        <button type="button" className="replay-load-btn" onClick={onLoad}>
          <span aria-hidden>▶</span> 加载回放
        </button>
        <p className="replay-hint">查看孩子完整作答过程，可暂停 / 倍速 / 跳转关卡</p>
      </div>
    );
  }

  const taskOptions: { taskIndex: number; label: string; markers: ReplayMarker[] }[] = [];
  if (config.type === "safe_route") {
    config.tasks.forEach((task, i) => {
      const taskMarkers = markers.filter((m) => m.taskIndex === i);
      taskOptions.push({
        taskIndex: i,
        label: `第${i + 1}关 · ${task.characterName}`,
        markers: taskMarkers
      });
    });
  }

  return (
    <div className="replay-controls">
      {/* 关卡选择：选了哪关就只在该关回放范围 */}
      {taskOptions.length > 0 ? (
        <div className="replay-tasks">
          <button
            type="button"
            className={`replay-task-btn ${taskRange === null ? "is-active" : ""}`}
            onClick={() => onSelectTask(null)}
            title="回放全部"
          >
            全部
          </button>
          {taskOptions.map((opt) => {
            const startMarker = opt.markers.find((m) => m.kind === "task_start");
            // 计算关卡范围：[start, nextTaskStart 或 events 末尾]
            const nextStartMarker = taskOptions
              .slice(opt.taskIndex + 1)
              .map((next) => next.markers.find((m) => m.kind === "task_start"))
              .find(Boolean);
            const range = startMarker
              ? {
                  taskIndex: opt.taskIndex,
                  start: startMarker.index,
                  end: nextStartMarker ? nextStartMarker.index : events.length
                }
              : null;
            const isActive = range !== null && taskRange?.taskIndex === opt.taskIndex;
            return (
              <button
                key={opt.taskIndex}
                type="button"
                className={`replay-task-btn ${isActive ? "is-active" : ""}`}
                disabled={!range}
                onClick={() => range && onSelectTask(range)}
                title={`只回放${opt.label}`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 进度条 + 标记点 */}
      <div className="replay-track-wrap">
        <input
          type="range"
          className="replay-track"
          min={taskRange ? taskRange.start : 0}
          max={taskRange ? taskRange.end : total}
          step={1}
          value={index}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        {/* 标记点叠加层 */}
        <div className="replay-markers">
          {markers.map((m, i) => {
            const left = total > 0 ? `${(m.index / total) * 100}%` : "0%";
            return (
              <button
                key={`${m.index}-${i}`}
                type="button"
                className={`replay-marker replay-marker--${m.kind}`}
                style={{ left }}
                onClick={() => onSeek(m.index)}
                title={m.label}
                aria-label={m.label}
              >
                <span aria-hidden>
                  {m.kind === "check_ok" ? "✓" : m.kind === "check_fail" ? "✗" : m.kind === "submit" ? "🎯" : "·"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 进度文本 */}
      <div className="replay-progress-text">
        <span>{index} / {total}</span>
        {markers.length > 0 ? (
          <span className="replay-legend">
            <span className="replay-legend__ok">✓ {markers.filter((m) => m.kind === "check_ok").length}</span>
            <span className="replay-legend__fail">✗ {markers.filter((m) => m.kind === "check_fail").length}</span>
          </span>
        ) : null}
      </div>

      {/* 控制按钮 */}
      <div className="replay-buttons">
        <button type="button" className="replay-btn" onClick={() => onSeek(0)} title="回到开头" aria-label="回到开头">
          <span aria-hidden>⏮</span>
        </button>
        <button type="button" className="replay-btn" onClick={() => onStep(-1)} title="上一步" aria-label="上一步">
          <span aria-hidden>◀</span>
        </button>
        <button type="button" className="replay-btn replay-btn--play" onClick={onTogglePlay} title={isPlaying ? "暂停" : "播放"} aria-label={isPlaying ? "暂停" : "播放"}>
          <span aria-hidden>{isPlaying ? "⏸" : "▶"}</span>
        </button>
        <button type="button" className="replay-btn" onClick={() => onStep(1)} title="下一步" aria-label="下一步">
          <span aria-hidden>▶</span>
        </button>
        <button type="button" className="replay-btn" onClick={() => onSeek(total)} title="跳到结尾" aria-label="跳到结尾">
          <span aria-hidden>⏭</span>
        </button>
        <div className="replay-speed">
          {REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`replay-speed-btn ${s === speed ? "is-active" : ""}`}
              onClick={() => onSpeedChange(s)}
            >
              {s}x
            </button>
          ))}
        </div>
        <button type="button" className="replay-btn replay-btn--stop" onClick={onStop} title="结束回放" aria-label="结束回放">
          <span aria-hidden>⏹</span>
        </button>
      </div>
    </div>
  );
}
