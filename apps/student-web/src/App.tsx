import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  applyOperationEvent,
  createInitialState
} from "@smart-classroom/game-engine";
import { StudentInteractiveGame } from "@smart-classroom/game-renderer";
import {
  DEFAULT_CLASSIFY_ACTIVITY,
  DEMO_STUDENTS,
  type ActivityConfig,
  type Lesson,
  type OperationEvent,
  type Student,
  type StudentGameState,
  type StudentRealtimeView
} from "@smart-classroom/shared-types";

const API_URL = import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:4000`;

type Screen = "join" | "select" | "wait" | "game" | "done";
type ApiAck<T> = ({ ok: true } & T) | { ok: false; error: string };

export default function App() {
  const socketRef = useRef<Socket | null>(null);
  const seqRef = useRef(0);
  const roomCodeRef = useRef("");
  const studentRef = useRef<Student | null>(null);
  const lessonRef = useRef<Lesson | null>(null);
  const activityConfigRef = useRef<ActivityConfig>(DEFAULT_CLASSIFY_ACTIVITY);
  const gameStateRef = useRef<StudentGameState | null>(null);

  const [screen, setScreen] = useState<Screen>("join");
  const [roomCode, setRoomCode] = useState("");
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [activityConfig, setActivityConfig] = useState<ActivityConfig>(DEFAULT_CLASSIFY_ACTIVITY);
  const [gameState, setGameState] = useState<StudentGameState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");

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
      }
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on(
      "server:room_joined",
      (payload: { lesson: Lesson; activityConfig: ActivityConfig; student: Student; state: StudentGameState | null }) => {
        setLesson(payload.lesson);
        setActivityConfig(payload.activityConfig);
        setSelectedStudent(payload.student);
        if (payload.state) {
          setControlledGameState(payload.state);
          seqRef.current = Math.max(seqRef.current, payload.state.lastSeq);
        }
        setScreen(payload.lesson.status === "running" ? "game" : "wait");
      }
    );

    socket.on(
      "server:activity_start",
      (payload: { lesson: Lesson; activityConfig: ActivityConfig; state?: StudentGameState | null }) => {
        const student = studentRef.current;
        setLesson(payload.lesson);
        setActivityConfig(payload.activityConfig);
        const nextState =
          payload.state ??
          createInitialState(payload.activityConfig, student?.id ?? "", Date.now());
        setControlledGameState(nextState);
        seqRef.current = Math.max(seqRef.current, nextState.lastSeq);
        setScreen("game");
      }
    );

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

  const joinRoom = (student: Student, fromReconnect = false) => {
    const code = roomCodeRef.current.trim();
    if (!code) {
      setError("请输入课堂码");
      return;
    }

    setError("");
    socketRef.current?.emit(
      "student:join_room",
      {
        roomCode: code,
        studentId: student.id,
        displayName: student.displayName,
        deviceId: window.navigator.userAgent.slice(0, 80)
      },
      (response: ApiAck<unknown>) => {
        if (!response.ok) {
          setError(response.error);
          return;
        }
        if (fromReconnect) {
          syncFullState();
        }
      }
    );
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
          <button type="button" onClick={() => (roomCode.trim() ? setScreen("select") : setError("请输入课堂码"))}>
            下一步
          </button>
        </section>
      ) : null}

      {screen === "select" ? (
        <section className="student-page">
          <div className="student-page__head">
            <div>
              <p className="eyebrow">课堂码 {roomCode}</p>
              <h1>选择自己</h1>
            </div>
            <button type="button" onClick={() => setScreen("join")}>修改课堂码</button>
          </div>
          <div className="student-picker">
            {DEMO_STUDENTS.map((student) => (
              <button
                className="student-choice"
                type="button"
                key={student.id}
                onClick={() => {
                  setSelectedStudent(student);
                  studentRef.current = student;
                  joinRoom(student);
                }}
              >
                {student.displayName}
              </button>
            ))}
          </div>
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
              <p className="eyebrow">{selectedStudent.displayName}</p>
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
    </main>
  );
}
