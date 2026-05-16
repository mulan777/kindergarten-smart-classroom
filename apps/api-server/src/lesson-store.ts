import { appendFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  applyOperationEvent,
  calculateProgress,
  calculateResult,
  createInitialState,
  replayEvents
} from "@smart-classroom/game-engine";
import {
  DEFAULT_CLASSIFY_ACTIVITY,
  DEMO_STUDENTS,
  type ActivityConfig,
  type Lesson,
  type LessonId,
  type LessonSnapshot,
  type OperationEvent,
  type ReplayPayload,
  type RoomCode,
  type Student,
  type StudentActivityResult,
  type StudentGameState,
  type StudentId,
  type StudentRealtimeView
} from "@smart-classroom/shared-types";

interface ParticipantRuntime {
  student: Student;
  online: boolean;
  socketId: string | null;
  deviceId?: string;
  joinedAt: number;
  lastActiveAt: number;
  state: StudentGameState | null;
  events: OperationEvent[];
  result: StudentActivityResult | null;
  lastEvent: OperationEvent | null;
}

interface LessonRuntime {
  lesson: Lesson;
  activityConfig: ActivityConfig;
  students: Map<StudentId, ParticipantRuntime>;
}

export class LessonStore {
  private lessons = new Map<LessonId, LessonRuntime>();
  private roomIndex = new Map<RoomCode, LessonId>();

  constructor(private readonly dataFile: string) {}

  createLesson(title = "水果蔬菜分类活动"): LessonSnapshot {
    const lessonId = `lesson_${randomUUID()}`;
    const roomCode = this.createRoomCode();
    const lesson: Lesson = {
      id: lessonId,
      roomCode,
      title,
      status: "waiting",
      currentActivityId: DEFAULT_CLASSIFY_ACTIVITY.activityId,
      startedAt: Date.now()
    };

    const runtime: LessonRuntime = {
      lesson,
      activityConfig: DEFAULT_CLASSIFY_ACTIVITY,
      students: new Map()
    };

    this.lessons.set(lessonId, runtime);
    this.roomIndex.set(roomCode, lessonId);
    return this.snapshot(lessonId);
  }

  findByRoomCode(roomCode: RoomCode) {
    const lessonId = this.roomIndex.get(roomCode);
    return lessonId ? this.lessons.get(lessonId) ?? null : null;
  }

  getRuntime(lessonId: LessonId) {
    return this.lessons.get(lessonId) ?? null;
  }

  snapshot(lessonId: LessonId): LessonSnapshot {
    const runtime = this.requireRuntime(lessonId);
    return {
      lesson: runtime.lesson,
      activityConfig: runtime.activityConfig,
      students: this.getStudentViews(runtime)
    };
  }

  joinStudent({
    roomCode,
    studentId,
    displayName,
    deviceId,
    socketId
  }: {
    roomCode: RoomCode;
    studentId: StudentId;
    displayName?: string;
    deviceId?: string;
    socketId: string;
  }) {
    const runtime = this.findByRoomCode(roomCode);
    if (!runtime) {
      throw new Error("课堂码无效或已过期");
    }

    const demoStudent = DEMO_STUDENTS.find((student) => student.id === studentId);
    const student: Student = demoStudent ?? {
      id: studentId,
      displayName: displayName || studentId
    };

    const now = Date.now();
    const current = runtime.students.get(student.id);
    const state =
      current?.state ??
      (runtime.lesson.status === "running" ? createInitialState(runtime.activityConfig, student.id, now) : null);

    const participant: ParticipantRuntime = {
      student: {
        ...student,
        displayName: displayName || student.displayName
      },
      online: true,
      socketId,
      deviceId,
      joinedAt: current?.joinedAt ?? now,
      lastActiveAt: now,
      state,
      events: current?.events ?? [],
      result: current?.result ?? null,
      lastEvent: current?.lastEvent ?? null
    };

    runtime.students.set(student.id, participant);
    return {
      runtime,
      participant,
      snapshot: this.snapshot(runtime.lesson.id)
    };
  }

  startActivity(
    lessonId: LessonId,
    activityConfig: ActivityConfig = DEFAULT_CLASSIFY_ACTIVITY,
    title?: string
  ) {
    const runtime = this.requireRuntime(lessonId);
    const now = Date.now();
    runtime.lesson = {
      ...runtime.lesson,
      title: title ?? runtime.lesson.title,
      status: "running",
      currentActivityId: activityConfig.activityId,
      startedAt: runtime.lesson.startedAt ?? now
    };
    runtime.activityConfig = activityConfig;

    for (const participant of runtime.students.values()) {
      if (!participant.state || participant.state.activityId !== activityConfig.activityId) {
        participant.state = createInitialState(activityConfig, participant.student.id, now);
      }
    }

    return this.snapshot(lessonId);
  }

  resetStudent(lessonId: LessonId, studentId: StudentId) {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }

