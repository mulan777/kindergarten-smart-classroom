import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server, type Socket } from "socket.io";
import { replayEvents } from "@smart-classroom/game-engine";
import { LessonStore } from "./lesson-store";
import type { ActivityConfig, OperationEvent, StudentGameState } from "@smart-classroom/shared-types";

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
  response.header("Access-Control-Allow-Headers", "Content-Type");
  response.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (request.method === "OPTIONS") {
    response.sendStatus(204);
    return;
  }
  next();
});

app.get("/health", (_request, response) => {
  response.json({ ok: true, service: "smart-classroom-api" });
});

app.get("/lessons/by-code/:roomCode", (request, response) => {
  const runtime = store.findByRoomCode(request.params.roomCode);
  if (!runtime) {
    response.status(404).json({ ok: false, error: "课堂不存在" });
    return;
  }

  response.json({ ok: true, snapshot: store.snapshot(runtime.lesson.id) });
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

io.on("connection", (socket) => {
  socket.on("teacher:create_lesson", (payload: { title?: string }, ack?: Ack) => {
    try {
      const snapshot = store.createLesson(payload?.title);
      socket.data.role = "teacher";
      socket.data.lessonId = snapshot.lesson.id;
      socket.join(teacherRoom(snapshot.lesson.id));
      ackOk(ack, { snapshot });
      socket.emit("server:lesson_snapshot", snapshot);
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:join_lesson", (payload: { lessonId?: string; roomCode?: string }, ack?: Ack) => {
    try {
      const runtime = payload.lessonId
        ? store.getRuntime(payload.lessonId)
        : payload.roomCode
          ? store.findByRoomCode(payload.roomCode)
          : null;
      if (!runtime) {
        throw new Error("课堂不存在");
      }

      socket.data.role = "teacher";
      socket.data.lessonId = runtime.lesson.id;
      socket.join(teacherRoom(runtime.lesson.id));
      const snapshot = store.snapshot(runtime.lesson.id);
      ackOk(ack, { snapshot });
      socket.emit("server:lesson_snapshot", snapshot);
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:start_activity", (payload: { lessonId: string; title?: string; activityConfig?: ActivityConfig }, ack?: Ack) => {
    try {
      const snapshot = store.startActivity(payload.lessonId, payload.activityConfig, payload.title);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_start", {
        lesson: snapshot.lesson,
        activityConfig: snapshot.activityConfig
      });
      emitSnapshot(snapshot.lesson.id);
      ackOk(ack, { snapshot });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:reset_student", (payload: { lessonId: string; studentId: string }, ack?: Ack) => {
    try {
      const snapshot = store.resetStudent(payload.lessonId, payload.studentId);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_reset", {
        studentId: payload.studentId,
        snapshot
      });
      emitSnapshot(payload.lessonId);
      ackOk(ack, { snapshot });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:reset_all", (payload: { lessonId: string }, ack?: Ack) => {
    try {
      const snapshot = store.resetAll(payload.lessonId);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_reset", { snapshot });
      emitSnapshot(payload.lessonId);
      ackOk(ack, { snapshot });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:end_lesson", (payload: { lessonId: string }, ack?: Ack) => {
    try {
      const snapshot = store.endLesson(payload.lessonId);
      io.to(studentRoom(payload.lessonId)).emit("server:activity_end", snapshot);
      io.to(teacherRoom(payload.lessonId)).emit("server:lesson_summary", snapshot);
      emitSnapshot(payload.lessonId);
      ackOk(ack, { snapshot });
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on("teacher:request_student_snapshot", (payload: { lessonId: string; studentId: string }, ack?: Ack) => {
    try {
      const replay = store.replay(payload.lessonId, payload.studentId);
      ackOk(ack, { replay });
      socket.emit("server:student_snapshot", replay);
    } catch (error) {
      ackError(socket, ack, error);
    }
  });

  socket.on(
    "student:join_room",
    (
      payload: {
        roomCode: string;
        studentId: string;
        displayName?: string;
        deviceId?: string;
      },
      ack?: Ack
    ) => {
      try {
        const { runtime, participant, snapshot } = store.joinStudent({
          ...payload,
          socketId: socket.id
        });
        socket.data.role = "student";
        socket.data.lessonId = runtime.lesson.id;
        socket.data.studentId = participant.student.id;
        socket.join(studentRoom(runtime.lesson.id));
        socket.emit("server:room_joined", {
          lesson: runtime.lesson,
          activityConfig: runtime.activityConfig,
          student: participant.student,
          state: participant.state
        });
        if (runtime.lesson.status === "running") {
          socket.emit("server:activity_start", {
            lesson: runtime.lesson,
            activityConfig: runtime.activityConfig,
            state: participant.state
          });
        }

        io.to(teacherRoom(runtime.lesson.id)).emit("server:student_joined", store.snapshot(runtime.lesson.id));
        emitSnapshot(runtime.lesson.id);
        ackOk(ack, { snapshot });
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

  socket.on("student:state_sync", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:drag_start", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:drag_move", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:drag_end", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:drop_result", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:route_step", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:route_undo", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:route_clear", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:route_check", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });
  socket.on("student:submit", async (event: OperationEvent, ack?: Ack) => {
    await handleStudentEvent(socket, event, ack);
  });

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

httpServer.listen(port, () => {
  console.log(`Smart classroom API listening on http://localhost:${port}`);
});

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
    const { view, event: savedEvent } = await store.applyStudentEvent(normalizedEvent);
    io.to(teacherRoom(lessonId)).emit("server:student_event", savedEvent);
    io.to(teacherRoom(lessonId)).emit("server:student_state_update", view);
    ackOk(ack, { view });
  } catch (error) {
    ackError(socket, ack, error);
  }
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

  if (clientOrigins.includes(origin)) {
    return true;
  }

  try {
    const url = new URL(origin);
    return ["localhost", "127.0.0.1"].includes(url.hostname) && ["5173", "5174"].includes(url.port);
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
