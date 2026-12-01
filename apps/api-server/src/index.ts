import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server, type Socket } from "socket.io";
import { replayEvents } from "@smart-classroom/game-engine";
import { LessonStore, type QueuedActivity } from "./lesson-store";
import { findSessionTeacher, initSchema, saveLessonRecord } from "./db";
import { createHttpApi } from "./http-api";
import { mountTerritory } from "./territory";
import type { ActivityConfig, OperationEvent, SeatInfo, StudentGameState } from "@smart-classroom/shared-types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const port = Number(process.env.PORT ?? 4000);
const defaultClientOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174"
];
const clientOrigins = (process.env.CLIENT_ORIGIN ?? defaultClientOrigins.join(","))
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin));
    },
    methods: ["GET", "POST"]
  }
});
const store = new LessonStore(path.resolve(__dirname, "../data/operation-events.jsonl"));

app.use(express.json());
app.use((request, response, next) => {
  const requestOrigin = request.headers.origin;
  if (requestOrigin && isAllowedOrigin(requestOrigin)) {
    response.header("Access-Control-Allow-Origin", requestOrigin);
  }
  // 浏览器端会带自定义的 X-Teacher-Token，必须在预检里放行，否则 history/activities 全变成 Failed to fetch
  response.header("Access-Control-Allow-Headers", "Content-Type, X-Teacher-Token, Authorization");
  response.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (request.method === "OPTIONS") {
    response.sendStatus(204);
    return;
  }
  next();
});

app.use(createHttpApi());

mountTerritory(app, io, {
  dataDir: path.resolve(__dirname, "../data"),
  audioDir: path.resolve(__dirname, "../assets/audio")
});

app.get("/health", (_request, response) => {
  response.json({ ok: true, service: "smart-classroom-api", uptime: process.uptime() });
});

app.get("/lessons/by-code/:roomCode", (request, response) => {
  try {
    const { lesson, seats } = store.listSeats(request.params.roomCode);
    response.json({ ok: true, lesson, seats });
  } catch (error) {
    response.status(404).json({ ok: false, error: getErrorMessage(error) });
  }
});

app.get("/lessons/:lessonId/replay/:studentId", (request, response) => {
  try {
    response.json({
      ok: true,
      replay: store.replay(request.params.lessonId, request.params.studentId)
    });
  } catch (error) {
    response.status(404).json({ ok: false, error: getErrorMessage(error) });
  }
});

