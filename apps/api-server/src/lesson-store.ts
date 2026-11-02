import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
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
  type SeatInfo,
  type Student,
  type StudentActivityResult,
  type StudentGameState,
  type StudentId,
  type StudentRealtimeView
} from "@smart-classroom/shared-types";

/** 固定 16 个座位，与教师端 16 宫格一致 */
export const SEAT_COUNT = 16;
/** 每个学生保留的最近事件条数（用于回放，防止内存/快照无限增长） */
const MAX_EVENTS_PER_STUDENT = 600;
/** 已结束课堂保留多少堂（摘要，不含事件） */
const MAX_HISTORY = 50;

export interface QueuedActivity {
  id: string;
  title: string;
  config: ActivityConfig;
}

export interface CreateLessonInput {
  title?: string;
  /** 16 个座位姓名，缺省用内置演示名单 */
  seatNames?: string[];
  /** 一节课的环节队列，缺省用水果蔬菜分类 */
  activities?: QueuedActivity[];
  /** 归属：哪个老师、哪个班（用于历史课堂） */
  ownerId?: string;
  ownerName?: string;
  className?: string;
}

interface ParticipantRuntime {
  student: Student;
  online: boolean;
  socketId: string | null;
  deviceId?: string;
  /** 座位令牌：一台平板认一个座位，防止别的平板顶替 */
  seatToken: string;
  joinedAt: number;
  lastActiveAt: number;
  state: StudentGameState | null;
  events: OperationEvent[];
  result: StudentActivityResult | null;
  /** 按环节保存的结果（activityId → result） */
  results: Record<string, StudentActivityResult>;
  lastEvent: OperationEvent | null;
  needsHelp: boolean;
}

interface LessonMeta {
  ownerId?: string;
  ownerName?: string;
  className?: string;
}

interface LessonRuntime {
  lesson: Lesson;
  meta: LessonMeta;
  teacherToken: string;
  seats: Student[];
  activities: QueuedActivity[];
  currentIndex: number;
  activityConfig: ActivityConfig;
  students: Map<StudentId, ParticipantRuntime>;
}

interface PersistedLesson {
  lesson: Lesson;
  meta?: LessonMeta;
  teacherToken: string;
  seats: Student[];
  activities: QueuedActivity[];
  currentIndex: number;
  activityConfig: ActivityConfig;
  students: Array<Omit<ParticipantRuntime, "socketId"> & { socketId: null }>;
}

interface HistoryEntry {
  lesson: Lesson;
  seats: Student[];
  summary: Array<{
    studentId: StudentId;
    displayName: string;
    correctCount: number;
    wrongCount: number;
    totalCount: number;
    score: number;
  }>;
}

