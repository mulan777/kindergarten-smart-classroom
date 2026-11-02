import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  applyOperationEvent,
  createInitialState
} from "@smart-classroom/game-engine";
import { StudentInteractiveGame } from "@smart-classroom/game-renderer";
import {
  DEFAULT_CLASSIFY_ACTIVITY,
  type ActivityConfig,
  type Lesson,
  type OperationEvent,
  type SeatInfo,
  type Student,
  type StudentGameState,
  type StudentRealtimeView
} from "@smart-classroom/shared-types";

const API_URL = import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:4000`;

type Screen = "join" | "select" | "wait" | "game" | "done";
type ApiAck<T> = ({ ok: true } & T) | { ok: false; error: string };

function seatTokenKey(roomCode: string, seatId: string) {
  return `smart-classroom:seat-token:${roomCode}:${seatId}`;
}

export default function App() {
  const socketRef = useRef<Socket | null>(null);
  const seqRef = useRef(0);
  const roomCodeRef = useRef("");
  const studentRef = useRef<Student | null>(null);
  const lessonRef = useRef<Lesson | null>(null);
  const activityConfigRef = useRef<ActivityConfig>(DEFAULT_CLASSIFY_ACTIVITY);
  const gameStateRef = useRef<StudentGameState | null>(null);
  const seatTokenRef = useRef("");

  const [screen, setScreen] = useState<Screen>("join");
  const [roomCode, setRoomCode] = useState(() => localStorage.getItem("smart-classroom:student:room") ?? "");
  const [seats, setSeats] = useState<SeatInfo[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [activityConfig, setActivityConfig] = useState<ActivityConfig>(DEFAULT_CLASSIFY_ACTIVITY);
  const [gameState, setGameState] = useState<StudentGameState | null>(null);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [needHelp, setNeedHelp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    roomCodeRef.current = roomCode;
  }, [roomCode]);

  useEffect(() => {
    studentRef.current = selectedStudent;
  }, [selectedStudent]);

  useEffect(() => {
    lessonRef.current = lesson;
  }, [lesson]);

  useEffect(() => {
    activityConfigRef.current = activityConfig;
  }, [activityConfig]);

  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  useEffect(() => {
    const socket = io(API_URL, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      const currentStudent = studentRef.current;
      const currentRoomCode = roomCodeRef.current;
      if (currentStudent && currentRoomCode) {
        joinRoom(currentStudent, true);
        return;
      }

      // 平板锁屏/刷新/断网重开后自动回座：本地记着课堂码和座位，不用孩子重新输
      const savedRoom = localStorage.getItem("smart-classroom:student:room");
      const savedSeat = localStorage.getItem("smart-classroom:student:seat");
      if (!savedRoom || !savedSeat) {
        return;
      }
      socket.timeout(6_000).emit(
        "student:list_seats",
        { roomCode: savedRoom },
        (timeoutError: Error | null, listed: ApiAck<{ lesson: Lesson; seats: SeatInfo[] }>) => {
          if (timeoutError || !listed?.ok) {
            return;
          }
          const seat = listed.seats.find((candidate) => candidate.seatId === savedSeat);
          if (!seat) {
            return;
          }
          const stub: Student = { id: seat.seatId, displayName: seat.displayName };
          roomCodeRef.current = savedRoom;
          seatTokenRef.current = localStorage.getItem(seatTokenKey(savedRoom, seat.seatId)) ?? "";
          setRoomCode(savedRoom);
          setSeats(listed.seats);
          setSelectedStudent(stub);
          studentRef.current = stub;
          setScreen("wait");
          joinRoom(stub, true);
        }
      );
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on(
      "server:room_joined",
      (payload: {
        lesson: Lesson;
        activityConfig: ActivityConfig;
        student: Student;
        state: StudentGameState | null;
        paused?: boolean;
      }) => {
        setLesson(payload.lesson);
        setActivityConfig(payload.activityConfig);
        setSelectedStudent(payload.student);
        setPaused(Boolean(payload.paused));
        if (payload.state) {
          setControlledGameState(payload.state);
          seqRef.current = Math.max(seqRef.current, payload.state.lastSeq);
        }
        setScreen(payload.lesson.status === "running" ? "game" : "wait");
      }
    );

    socket.on(
      "server:activity_start",
      (payload: {
        lesson: Lesson;
        activityConfig: ActivityConfig;
        state?: StudentGameState | null;
        paused?: boolean;
      }) => {
        const student = studentRef.current;
        setLesson(payload.lesson);
        setActivityConfig(payload.activityConfig);
        setPaused(Boolean(payload.paused));
        setNeedHelp(false);
        const nextState =
          payload.state ??
          createInitialState(payload.activityConfig, student?.id ?? "", Date.now());
        setControlledGameState(nextState);
        seqRef.current = Math.max(seqRef.current, nextState.lastSeq);
        setScreen("game");
      }
    );

    socket.on("server:lesson_paused", (payload: { paused?: boolean }) => {
      setPaused(Boolean(payload?.paused));
      if (payload?.paused) {
        setError("");
      }
    });

    socket.on("server:sync_state", (payload: { state?: StudentGameState }) => {
      if (payload.state) {
        setControlledGameState(payload.state);
        seqRef.current = Math.max(seqRef.current, payload.state.lastSeq);
      }
    });

    socket.on("server:activity_reset", (payload: { studentId?: string }) => {
      const student = studentRef.current;
      if (!student || (payload.studentId && payload.studentId !== student.id)) {
        return;
      }
      setControlledGameState(createInitialState(activityConfigRef.current, student.id));
      setScreen("game");
    });

    socket.on("server:activity_end", () => {
      setScreen("done");
    });

    socket.on("server:error", (payload: { message: string }) => {
      setError(payload.message);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!studentRef.current || !lessonRef.current) {
        return;
      }

      socketRef.current?.emit("student:heartbeat", {});
    }, 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const nextSeq = () => {
    seqRef.current += 1;
    return seqRef.current;
  };

  const setControlledGameState = (state: StudentGameState) => {
    gameStateRef.current = state;
    setGameState(state);
  };

  /** 输入课堂码后拉取座位表（真实姓名 + 谁已经进来了） */
  const loadSeats = () => {
    const code = roomCode.trim();
    if (!code) {
      setError("请输入课堂码");
      return;
    }
    setBusy(true);
    setError("");
    socketRef.current?.timeout(6_000).emit(
      "student:list_seats",
      { roomCode: code },
      (
        timeoutError: Error | null,
        response: ApiAck<{ lesson: Lesson; seats: SeatInfo[] }>
      ) => {
        setBusy(false);
        if (timeoutError) {
          setError("查课堂超时，请确认课堂号和网络，或者问问老师课堂码对不对。");
          return;
        }
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setSeats(response.seats);
        setScreen("select");
      }
    );
  };

  const joinRoom = (student: Student, fromReconnect = false) => {
    const code = roomCodeRef.current.trim();
    if (!code) {
      setError("请输入课堂码");
      return;
    }

    const token = seatTokenRef.current || localStorage.getItem(seatTokenKey(code, student.id)) || "";
    setError("");
    socketRef.current
      ?.timeout(6_000)
      .emit(
        "student:join_room",
        {
          roomCode: code,
          seatId: student.id,
          seatToken: token,
          deviceId: window.navigator.userAgent.slice(0, 80)
        },
        (timeoutError: Error | null, response: ApiAck<{ snapshot: unknown; seatToken: string }>) => {
          if (timeoutError) {
            setError("进入课堂超时，正在重试…");
            return;
          }
          if (!response.ok) {
            setError(response.error);
            setSelectedStudent(null);
            studentRef.current = null;
            if (String(response.error ?? "").includes("已经结束") || String(response.error ?? "").includes("无效")) {
              // 这节课已经下课了：清掉本地记忆，别让孩子卡在旧课堂上
              localStorage.removeItem("smart-classroom:student:room");
              localStorage.removeItem("smart-classroom:student:seat");
              setSeats([]);
              setScreen("join");
              return;
            }
            setScreen("select");
            return;
          }
          seatTokenRef.current = response.seatToken;
          localStorage.setItem(seatTokenKey(code, student.id), response.seatToken);
          if (fromReconnect) {
            syncFullState();
          }
        }
      );
  };

  const pickSeat = (seat: SeatInfo) => {
    localStorage.setItem("smart-classroom:student:room", roomCode.trim());
    localStorage.setItem("smart-classroom:student:seat", seat.seatId);
    setSelectedStudent({ id: seat.seatId, displayName: seat.displayName });
    studentRef.current = { id: seat.seatId, displayName: seat.displayName };
    seatTokenRef.current = localStorage.getItem(seatTokenKey(roomCode.trim(), seat.seatId)) ?? "";
    setScreen("wait");
    joinRoom({ id: seat.seatId, displayName: seat.displayName });
  };

  const syncFullState = () => {
    const currentLesson = lessonRef.current;
    const student = studentRef.current;
    const currentState = gameStateRef.current;
    if (!currentLesson || !student || !currentState) {
      return;
    }

    const event: OperationEvent = {
      eventType: "state_sync",
      lessonId: currentLesson.id,
      activityId: currentState.activityId,
      studentId: student.id,
      timestamp: Date.now(),
      seq: nextSeq(),
      state: currentState
    };
    socketRef.current?.emit("student:state_sync", event);
  };

  const toggleHelp = () => {
    const nextValue = !needHelp;
    setNeedHelp(nextValue);
    socketRef.current?.emit("student:help", { needsHelp: nextValue });
  };

  const handleOperationEvent = (event: OperationEvent) => {
    const config = activityConfigRef.current;
    const student = studentRef.current;
    if (!student) {
      return;
    }

    const socket = socketRef.current;
    if (event.eventType === "submit" && !socket?.connected) {
      setError("网络未连接，恢复连接后再提交。");
      return;
    }

    const previousState = gameStateRef.current;
    const currentState =
      previousState ?? createInitialState(config, student.id, event.timestamp);
    const nextState = applyOperationEvent(currentState, event, config);
    setControlledGameState(nextState);

    if (event.eventType === "submit") {
      setError("");
      socket?.timeout(5_000).emit(
        "student:submit",
        event,
        (timeoutError: Error | null, response: ApiAck<{ view: StudentRealtimeView }>) => {
          if (timeoutError) {
            if (previousState) {
              setControlledGameState(previousState);
            }
            setError("提交超时，请确认课堂服务和网络连接后再试。");
            return;
          }

          if (!response.ok) {
            if (previousState) {
              setControlledGameState(previousState);
            }
            setError(response.error);
            return;
          }

          if (response.view.state) {
            setControlledGameState(response.view.state);
          }
          setScreen("done");
        }
      );
      return;
    }

    socket?.emit(`student:${event.eventType}`, event);
  };

  return (
    <main className="student-app">
      <div className={connected ? "connection connection--on" : "connection"}>
        {connected ? "已连接" : "正在重连"}
      </div>
      {error ? <div className="student-toast">{error}</div> : null}

      {screen === "join" ? (
        <section className="student-entry">
          <p className="eyebrow">学生端</p>
          <h1>输入课堂码</h1>
          <label>
            课堂码
            <input
              inputMode="numeric"
              maxLength={6}
              value={roomCode}
              onChange={(event) => setRoomCode(event.target.value.replace(/\D/g, ""))}
              placeholder="例如 839201"
            />
          </label>
          <button type="button" disabled={busy} onClick={loadSeats}>
            {busy ? "正在找课堂…" : "下一步"}
          </button>
        </section>
      ) : null}

      {screen === "select" ? (
        <section className="student-page">
          <div className="student-page__head">
            <div>
              <p className="eyebrow">课堂码 {roomCode}</p>
              <h1>找自己的名字</h1>
            </div>
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem("smart-classroom:student:seat");
                setScreen("join");
              }}
            >
              改课堂码
            </button>
          </div>
          <div className="student-picker">
            {seats.map((seat) => (
              <button
                className={seat.online ? "student-choice student-choice--taken" : "student-choice"}
                type="button"
                key={seat.seatId}
                onClick={() => pickSeat(seat)}
              >
                <span className="student-choice__name">{seat.displayName}</span>
                {seat.joined ? (
                  <span className="student-choice__hint">{seat.online ? "在用" : "已加入"}</span>
                ) : (
                  <span className="student-choice__hint student-choice__hint--free">点我</span>
                )}
              </button>
            ))}
          </div>
          <p className="student-copy">选自己的名字就行，选错了可以退回上一步重选。</p>
        </section>
      ) : null}

      {screen === "wait" ? (
        <section className="student-entry">
          <p className="eyebrow">{selectedStudent?.displayName}</p>
          <h1>等待老师开始</h1>
          <p className="student-copy">活动开始后，游戏画面会自动出现。</p>
        </section>
      ) : null}

      {screen === "game" && selectedStudent && lesson ? (
        <section className="student-page student-page--game">
          <div className="student-page__head">
            <div>
              <p className="eyebrow">
                {selectedStudent.displayName}
                {(lesson.activityCount ?? 1) > 1
                  ? ` · 第 ${(lesson.activityIndex ?? 0) + 1}/${lesson.activityCount} 环节`
                  : ""}
              </p>
              <h1>{activityConfig.title}</h1>
            </div>
            <span className="room-badge">课堂码 {lesson.roomCode}</span>
          </div>
          <StudentInteractiveGame
            config={activityConfig}
            state={gameState}
            studentId={selectedStudent.id}
            studentName={selectedStudent.displayName}
            lessonId={lesson.id}
            nextSeq={nextSeq}
            onOperationEvent={handleOperationEvent}
          />
          <button
            className={needHelp ? "help-button help-button--on" : "help-button"}
            type="button"
            onClick={toggleHelp}
          >
            {needHelp ? "老师我在等你" : "我需要帮助"}
          </button>
          {paused ? (
            <div className="student-overlay">
              <strong>老师暂停了课堂</strong>
              <span>先把手放好，听老师说</span>
            </div>
          ) : null}
        </section>
      ) : null}

      {screen === "done" ? (
        <section className="student-entry">
          <p className="eyebrow">{selectedStudent?.displayName}</p>
          <h1>完成啦</h1>
          <p className="student-copy">
            正确 {gameState?.correctCount ?? 0}/{gameState?.totalCount ?? 0}，错误 {gameState?.wrongCount ?? 0} 次。
          </p>
          <button type="button" onClick={() => setScreen("wait")}>回到等待页</button>
        </section>
      ) : null}

      {!connected && screen !== "join" ? (
        <div className="student-overlay student-overlay--offline">
          <strong>正在重新连接课堂…</strong>
          <span>网络恢复后会自动回到刚才的进度</span>
        </div>
      ) : null}
    </main>
  );
}