    participant.state = createInitialState(runtime.activityConfig, studentId);
    participant.events = [];
    participant.result = null;
    participant.lastEvent = null;
    return this.snapshot(lessonId);
  }

  resetAll(lessonId: LessonId) {
    const runtime = this.requireRuntime(lessonId);
    for (const participant of runtime.students.values()) {
      participant.state = createInitialState(runtime.activityConfig, participant.student.id);
      participant.events = [];
      participant.result = null;
      participant.lastEvent = null;
    }

    return this.snapshot(lessonId);
  }

  async applyStudentEvent(event: OperationEvent) {
    const runtime = this.requireRuntime(event.lessonId);
    const participant = runtime.students.get(event.studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }

    const state = participant.state ?? createInitialState(runtime.activityConfig, event.studentId, event.timestamp);
    const normalizedEvent = this.normalizeEvent(runtime.activityConfig, event);
    participant.state = applyOperationEvent(state, normalizedEvent, runtime.activityConfig);
    participant.events.push(normalizedEvent);
    participant.lastEvent = normalizedEvent;
    participant.lastActiveAt = Date.now();
    participant.online = true;

    if (normalizedEvent.eventType === "submit") {
      participant.result = calculateResult(participant.state, runtime.lesson.id, normalizedEvent.timestamp);
    }

    await this.persistEvent(normalizedEvent);
    return {
      snapshot: this.snapshot(runtime.lesson.id),
      view: this.getStudentView(participant),
      event: normalizedEvent
    };
  }

  syncStudentState(lessonId: LessonId, studentId: StudentId, state: StudentGameState) {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }

    participant.state = state;
    participant.lastActiveAt = Date.now();
    participant.online = true;
    return this.getStudentView(participant);
  }

  markStudentOnline(lessonId: LessonId, studentId: StudentId, socketId?: string) {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      return null;
    }

    participant.online = true;
    participant.socketId = socketId ?? participant.socketId;
    participant.lastActiveAt = Date.now();
    return this.getStudentView(participant);
  }

  markSocketOffline(socketId: string) {
    const changed: LessonId[] = [];
    for (const runtime of this.lessons.values()) {
      for (const participant of runtime.students.values()) {
        if (participant.socketId === socketId) {
          participant.online = false;
          participant.socketId = null;
          participant.lastActiveAt = Date.now();
          changed.push(runtime.lesson.id);
        }
      }
    }

    return changed;
  }

  markStaleOffline(timeoutMs: number) {
    const now = Date.now();
    const changed = new Set<LessonId>();
    for (const runtime of this.lessons.values()) {
      for (const participant of runtime.students.values()) {
        if (participant.online && now - participant.lastActiveAt > timeoutMs) {
          participant.online = false;
          changed.add(runtime.lesson.id);
        }
      }
    }

    return [...changed];
  }

  endLesson(lessonId: LessonId) {
    const runtime = this.requireRuntime(lessonId);
    const endedAt = Date.now();
    runtime.lesson = {
      ...runtime.lesson,
      status: "ended",
      endedAt
    };

    for (const participant of runtime.students.values()) {
      if (participant.state) {
        participant.result = calculateResult(participant.state, runtime.lesson.id, endedAt);
      }
    }

    return this.snapshot(lessonId);
  }

  replay(lessonId: LessonId, studentId: StudentId): ReplayPayload {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }

    const replayedState = replayEvents(runtime.activityConfig, participant.events, studentId);
    const result = participant.result ?? calculateResult(replayedState, lessonId);
    return {
      lesson: runtime.lesson,
      activityConfig: runtime.activityConfig,
      student: participant.student,
      events: participant.events,
      result
    };
  }

  private normalizeEvent(config: ActivityConfig, event: OperationEvent): OperationEvent {
    if (config.type !== "classify" || event.eventType !== "drop_result") {
      return event;
    }

    const item = config.items.find((candidate) => candidate.id === event.itemId);
    return {
      ...event,
      correct: Boolean(event.targetId && item?.correctTargetId === event.targetId)
    };
  }

  private async persistEvent(event: OperationEvent) {
    const directory = path.dirname(this.dataFile);
    await mkdir(directory, { recursive: true });
    await appendFile(
      this.dataFile,
      `${JSON.stringify({
        ...event,
        serverTimestamp: Date.now()
      })}\n`,
      "utf8"
    );
  }

  private getStudentViews(runtime: LessonRuntime): StudentRealtimeView[] {
    const views = new Map<StudentId, StudentRealtimeView>();
    for (const student of DEMO_STUDENTS) {
      const participant = runtime.students.get(student.id);
      views.set(student.id, participant ? this.getStudentView(participant) : emptyStudentView(student));
    }

    for (const participant of runtime.students.values()) {
      views.set(participant.student.id, this.getStudentView(participant));
    }

    return [...views.values()];
  }

  private getStudentView(participant: ParticipantRuntime): StudentRealtimeView {
    return {
      student: participant.student,
      online: participant.online,
      progress: participant.state ? calculateProgress(participant.state) : 0,
      correctCount: participant.state?.correctCount ?? 0,
      wrongCount: participant.state?.wrongCount ?? 0,
      lastActiveAt: participant.lastActiveAt,
      state: participant.state,
      result: participant.result,
      lastEvent: participant.lastEvent
    };
  }

  private requireRuntime(lessonId: LessonId) {
    const runtime = this.lessons.get(lessonId);
    if (!runtime) {
      throw new Error("课堂不存在");
    }
    return runtime;
  }

  private createRoomCode(): RoomCode {
    let roomCode = "";
    do {
      roomCode = String(Math.floor(100000 + Math.random() * 900000));
    } while (this.roomIndex.has(roomCode));
    return roomCode;
  }
}

function emptyStudentView(student: Student): StudentRealtimeView {
  return {
    student,
    online: false,
    progress: 0,
    correctCount: 0,
    wrongCount: 0,
    lastActiveAt: 0,
    state: null,
    result: null,
    lastEvent: null
  };
}