/** 课堂结果导出 CSV（老师下课要给园里交数据），token 校验教师身份 */
app.get("/lessons/:lessonId/export.csv", (request, response) => {
  const token = String(request.query.token ?? "");
  try {
    const runtime = store.getRuntime(request.params.lessonId);
    if (!runtime || runtime.teacherToken !== token) {
      throw new Error("没有权限导出这堂课");
    }
    const snapshot = store.snapshot(request.params.lessonId);
    const header = ["座位", "姓名", "正确数", "错误数", "总题数", "得分", "完成进度", "在线状态"];
    const rows = snapshot.students.map((student, index) => [
      String(index + 1),
      student.student.displayName,
      String(student.correctCount),
      String(student.wrongCount),
      String(student.state?.totalCount ?? 0),
      String(student.result?.score ?? 0),
      `${Math.round(student.progress * 100)}%`,
      student.state ? (student.result ? "已完成" : student.online ? "进行中" : "离线") : "未开始"
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const fileName = `课堂结果-${snapshot.lesson.roomCode}-${new Date().toISOString().slice(0, 10)}.csv`;
    response.header("Content-Type", "text/csv; charset=utf-8");
    response.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    response.send(`\uFEFF${csv}`);
  } catch (error) {
    response.status(403).json({ ok: false, error: getErrorMessage(error) });
  }
});

io.on("connection", (socket) => {
  // -------------------------------------------------------------- 教师端

  socket.on(
    "teacher:create_lesson",
    async (
      payload: {
        title?: string;
        seats?: string[];
        activities?: QueuedActivity[];
        className?: string;
        teacherToken?: string;
      },
      ack?: Ack
    ) => {
      try {
        // teacherToken 是老师账号的登录会话令牌，用来把课堂归属到人
        const sessionTeacher = payload?.teacherToken
          ? await findSessionTeacher(payload.teacherToken)
          : null;
        const { snapshot, teacherToken } = store.createLesson({
          title: payload?.title,
          seatNames: payload?.seats,
          activities: payload?.activities,
          ownerId: sessionTeacher?.id,
          ownerName: sessionTeacher?.name,
          className: payload?.className
        });
        socket.data.role = "teacher";
        socket.data.lessonId = snapshot.lesson.id;
        socket.join(teacherRoom(snapshot.lesson.id));
        ackOk(ack, { snapshot, teacherToken });
        socket.emit("server:lesson_snapshot", snapshot);
        void persistLesson(snapshot.lesson.id);
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:join_lesson",
    (payload: { lessonId?: string; roomCode?: string; token?: string }, ack?: Ack) => {
      try {
        const runtime = payload.lessonId
          ? store.getRuntime(payload.lessonId)
          : payload.roomCode
            ? store.findByRoomCode(payload.roomCode)
            : null;
        if (!runtime) {
          throw new Error("课堂不存在");
        }
        if (!payload.token || payload.token !== runtime.teacherToken) {
          throw new Error("没有权限进入这堂课（请重新创建课堂）");
        }

        socket.data.role = "teacher";
        socket.data.lessonId = runtime.lesson.id;
        socket.join(teacherRoom(runtime.lesson.id));
        const snapshot = store.snapshot(runtime.lesson.id);
        ackOk(ack, { snapshot, teacherToken: runtime.teacherToken });
        socket.emit("server:lesson_snapshot", snapshot);
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:start_activity",
    (
      payload: { lessonId: string; token: string; title?: string; activityConfig?: ActivityConfig },
      ack?: Ack
    ) => {
      try {
        const snapshot = store.startActivity(
          payload.lessonId,
          payload.token,
          payload.activityConfig,
          payload.title
        );
        broadcastActivityStart(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:next_activity",
    (payload: { lessonId: string; token: string }, ack?: Ack) => {
      try {
        const snapshot = store.nextActivity(payload.lessonId, payload.token);
        broadcastActivityStart(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:goto_activity",
    (payload: { lessonId: string; token: string; index: number }, ack?: Ack) => {
      try {
        const snapshot = store.gotoActivity(payload.lessonId, payload.token, payload.index);
        broadcastActivityStart(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:pause",
    (payload: { lessonId: string; token: string; paused: boolean }, ack?: Ack) => {
      try {
        const snapshot = store.setPaused(payload.lessonId, payload.token, Boolean(payload.paused));
        io.to(studentRoom(payload.lessonId)).emit("server:lesson_paused", {
          paused: Boolean(payload.paused)
        });
        emitSnapshot(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:release_seat",
    (payload: { lessonId: string; token: string; seatId: string }, ack?: Ack) => {
      try {
        const snapshot = store.releaseSeat(payload.lessonId, payload.seatId, payload.token);
        emitSnapshot(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on(
    "teacher:reset_student",
    (payload: { lessonId: string; token: string; studentId: string }, ack?: Ack) => {
      try {
        const snapshot = store.resetStudent(payload.lessonId, payload.studentId, payload.token);
        io.to(studentRoom(payload.lessonId)).emit("server:activity_reset", {
          studentId: payload.studentId,
          snapshot
        });
        emitSnapshot(payload.lessonId);
        ackOk(ack, { snapshot });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on("teacher:reset_all", (payload: { lessonId: string; token: string }, ack?: Ack) => {
    try {
      const snapshot = store.resetAll(payload.lessonId, payload.token);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_reset", { snapshot });
      emitSnapshot(payload.lessonId);
      ackOk(ack, { snapshot });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:end_lesson", (payload: { lessonId: string; token: string }, ack?: Ack) => {
    try {
      const snapshot = store.endLesson(payload.lessonId, payload.token);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_end", snapshot);
      io.to(teacherRoom(payload.lessonId)).emit("server:lesson_summary", snapshot);
      ackOk(ack, { snapshot });
      void persistLesson(payload.lessonId);
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on(
    "teacher:request_student_snapshot",
    (payload: { lessonId: string; token: string; studentId: string }, ack?: Ack) => {
      try {
        const runtime = store.getRuntime(payload.lessonId);
        if (!runtime || runtime.teacherToken !== payload.token) {
          throw new Error("没有权限查看这堂课");
        }
        const replay = store.replay(payload.lessonId, payload.studentId);
        ackOk(ack, { replay });
        socket.emit("server:student_snapshot", replay);
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  // -------------------------------------------------------------- 学生端

  socket.on("student:list_seats", (payload: { roomCode: string }, ack?: Ack) => {
    try {
      const { lesson, seats } = store.listSeats(String(payload?.roomCode ?? "").trim());
      ackOk(ack, { lesson, seats });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on(
    "student:join_room",
    (
      payload: {
        roomCode: string;
        seatId?: string;
        studentId?: string;
        displayName?: string;
        deviceId?: string;
        seatToken?: string;
      },
      ack?: Ack
    ) => {
      try {
        const { runtime, participant, snapshot, seatToken } = store.joinStudent({
          roomCode: String(payload?.roomCode ?? "").trim(),
          seatId: String(payload?.seatId ?? payload?.studentId ?? ""),
          socketId: socket.id,
          deviceId: payload?.deviceId,
          seatToken: payload?.seatToken,
          displayName: payload?.displayName
        });
        socket.data.role = "student";
        socket.data.lessonId = runtime.lesson.id;
        socket.data.studentId = participant.student.id;
        socket.join(studentRoom(runtime.lesson.id));
        socket.emit("server:room_joined", {
          lesson: runtime.lesson,
          activityConfig: runtime.activityConfig,
          student: participant.student,
          state: participant.state,
          paused: Boolean(runtime.lesson.paused)
        });
        if (runtime.lesson.status === "running") {
          socket.emit("server:activity_start", {
            lesson: runtime.lesson,
            activityConfig: runtime.activityConfig,
            state: participant.state,
            paused: Boolean(runtime.lesson.paused)
          });
        }

        io.to(teacherRoom(runtime.lesson.id)).emit("server:student_joined", store.snapshot(runtime.lesson.id));
        emitSnapshot(runtime.lesson.id);
        ackOk(ack, { snapshot, seatToken });
      } catch (error) {
        ackError(socket, ack, error);
      }
    }
  );

  socket.on("student:heartbeat", (_payload: unknown, ack?: Ack) => {
    try {
      const lessonId = socket.data.lessonId as string | undefined;
      const studentId = socket.data.studentId as string | undefined;
      if (!lessonId || !studentId) {
        throw new Error("学生尚未加入课堂");
      }

      const view = store.markStudentOnline(lessonId, studentId, socket.id);
      io.to(teacherRoom(lessonId)).emit("server:student_online", view);
      ackOk(ack, { serverTime: Date.now(), view });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("student:help", (payload: { needsHelp?: boolean }, ack?: Ack) => {
    try {
      const lessonId = socket.data.lessonId as string | undefined;
      const studentId = socket.data.studentId as string | undefined;
      if (!lessonId || !studentId) {
        throw new Error("学生尚未加入课堂");
      }
      const view = store.setHelp(lessonId, studentId, payload?.needsHelp !== false);
      io.to(teacherRoom(lessonId)).emit("server:student_help", view);
      ackOk(ack, { view });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("student:request_sync", (_payload: unknown, ack?: Ack) => {
    try {
      const lessonId = socket.data.lessonId as string | undefined;
      const studentId = socket.data.studentId as string | undefined;
      if (!lessonId || !studentId) {
        throw new Error("学生尚未加入课堂");
      }

      const replay = store.replay(lessonId, studentId);
      const state = replayEventsToState(replay.events, replay.activityConfig, studentId);
      socket.emit("server:sync_state", { ...replay, state });
      ackOk(ack, { replay, state });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  const studentEventNames: Array<OperationEvent["eventType"]> = [
    "state_sync",
    "drag_start",
    "drag_move",
    "drag_end",
    "drop_result",
    "route_step",
    "route_undo",
    "route_clear",
    "route_check",
    "sort_swap",
    "submit"
  ];
  for (const eventName of studentEventNames) {
    socket.on(`student:${eventName}`, async (event: OperationEvent, ack?: Ack) => {
      await handleStudentEvent(socket, event, ack);
    });
  }

  socket.on("disconnect", () => {
    const changedLessonIds = store.markSocketOffline(socket.id);
    for (const lessonId of changedLessonIds) {
      io.to(teacherRoom(lessonId)).emit("server:student_offline", store.snapshot(lessonId));
      emitSnapshot(lessonId);
    }
  });
});

setInterval(() => {
  const staleLessons = store.markStaleOffline(15_000);
  for (const lessonId of staleLessons) {
    io.to(teacherRoom(lessonId)).emit("server:student_offline", store.snapshot(lessonId));
    emitSnapshot(lessonId);
  }
}, 5_000);

async function boot() {
  try {
    await initSchema();
  } catch (error) {
    console.error("[db] 建表失败（不影响内存课堂，但历史课堂会缺失）", error);
  }
  await store.load();
  httpServer.listen(port, () => {
    console.log(`Smart classroom API listening on http://localhost:${port}`);
  });
}

void boot();

type Ack = (payload: unknown) => void;

async function handleStudentEvent(socket: Socket, event: OperationEvent, ack?: Ack) {
  try {
    const lessonId = socket.data.lessonId as string | undefined;
    const studentId = socket.data.studentId as string | undefined;
    if (!lessonId || !studentId) {
      throw new Error("学生尚未加入课堂");
    }

    const normalizedEvent: OperationEvent = {
      ...event,
      lessonId,
      studentId
    } as OperationEvent;
    const { view, event: savedEvent } = await store.applyStudentEvent(normalizedEvent, socket.id);
    io.to(teacherRoom(lessonId)).emit("server:student_event", savedEvent);
    io.to(teacherRoom(lessonId)).emit("server:student_state_update", view);
    ackOk(ack, { view });
  } catch (error) {
    ackError(socket, ack, error);
  }
}

/** 把课堂写进历史表：建课时先记一条，下课时补全成绩 */
async function persistLesson(lessonId: string) {
  try {
    const summary = store.lessonSummary(lessonId);
    await saveLessonRecord({
      id: lessonId,
      roomCode: summary.roomCode,
      teacherId: summary.meta.ownerId ?? null,
      teacherName: summary.meta.ownerName ?? null,
      className: summary.meta.className ?? null,
      title: summary.title,
      status: summary.status,
      activityTitles: summary.activityTitles,
      seatCount: summary.seatCount,
      onlineCount: summary.onlineCount,
      avgScore: summary.avgScore,
      summary: summary.summary,
      startedAt: summary.startedAt,
      endedAt: summary.endedAt
    });
  } catch (error) {
    console.error("[history] 写入课堂记录失败", error);
  }
}

function broadcastActivityStart(lessonId: string) {
  const snapshot = store.snapshot(lessonId);
  io.to(studentRoom(lessonId)).emit("server:activity_start", {
    lesson: snapshot.lesson,
    activityConfig: snapshot.activityConfig,
    paused: Boolean(snapshot.lesson.paused)
  });
  emitSnapshot(lessonId);
}

function emitSnapshot(lessonId: string) {
  io.to(teacherRoom(lessonId)).emit("server:lesson_snapshot", store.snapshot(lessonId));
}

function teacherRoom(lessonId: string) {
  return `lesson:${lessonId}:teachers`;
}

function studentRoom(lessonId: string) {
  return `lesson:${lessonId}:students`;
}

function ackOk(ack: Ack | undefined, payload: Record<string, unknown>) {
  ack?.({ ok: true, ...payload });
}

function ackError(socket: { emit: (event: string, payload: unknown) => void }, ack: Ack | undefined, error: unknown) {
  const message = getErrorMessage(error);
  ack?.({ ok: false, error: message });
  socket.emit("server:error", { message });
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isAllowedOrigin(origin: string | undefined) {
  if (!origin) {
    return true;
  }

  if (clientOrigins.includes("*") || clientOrigins.includes(origin)) {
    return true;
  }

  try {
    const url = new URL(origin);
    return ["localhost", "127.0.0.1"].includes(url.hostname) && ["5173", "5174", "4173", "4174"].includes(url.port);
  } catch {
    return false;
  }
}

function replayEventsToState(
  events: OperationEvent[],
  activityConfig: import("@smart-classroom/shared-types").ActivityConfig,
  studentId: string
): StudentGameState {
  return replayEvents(activityConfig, events, studentId);
}

export type { SeatInfo };