export class LessonStore {
  private lessons = new Map<LessonId, LessonRuntime>();
  private roomIndex = new Map<RoomCode, LessonId>();
  private history: HistoryEntry[] = [];
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dataFile: string,
    private readonly stateFile = path.resolve(path.dirname(dataFile), "lesson-state.json")
  ) {}

  // ---------------------------------------------------------------- 启动恢复

  async load() {
    try {
      const raw = await readFile(this.stateFile, "utf8");
      const data = JSON.parse(raw) as { lessons?: PersistedLesson[]; history?: HistoryEntry[] };
      for (const item of data.lessons ?? []) {
        if (!item?.lesson?.id || item.lesson.status === "ended") {
          continue;
        }
        const students = new Map<StudentId, ParticipantRuntime>();
        for (const student of item.students ?? []) {
          students.set(student.student.id, {
            ...student,
            // 进程重启后所有 socket 都断了，先标记离线，等学生端自动重连
            online: false,
            socketId: null,
            results: student.results ?? {}
          });
        }
        this.lessons.set(item.lesson.id, {
          lesson: item.lesson,
          meta: item.meta ?? {},
          teacherToken: item.teacherToken,
          seats: item.seats,
          activities: item.activities,
          currentIndex: item.currentIndex,
          activityConfig: item.activityConfig,
          students
        });
        this.roomIndex.set(item.lesson.roomCode, item.lesson.id);
      }
      this.history = data.history ?? [];
      if (this.lessons.size) {
        console.log(`[LessonStore] 已恢复 ${this.lessons.size} 堂未结束的课堂`);
      }
    } catch {
      // 首次启动没有快照文件，正常
    }
  }

  // ---------------------------------------------------------------- 课堂生命周期

  createLesson(input: CreateLessonInput = {}) {
    const lessonId = `lesson_${randomUUID()}`;
    const roomCode = this.createRoomCode();
    const activities: QueuedActivity[] = normalizeActivities(input.activities);
    const seats = buildSeats(input.seatNames);
    const lesson: Lesson = {
      id: lessonId,
      roomCode,
      title: input.title?.trim() || activities[0].title,
      status: "waiting",
      currentActivityId: activities[0].config.activityId,
      startedAt: Date.now(),
      paused: false,
      activityIndex: 0,
      activityCount: activities.length,
      activityTitles: activities.map((activity) => activity.title)
    };

    const runtime: LessonRuntime = {
      lesson,
      meta: {
        ownerId: input.ownerId,
        ownerName: input.ownerName,
        className: input.className
      },
      teacherToken: newToken(),
      seats,
      activities,
      currentIndex: 0,
      activityConfig: activities[0].config,
      students: new Map()
    };

    this.lessons.set(lessonId, runtime);
    this.roomIndex.set(roomCode, lessonId);
    this.persist();
    return { snapshot: this.snapshot(lessonId), teacherToken: runtime.teacherToken };
  }

  findByRoomCode(roomCode: RoomCode) {
    const lessonId = this.roomIndex.get(roomCode);
    return lessonId ? this.lessons.get(lessonId) ?? null : null;
  }

  getRuntime(lessonId: LessonId) {
    return this.lessons.get(lessonId) ?? null;
  }

  /** 学生端输入课堂码后拉座位表 */
  listSeats(roomCode: RoomCode): { lesson: Lesson; seats: SeatInfo[] } {
    const runtime = this.findByRoomCode(roomCode);
    if (!runtime) {
      throw new Error("课堂码无效或已过期");
    }
    return {
      lesson: runtime.lesson,
      seats: runtime.seats.map((seat) => {
        const participant = runtime.students.get(seat.id);
        return {
          seatId: seat.id,
          displayName: participant?.student.displayName ?? seat.displayName,
          joined: Boolean(participant),
          online: Boolean(participant?.online),
          needsHelp: Boolean(participant?.needsHelp)
        };
      })
    };
  }

  joinStudent({
    roomCode,
    seatId,
    socketId,
    deviceId,
    seatToken,
    displayName
  }: {
    roomCode: RoomCode;
    seatId: StudentId;
    socketId: string;
    deviceId?: string;
    seatToken?: string;
    displayName?: string;
  }) {
    const runtime = this.findByRoomCode(roomCode);
    if (!runtime) {
      throw new Error("课堂码无效或已过期");
    }
    if (runtime.lesson.status === "ended") {
      throw new Error("这堂课已经结束了");
    }

    const seat = runtime.seats.find((candidate) => candidate.id === seatId);
    if (!seat) {
      throw new Error("座位不存在，请重新选择");
    }

    const existing = runtime.students.get(seatId);
    // 座位上已经绑定了平板令牌：只有同一台平板（带对令牌）才能重新进来，别的平板一律拒绝
    if (existing && existing.seatToken && existing.seatToken !== (seatToken ?? "")) {
      throw new Error(
        `「${existing.student.displayName}」已经有小朋友在用啦，请选自己的名字；如果换了平板，请老师点一下"释放座位"`
      );
    }

    const now = Date.now();
    const state =
      existing?.state ??
      (runtime.lesson.status === "running"
        ? createInitialState(runtime.activityConfig, seat.id, now)
        : null);

    const participant: ParticipantRuntime = {
      student: {
        ...seat,
        displayName: displayName?.trim().slice(0, 20) || existing?.student.displayName || seat.displayName
      },
      online: true,
      socketId,
      deviceId,
      seatToken: existing?.seatToken ?? seatToken ?? newToken(),
      joinedAt: existing?.joinedAt ?? now,
      lastActiveAt: now,
      state,
      events: existing?.events ?? [],
      result: existing?.result ?? null,
      results: existing?.results ?? {},
      lastEvent: existing?.lastEvent ?? null,
      needsHelp: false
    };

    runtime.students.set(seat.id, participant);
    this.persist();

    return {
      runtime,
      participant,
      snapshot: this.snapshot(runtime.lesson.id),
      seatToken: participant.seatToken
    };
  }

  startActivity(lessonId: LessonId, token: string, config?: ActivityConfig, title?: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    const activity = config ?? runtime.activityConfig;
    runtime.activityConfig = activity;
    runtime.lesson = {
      ...runtime.lesson,
      title: title?.trim() || runtime.lesson.title,
      status: "running",
      currentActivityId: activity.activityId,
      startedAt: runtime.lesson.startedAt ?? Date.now(),
      paused: false
    };

    const now = Date.now();
    for (const participant of runtime.students.values()) {
      if (!participant.state || participant.state.activityId !== activity.activityId) {
        participant.state = createInitialState(activity, participant.student.id, now);
        participant.lastEvent = null;
        participant.needsHelp = false;
      }
    }

    this.persist();
    return this.snapshot(lessonId);
  }

  /** 切到下一个环节：重置所有人的画面，保留历史事件用于分环节回放 */
  nextActivity(lessonId: LessonId, token: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    const nextIndex = runtime.currentIndex + 1;
    if (nextIndex >= runtime.activities.length) {
      throw new Error("已经是最后一个环节了");
    }
    return this.applyActivity(runtime, nextIndex);
  }

  gotoActivity(lessonId: LessonId, token: string, index: number) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    if (index < 0 || index >= runtime.activities.length) {
      throw new Error("环节不存在");
    }
    return this.applyActivity(runtime, index);
  }

  private applyActivity(runtime: LessonRuntime, index: number) {
    const activity = runtime.activities[index];
    runtime.currentIndex = index;
    runtime.activityConfig = activity.config;
    const now = Date.now();
    runtime.lesson = {
      ...runtime.lesson,
      status: "running",
      currentActivityId: activity.config.activityId,
      activityIndex: index,
      activityCount: runtime.activities.length,
      paused: false
    };

    for (const participant of runtime.students.values()) {
      participant.state = createInitialState(activity.config, participant.student.id, now);
      participant.lastEvent = null;
      participant.needsHelp = false;
      participant.result = participant.results[activity.config.activityId] ?? null;
    }

    this.persist();
    return this.snapshot(runtime.lesson.id);
  }

  /** 教师释放座位：孩子换了平板或平板死机时，让这个座位可以被重新选择 */
  releaseSeat(lessonId: LessonId, seatId: StudentId, token: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    const participant = runtime.students.get(seatId);
    if (participant) {
      participant.seatToken = "";
      participant.socketId = null;
      participant.online = false;
    }
    this.persist();
    return this.snapshot(lessonId);
  }

  setPaused(lessonId: LessonId, token: string, paused: boolean) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    runtime.lesson = { ...runtime.lesson, paused };
    this.persist();
    return this.snapshot(lessonId);
  }

  resetStudent(lessonId: LessonId, studentId: StudentId, token: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("这个座位还没有小朋友加入");
    }

    participant.state = createInitialState(runtime.activityConfig, studentId);
    participant.events = participant.events.filter(
      (event) => event.activityId !== runtime.activityConfig.activityId
    );
    participant.result = null;
    participant.lastEvent = null;
    participant.needsHelp = false;
    this.persist();
    return this.snapshot(lessonId);
  }

  resetAll(lessonId: LessonId, token: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    for (const participant of runtime.students.values()) {
      participant.state = createInitialState(runtime.activityConfig, participant.student.id);
      participant.events = participant.events.filter(
        (event) => event.activityId !== runtime.activityConfig.activityId
      );
      participant.result = null;
      participant.lastEvent = null;
      participant.needsHelp = false;
    }
    this.persist();
    return this.snapshot(lessonId);
  }

  /** 课堂汇总：写历史课堂表用（座位数/在线数/平均分/每生成绩） */
  lessonSummary(lessonId: LessonId) {
    const runtime = this.requireRuntime(lessonId);
    const participants = [...runtime.students.values()];
    const finished = participants.filter((participant) => participant.result);
    const avgScore = finished.length
      ? Math.round(finished.reduce((sum, participant) => sum + (participant.result?.score ?? 0), 0) / finished.length)
      : 0;

    return {
      meta: runtime.meta,
      roomCode: runtime.lesson.roomCode,
      title: runtime.lesson.title,
      status: runtime.lesson.status,
      activityTitles: runtime.activities.map((activity) => activity.title),
      seatCount: runtime.seats.length,
      onlineCount: participants.filter((participant) => participant.online).length,
      avgScore,
      startedAt: runtime.lesson.startedAt ?? null,
      endedAt: runtime.lesson.endedAt ?? null,
      summary: runtime.seats.map((seat) => {
        const participant = runtime.students.get(seat.id);
        return {
          seatId: seat.id,
          displayName: participant?.student.displayName ?? seat.displayName,
          correctCount: participant?.state?.correctCount ?? 0,
          wrongCount: participant?.state?.wrongCount ?? 0,
          totalCount: participant?.state?.totalCount ?? 0,
          score: participant?.result?.score ?? 0,
          joined: Boolean(participant),
          finished: Boolean(participant?.result),
          details: participant?.result?.details ?? []
        };
      })
    };
  }

  endLesson(lessonId: LessonId, token: string) {
    const runtime = this.requireRuntime(lessonId);
    this.assertTeacher(runtime, token);
    const endedAt = Date.now();
    runtime.lesson = { ...runtime.lesson, status: "ended", endedAt, paused: false };

    for (const participant of runtime.students.values()) {
      if (participant.state) {
        const result = calculateResult(participant.state, runtime.lesson.id, endedAt, runtime.activityConfig);
        participant.result = result;
        participant.results[runtime.activityConfig.activityId] = result;
      }
    }

    const snapshot = this.snapshot(lessonId);
    this.archive(runtime);
    // 保留已结束的课堂对象，方便老师下课后立即导出结果；只保留最近 5 堂，避免内存累积
    this.cleanupEnded();
    this.persist();
    return snapshot;
  }

  private cleanupEnded() {
    const ended = [...this.lessons.values()].filter((runtime) => runtime.lesson.status === "ended");
    if (ended.length <= 5) {
      return;
    }
    ended
      .sort((left, right) => (left.lesson.endedAt ?? 0) - (right.lesson.endedAt ?? 0))
      .slice(0, ended.length - 5)
      .forEach((runtime) => {
        this.lessons.delete(runtime.lesson.id);
        this.roomIndex.delete(runtime.lesson.roomCode);
      });
  }

  // ---------------------------------------------------------------- 学生事件

  async applyStudentEvent(event: OperationEvent, socketId?: string) {
    const runtime = this.requireRuntime(event.lessonId);
    const participant = runtime.students.get(event.studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }
    if (socketId && participant.socketId && participant.socketId !== socketId) {
      throw new Error("这个座位已经在另一台平板上重新进入了课堂");
    }
    if (runtime.lesson.paused) {
      throw new Error("老师暂停了课堂，先等等哦");
    }

    const state =
      participant.state ??
      createInitialState(runtime.activityConfig, event.studentId, event.timestamp);
    const normalizedEvent = this.normalizeEvent(runtime.activityConfig, event);
    participant.state = applyOperationEvent(state, normalizedEvent, runtime.activityConfig);
    participant.events.push(normalizedEvent);
    if (participant.events.length > MAX_EVENTS_PER_STUDENT) {
      participant.events.splice(0, participant.events.length - MAX_EVENTS_PER_STUDENT);
    }
    participant.lastEvent = normalizedEvent;
    participant.lastActiveAt = Date.now();
    participant.online = true;
    participant.needsHelp = false;

    if (normalizedEvent.eventType === "submit") {
      participant.result = calculateResult(
        participant.state,
        runtime.lesson.id,
        normalizedEvent.timestamp,
        runtime.activityConfig
      );
      participant.results[runtime.activityConfig.activityId] = participant.result;
    }

    await this.persistEvent(normalizedEvent);
    this.persist();
    return {
      snapshot: this.snapshot(runtime.lesson.id),
      view: this.getStudentView(participant),
      event: normalizedEvent
    };
  }

  setHelp(lessonId: LessonId, studentId: StudentId, needsHelp: boolean) {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }
    participant.needsHelp = needsHelp;
    participant.lastActiveAt = Date.now();
    this.persist();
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
    return [...new Set(changed)];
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

  // ---------------------------------------------------------------- 查询与回放

  snapshot(lessonId: LessonId): LessonSnapshot {
    const runtime = this.requireRuntime(lessonId);
    return {
      lesson: runtime.lesson,
      activityConfig: runtime.activityConfig,
      students: this.getStudentViews(runtime)
    };
  }

  replay(lessonId: LessonId, studentId: StudentId): ReplayPayload {
    const runtime = this.requireRuntime(lessonId);
    const participant = runtime.students.get(studentId);
    if (!participant) {
      throw new Error("学生不在课堂中");
    }

    const activityId = runtime.activityConfig.activityId;
    const events = participant.events.filter((event) => event.activityId === activityId);
    const replayedState = replayEvents(runtime.activityConfig, events, studentId);
    const result = participant.result ?? calculateResult(replayedState, lessonId, Date.now(), runtime.activityConfig);
    return {
      lesson: runtime.lesson,
      activityConfig: runtime.activityConfig,
      student: participant.student,
      events,
      result
    };
  }

  historyList() {
    return this.history.map((entry) => ({
      lessonId: entry.lesson.id,
      title: entry.lesson.title,
      roomCode: entry.lesson.roomCode,
      startedAt: entry.lesson.startedAt,
      endedAt: entry.lesson.endedAt,
      activityTitles: entry.lesson.activityTitles ?? [],
      studentCount: entry.summary.length
    }));
  }

  // ---------------------------------------------------------------- 内部

  private archive(runtime: LessonRuntime) {
    const summary = [...runtime.students.values()].map((participant) => ({
      studentId: participant.student.id,
      displayName: participant.student.displayName,
      correctCount: participant.state?.correctCount ?? 0,
      wrongCount: participant.state?.wrongCount ?? 0,
      totalCount: participant.state?.totalCount ?? 0,
      score: participant.result?.score ?? 0
    }));
    this.history.unshift({ lesson: runtime.lesson, seats: runtime.seats, summary });
    if (this.history.length > MAX_HISTORY) {
      this.history.length = MAX_HISTORY;
    }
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
      `${JSON.stringify({ ...event, serverTimestamp: Date.now() })}\n`,
      "utf8"
    );
  }

  /** 快照写盘：合并 300ms 内的多次变更，用临时文件 + rename 保证原子性 */
  private persist() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.writeState();
    }, 300);
  }

  private async writeState() {
    const lessons: PersistedLesson[] = [...this.lessons.values()].map((runtime) => ({
      lesson: runtime.lesson,
      meta: runtime.meta,
      teacherToken: runtime.teacherToken,
      seats: runtime.seats,
      activities: runtime.activities,
      currentIndex: runtime.currentIndex,
      activityConfig: runtime.activityConfig,
      students: [...runtime.students.values()].map((participant) => ({
        ...participant,
        socketId: null
      }))
    }));

    try {
      await mkdir(path.dirname(this.stateFile), { recursive: true });
      const temporary = `${this.stateFile}.tmp`;
      await writeFile(temporary, JSON.stringify({ lessons, history: this.history }), "utf8");
      await rename(temporary, this.stateFile);
    } catch (error) {
      console.error("[LessonStore] 快照写入失败", error);
    }
  }

  private getStudentViews(runtime: LessonRuntime): StudentRealtimeView[] {
    return runtime.seats.map((seat) => {
      const participant = runtime.students.get(seat.id);
      return participant ? this.getStudentView(participant) : emptyStudentView(seat);
    });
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
      lastEvent: participant.lastEvent,
      needsHelp: participant.needsHelp
    };
  }

  private assertTeacher(runtime: LessonRuntime, token: string) {
    if (!token || token !== runtime.teacherToken) {
      throw new Error("没有权限操作这堂课（请重新进入教师端）");
    }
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

function newToken() {
  return randomBytes(16).toString("hex");
}


/** 环节队列归一化：允许前端传 {id,title,config} 或者直接传 ActivityConfig，坏数据一律丢弃 */
function normalizeActivities(input?: QueuedActivity[]): QueuedActivity[] {
  const fallback: QueuedActivity[] = [
    {
      id: DEFAULT_CLASSIFY_ACTIVITY.activityId,
      title: DEFAULT_CLASSIFY_ACTIVITY.title,
      config: DEFAULT_CLASSIFY_ACTIVITY
    }
  ];
  if (!input?.length) {
    return fallback;
  }

  const normalized = input
    .map((item, index) => {
      const candidate = item as unknown as Partial<QueuedActivity> & Partial<ActivityConfig>;
      const config = (candidate.config ?? candidate) as ActivityConfig | undefined;
      if (!config || typeof config.type !== "string") {
        return null;
      }
      return {
        id: candidate.id ?? config.activityId ?? `activity_${index}`,
        title: candidate.title ?? config.title ?? `第 ${index + 1} 环节`,
        config
      } satisfies QueuedActivity;
    })
    .filter((item): item is QueuedActivity => Boolean(item));

  return normalized.length ? normalized : fallback;
}

function buildSeats(names?: string[]): Student[] {
  const cleaned = (names ?? []).map((name) => (name ?? "").trim());
  return Array.from({ length: SEAT_COUNT }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    const fallback = DEMO_STUDENTS[index];
    const custom = cleaned[index];
    return {
      id: `student_${number}`,
      displayName: custom && custom.length ? custom.slice(0, 20) : fallback?.displayName ?? `小朋友 ${index + 1}`,
      studentNo: number
    };
  });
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
    lastEvent: null,
    needsHelp: false
  };
}
