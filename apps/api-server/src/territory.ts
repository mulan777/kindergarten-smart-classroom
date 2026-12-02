import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import express from "express";
import type { Server as IOServer, Socket } from "socket.io";
import {
  applyTimerAction,
  archiveCurrent,
  buildReport,
  checkIdle,
  checkInLotterySeat,
  clearAllRecords,
  createLesson,
  defaultKids,
  drawLottery,
  findKid,
  kidIdsOnOtherTablets,
  normalizeLesson,
  plantedOf,
  reduceMatch,
  reportCsv,
  startGame,
  swapLotteryKids,
  tabletView,
  touch,
  type GameNo,
  type Kid,
  type KidAction,
  type LessonStage,
  type LessonState,
  type MatchAction,
  type SideIndex,
  type TabletLockInfo,
  type TeacherMatchAction,
  type TeacherTimerAction
} from "@smart-classroom/territory-core";

type Ack = (payload: unknown) => void;

export interface TerritoryMountOptions {
  dataDir: string;
  audioDir: string;
}

export class TerritoryStore {
  private lesson: LessonState;
  private readonly snapshotFile: string;
  private readonly eventsFile: string;
  private writeChain: Promise<void> = Promise.resolve();
  private lastDemoState: unknown = null;

  constructor(private readonly dataDir: string) {
    this.snapshotFile = path.join(dataDir, "territory-lesson.json");
    this.eventsFile = path.join(dataDir, "territory-events.jsonl");
    this.lesson = createLesson(Date.now());
  }

  async load(): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.snapshotFile)) {
      await this.persistSnapshot();
      return;
    }
    try {
      const raw = await fsp.readFile(this.snapshotFile, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      this.lesson = normalizeLesson(parsed);
      await this.persistSnapshot();
    } catch (err) {
      console.error("[territory] failed to load snapshot, starting fresh:", err);
      this.lesson = createLesson(Date.now());
      await this.persistSnapshot();
    }
  }

  getLesson(): LessonState {
    return this.lesson;
  }

  getDemoState(): unknown {
    return this.lastDemoState;
  }

  setDemoState(state: unknown): void {
    this.lastDemoState = state;
  }

  getTabletView(tablet: number) {
    return tabletView(this.lesson, tablet, Date.now());
  }

  setStage(stage: LessonStage): LessonState {
    const now = Date.now();
    if (stage !== "game1" && stage !== "game2") {
      if (
        stage === "review1" ||
        stage === "review2" ||
        stage === "review" ||
        stage === "lottery" ||
        stage === "finale" ||
        stage === "ended"
      ) {
        archiveCurrent(this.lesson);
      }
      if (this.lesson.timer.status === "running") {
        this.lesson.timer = applyTimerAction(this.lesson.timer, { type: "pause" }, now);
      }
      this.lesson.timer.curtain = "none";
    }
    this.lesson.stage = stage;
    if (stage === "review1") {
      this.lesson.reviewFocus = this.pickDefaultReviewFocus(1);
    } else if (stage === "review2") {
      this.lesson.reviewFocus = this.pickDefaultReviewFocus(2);
    } else if (stage === "review" && !this.lesson.reviewFocus) {
      this.lesson.reviewFocus = this.pickDefaultReviewFocus();
    }
    touch(this.lesson, now);
    this.logEvent("teacher", "set_stage", { stage });
    void this.persistSnapshot();
    return this.lesson;
  }

  applyTimer(action: TeacherTimerAction): LessonState {
    const now = Date.now();
    this.lesson.timer = applyTimerAction(this.lesson.timer, action, now);
    if (action.type === "timeup_curtain") {
      archiveCurrent(this.lesson);
    }
    touch(this.lesson, now);
    this.logEvent("teacher", "timer_action", { action, timer: this.lesson.timer });
    void this.persistSnapshot();
    return this.lesson;
  }

  /** 每秒巡检：倒计时自然归零时自动锁屏收平板并归档本局记录 */
  tickTimer(): boolean {
    const t = this.lesson.timer;
    if (t.status !== "running" || t.endsAt == null) return false;
    const now = Date.now();
    if (now < t.endsAt) return false;
    this.lesson.timer = applyTimerAction(t, { type: "timeup_curtain" }, now);
    archiveCurrent(this.lesson);
    touch(this.lesson, now);
    this.logEvent("system", "timer_timeup", { stage: this.lesson.stage });
    void this.persistSnapshot();
    return true;
  }

  updateSettings(patch: { kids?: Kid[]; pegsPerSide?: number; tabletCount?: number; timerSec?: number }): LessonState {
    const now = Date.now();
    if (Array.isArray(patch.kids) && patch.kids.length >= 2) {
      this.lesson.kids = patch.kids.slice(0, 24).map((k, idx) => ({
        id: String(k.id || `kid_${String(idx + 1).padStart(2, "0")}`),
        name: String(k.name || `小朋友${idx + 1}`).trim().slice(0, 12) || `小朋友${idx + 1}`,
        animal: String(k.animal || "🐰"),
        animalName: String(k.animalName || "小兔"),
        color: String(k.color || "#ffd6e0"),
        present: k.present !== false
      }));
    }
    if (typeof patch.pegsPerSide === "number" && (patch.pegsPerSide === 10 || patch.pegsPerSide === 20)) {
      this.lesson.pegsPerSide = patch.pegsPerSide;
    }
    if (typeof patch.tabletCount === "number" && patch.tabletCount >= 1 && patch.tabletCount <= 12) {
      this.lesson.tabletCount = Math.round(patch.tabletCount);
    }
    if (typeof patch.timerSec === "number" && patch.timerSec >= 60 && patch.timerSec <= 1800) {
      this.lesson.timer = applyTimerAction(this.lesson.timer, { type: "set_duration", durationSec: patch.timerSec }, now);
    }
    touch(this.lesson, now);
    this.logEvent("teacher", "update_settings", {
      pegsPerSide: this.lesson.pegsPerSide,
      tabletCount: this.lesson.tabletCount,
      kidCount: this.lesson.kids.length
    });
    void this.persistSnapshot();
    return this.lesson;
  }

  startGame(gameNo: GameNo, autoStartTimer = false): LessonState {
    const now = Date.now();
    this.lesson = startGame(this.lesson, gameNo, now, autoStartTimer);
    this.logEvent("teacher", "start_game", { gameNo, pegsPerSide: this.lesson.pegsPerSide, autoStartTimer });
    void this.persistSnapshot();
    return this.lesson;
  }

  drawLottery(): LessonState {
    const now = Date.now();
    archiveCurrent(this.lesson);
    this.lesson = drawLottery(this.lesson, Math.random, now);
    this.logEvent("teacher", "draw_lottery", { drawNo: this.lesson.lottery?.drawNo, pairs: this.lesson.lottery?.pairs });
    void this.persistSnapshot();
    return this.lesson;
  }

  lotteryCheckIn(tablet: number, side: SideIndex, checked: boolean): LessonState {
    const now = Date.now();
    this.lesson = checkInLotterySeat(this.lesson, tablet, side, checked, now);
    this.logEvent("kid", "lottery_checkin", { tablet, side, checked });
    void this.persistSnapshot();
    return this.lesson;
  }

  swapLottery(kidA: string, kidB: string): LessonState {
    const now = Date.now();
    this.lesson = swapLotteryKids(this.lesson, kidA, kidB, now);
    this.logEvent("teacher", "swap_lottery", { kidA, kidB });
    void this.persistSnapshot();
    return this.lesson;
  }

  endAllMatches(): LessonState {
    const now = Date.now();
    for (const key of Object.keys(this.lesson.matches)) {
      const tablet = Number(key);
      const match = this.lesson.matches[tablet];
      if (!match) continue;
      const res = reduceMatch(match, { type: "t_end" }, { now, rng: Math.random, kids: this.lesson.kids });
      this.lesson.matches[tablet] = res.state;
    }
    this.lesson.timer = applyTimerAction(this.lesson.timer, { type: "timeup_curtain" }, now);
    archiveCurrent(this.lesson);
    touch(this.lesson, now);
    this.logEvent("teacher", "end_all", {});
    void this.persistSnapshot();
    return this.lesson;
  }

  setReviewFocus(focus: { gameNo: GameNo; tablet: number } | null): LessonState {
    const now = Date.now();
    this.lesson.reviewFocus = focus;
    touch(this.lesson, now);
    void this.persistSnapshot();
    return this.lesson;
  }

  resetLesson(keepKids = true): LessonState {
    const now = Date.now();
    const kids = keepKids ? structuredClone(this.lesson.kids) : defaultKids();
    const pegs = keepKids ? this.lesson.pegsPerSide : 20;
    const tablets = this.lesson.tabletCount;
    this.lesson = createLesson(now, kids);
    this.lesson.pegsPerSide = pegs;
    this.lesson.tabletCount = tablets;
    this.logEvent("teacher", "reset_lesson", { keepKids, pegsPerSide: pegs });
    void this.persistSnapshot();
    return this.lesson;
  }

  clearRecords(): LessonState {
    const now = Date.now();
    this.lesson = clearAllRecords(this.lesson, now);
    this.writeChain = this.writeChain
      .then(() => fsp.writeFile(this.eventsFile, "", "utf8"))
      .catch(() => {});
    void this.persistSnapshot();
    return this.lesson;
  }

  applyMatchAction(tablet: number, action: MatchAction, actor: "kid" | "teacher"): { ok: boolean; error?: string } {
    const match = this.lesson.matches[tablet];
    if (!match) {
      return { ok: false, error: "当前平板还没有开启对局" };
    }
    if (actor === "kid" && this.lesson.timer.curtain !== "none" && action.type !== "help") {
      return {
        ok: false,
        error: this.lesson.timer.curtain === "timeup" ? "时间到啦，请回座位看大屏幕哦" : "老师已暂停，请先听老师讲哦"
      };
    }
    const now = Date.now();
    const res = reduceMatch(match, action, {
      now,
      rng: Math.random,
      kids: this.lesson.kids,
      kidIdsTakenElsewhere: kidIdsOnOtherTablets(this.lesson, tablet)
    });
    if (res.error) {
      return { ok: false, error: res.error };
    }
    this.lesson.matches[tablet] = res.state;
    touch(this.lesson, now);
    this.logEvent(actor, `match:${action.type}`, {
      tablet,
      action,
      phase: res.state.phase,
      stepCount: res.state.timeline.length
    });
    void this.persistSnapshot();
    return { ok: true };
  }

  tickIdle(): number[] {
    if (this.lesson.stage !== "game1" && this.lesson.stage !== "game2") return [];
    if (this.lesson.timer.curtain !== "none") return [];
    const now = Date.now();
    const changed: number[] = [];
    for (const key of Object.keys(this.lesson.matches)) {
      const tablet = Number(key);
      const match = this.lesson.matches[tablet];
      if (!match) continue;
      const updated = checkIdle(match, now, 75_000);
      if (updated) {
        this.lesson.matches[tablet] = updated;
        changed.push(tablet);
      }
    }
    if (changed.length > 0) {
      touch(this.lesson, now);
      void this.persistSnapshot();
    }
    return changed;
  }

  private pickDefaultReviewFocus(preferGameNo?: GameNo): { gameNo: GameNo; tablet: number } | null {
    const candidates: Array<{ gameNo: GameNo; tablet: number; pinned: boolean; score: number }> = [];
    const g2 = this.lesson.currentGame === 2 ? Object.values(this.lesson.matches) : this.lesson.archive.game2;
    const g1 = this.lesson.currentGame === 1 ? Object.values(this.lesson.matches) : this.lesson.archive.game1;

    const pushFrom = (gNo: GameNo, list: typeof g1) => {
      for (const m of list) {
        const total = plantedOf(m.sides[0]) + plantedOf(m.sides[1]) + m.timeline.length;
        if (total > 0 || m.pinned) candidates.push({ gameNo: gNo, tablet: m.tablet, pinned: m.pinned, score: total });
      }
    };

    if (preferGameNo === 1) {
      pushFrom(1, g1);
      if (candidates.length === 0) pushFrom(2, g2);
    } else if (preferGameNo === 2) {
      pushFrom(2, g2);
      if (candidates.length === 0) pushFrom(1, g1);
    } else {
      pushFrom(2, g2);
      pushFrom(1, g1);
    }

    candidates.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score);
    const top = candidates[0];
    return top ? { gameNo: top.gameNo, tablet: top.tablet } : null;
  }

  private logEvent(actor: string, type: string, payload: unknown) {
    const line = JSON.stringify({ at: Date.now(), lessonId: this.lesson.lessonId, actor, type, payload }) + "\n";
    this.writeChain = this.writeChain
      .then(() => fsp.appendFile(this.eventsFile, line, "utf8"))
      .catch((err) => console.error("[territory] append event failed:", err));
  }

  private persistSnapshot(): Promise<void> {
    const json = JSON.stringify(this.lesson);
    const tmp = `${this.snapshotFile}.tmp`;
    this.writeChain = this.writeChain
      .then(async () => {
        await fsp.writeFile(tmp, json, "utf8");
        await fsp.rename(tmp, this.snapshotFile);
      })
      .catch((err) => console.error("[territory] save snapshot failed:", err));
    return this.writeChain;
  }
}

function synthesizeEdgeTts(text: string, outPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const bin = process.env.EDGE_TTS_BIN || "edge-tts";
    execFile(
      bin,
      ["--voice", "zh-CN-XiaoxiaoNeural", "--rate=-5%", "--text", text, "--write-media", outPath],
      { timeout: 12_000 },
      (err) => {
        resolve(!err && fs.existsSync(outPath) && fs.statSync(outPath).size > 100);
      }
    );
  });
}

interface TabletLease {
  deviceId: string;
  sockets: Set<string>;
  updatedAt: number;
}

export function mountTerritory(app: express.Express, io: IOServer, opts: TerritoryMountOptions): TerritoryStore {
  const store = new TerritoryStore(opts.dataDir);
  const ttsCacheDir = path.join(opts.dataDir, "tts-cache");
  fs.mkdirSync(ttsCacheDir, { recursive: true });
  void store.load();

  const nsp = io.of("/territory");
  const tabletLeases = new Map<number, TabletLease>();

  function getOnlineMap(): Record<number, boolean> {
    const out: Record<number, boolean> = {};
    const count = store.getLesson().tabletCount;
    for (let t = 1; t <= count; t += 1) {
      out[t] = (tabletLeases.get(t)?.sockets.size ?? 0) > 0;
    }
    return out;
  }

  function getTabletLocks(): Record<number, TabletLockInfo> {
    const lesson = store.getLesson();
    const out: Record<number, TabletLockInfo> = {};
    for (let t = 1; t <= lesson.tabletCount; t += 1) {
      const lease = tabletLeases.get(t);
      const online = Boolean(lease && lease.sockets.size > 0);
      const match = lesson.matches[t];
      const k0 = findKid(lesson, match?.sides[0].kidId)?.name ?? null;
      const k1 = findKid(lesson, match?.sides[1].kidId)?.name ?? null;
      out[t] = {
        tablet: t,
        online,
        holderDeviceId: online ? lease!.deviceId : null,
        kidNames: [k0, k1]
      };
    }
    return out;
  }

  const router = express.Router();

  router.get("/state", (_req, res) => {
    res.json({
      ok: true,
      lesson: store.getLesson(),
      onlineTablets: getOnlineMap(),
      tabletLocks: getTabletLocks(),
      serverTime: Date.now()
    });
  });

  router.get("/locks", (_req, res) => {
    res.json({ ok: true, tabletLocks: getTabletLocks() });
  });

  router.get("/tablet/:tablet", (req, res) => {
    const tablet = Number(req.params.tablet);
    if (!Number.isInteger(tablet) || tablet < 1 || tablet > 12) {
      res.status(400).json({ ok: false, error: "无效的平板编号" });
      return;
    }
    res.json({ ok: true, view: store.getTabletView(tablet) });
  });

  router.get("/report", (_req, res) => {
    res.json({ ok: true, rows: buildReport(store.getLesson()) });
  });

  router.get("/report.csv", (_req, res) => {
    const csv = reportCsv(store.getLesson());
    const fileName = `占地盘课堂报告-${new Date().toISOString().slice(0, 10)}.csv`;
    res.header("Content-Type", "text/csv; charset=utf-8");
    res.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.send(`\uFEFF${csv}`);
  });

  router.get("/audio/:file", (req, res) => {
    const clean = path.basename(String(req.params.file || ""));
    if (!/^[a-z0-9_-]+\.mp3$/i.test(clean)) {
      res.status(400).end();
      return;
    }
    const full = path.join(opts.audioDir, clean);
    if (!fs.existsSync(full)) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.type("audio/mpeg").sendFile(full);
  });

  router.get("/intro-media/:file", (req, res) => {
    const clean = path.basename(String(req.params.file || ""));
    if (!/^[a-z0-9_-]+\.(?:webp|jpg|png|mp3)$/i.test(clean)) {
      res.status(400).end();
      return;
    }
    const inData = path.join(opts.dataDir, "intro-media", clean);
    const inAssets = path.join(opts.audioDir, "..", "intro-media", clean);
    const full = fs.existsSync(inData) ? inData : fs.existsSync(inAssets) ? inAssets : null;
    if (!full) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=604800");
    res.sendFile(full);
  });

  const ttsPending = new Map<string, Promise<boolean>>();
  router.get("/tts", async (req, res) => {
    const text = String(req.query.text ?? "").trim().slice(0, 60);
    if (!text) {
      res.status(400).end();
      return;
    }
    const hash = crypto.createHash("sha1").update(text).digest("hex").slice(0, 16);
    const outPath = path.join(ttsCacheDir, `${hash}.mp3`);
    if (!fs.existsSync(outPath)) {
      let job = ttsPending.get(hash);
      if (!job) {
        job = synthesizeEdgeTts(text, outPath).finally(() => ttsPending.delete(hash));
        ttsPending.set(hash, job);
      }
      const ok = await job;
      if (!ok) {
        res.status(404).end();
        return;
      }
    }
    res.setHeader("Cache-Control", "public, max-age=604800");
    res.type("audio/mpeg").sendFile(outPath);
  });

  const customVideoPath = path.join(opts.dataDir, "custom-intro.mp4");
  const defaultDataVideoPath = path.join(opts.dataDir, "intro-story.mp4");
  const defaultAssetVideoPath = path.join(opts.audioDir, "..", "intro-story.mp4");

  function resolveIntroVideo(): { filePath: string | null; isCustom: boolean; mtime: number } {
    if (fs.existsSync(customVideoPath) && fs.statSync(customVideoPath).size > 1024) {
      return { filePath: customVideoPath, isCustom: true, mtime: Math.floor(fs.statSync(customVideoPath).mtimeMs) };
    }
    if (fs.existsSync(defaultDataVideoPath) && fs.statSync(defaultDataVideoPath).size > 1024) {
      return { filePath: defaultDataVideoPath, isCustom: false, mtime: Math.floor(fs.statSync(defaultDataVideoPath).mtimeMs) };
    }
    if (fs.existsSync(defaultAssetVideoPath) && fs.statSync(defaultAssetVideoPath).size > 1024) {
      return { filePath: defaultAssetVideoPath, isCustom: false, mtime: Math.floor(fs.statSync(defaultAssetVideoPath).mtimeMs) };
    }
    return { filePath: null, isCustom: false, mtime: 0 };
  }

  router.get("/intro-video/meta", (_req, res) => {
    const info = resolveIntroVideo();
    res.json({ ok: true, available: Boolean(info.filePath), isCustom: info.isCustom, version: info.mtime });
  });

  router.get("/intro-video.mp4", (_req, res) => {
    const info = resolveIntroVideo();
    if (!info.filePath) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "no-cache");
    res.type("video/mp4").sendFile(info.filePath);
  });

  router.post(
    "/intro-video",
    express.raw({ type: () => true, limit: "150mb" }),
    async (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 1024) {
        res.status(400).json({ ok: false, error: "视频文件无效或太小" });
        return;
      }
      const tmp = `${customVideoPath}.tmp`;
      await fsp.writeFile(tmp, buf);
      await fsp.rename(tmp, customVideoPath);
      const info = resolveIntroVideo();
      nsp.to("teachers").emit("server:intro_video_updated", { isCustom: true, version: info.mtime });
      res.json({ ok: true, isCustom: true, version: info.mtime });
    }
  );

  router.delete("/intro-video", async (_req, res) => {
    try {
      if (fs.existsSync(customVideoPath)) await fsp.unlink(customVideoPath);
    } catch {
      // ignore
    }
    const info = resolveIntroVideo();
    nsp.to("teachers").emit("server:intro_video_updated", { isCustom: false, version: info.mtime });
    res.json({ ok: true, isCustom: false, version: info.mtime });
  });

  router.post("/clear-records", (_req, res) => {
    const lesson = store.clearRecords();
    broadcastEveryone();
    res.json({ ok: true, lesson, serverTime: Date.now() });
  });

  app.use("/territory", router);

  let teacherTimer: ReturnType<typeof setTimeout> | null = null;
  let teacherLastSent = 0;

  function broadcastLocks() {
    nsp.emit("server:tablet_locks", getTabletLocks());
  }

  function broadcastTeachersNow() {
    if (teacherTimer) {
      clearTimeout(teacherTimer);
      teacherTimer = null;
    }
    teacherLastSent = Date.now();
    nsp.to("teachers").emit("server:lesson_state", {
      lesson: store.getLesson(),
      onlineTablets: getOnlineMap(),
      tabletLocks: getTabletLocks(),
      serverTime: Date.now()
    });
  }

  function broadcastTeachers() {
    const elapsed = Date.now() - teacherLastSent;
    if (elapsed >= 100) {
      broadcastTeachersNow();
      return;
    }
    if (!teacherTimer) {
      teacherTimer = setTimeout(() => {
        teacherTimer = null;
        broadcastTeachersNow();
      }, 100 - elapsed);
    }
  }

  function broadcastAllTablets() {
    const count = store.getLesson().tabletCount;
    for (let t = 1; t <= count; t += 1) {
      nsp.to(`tablet:${t}`).emit("server:tablet_view", store.getTabletView(t));
    }
    broadcastLocks();
  }

  function broadcastTablet(tablet: number) {
    nsp.to(`tablet:${tablet}`).emit("server:tablet_view", store.getTabletView(tablet));
  }

  function broadcastEveryone() {
    broadcastTeachersNow();
    broadcastAllTablets();
  }

  function leaveCurrentTablet(socket: Socket) {
    const prev = socket.data.tablet as number | undefined;
    if (prev != null) {
      socket.leave(`tablet:${prev}`);
      const lease = tabletLeases.get(prev);
      if (lease) {
        lease.sockets.delete(socket.id);
        if (lease.sockets.size === 0) {
          tabletLeases.delete(prev);
        }
      }
      socket.data.tablet = undefined;
    }
  }

  function forceReleaseTablet(tablet: number, reason: string) {
    const lease = tabletLeases.get(tablet);
    if (!lease) return;
    for (const sid of [...lease.sockets]) {
      const sock = nsp.sockets.get(sid);
      if (sock) {
        sock.emit("server:tablet_kicked", { tablet, reason });
        sock.leave(`tablet:${tablet}`);
        sock.data.tablet = undefined;
      }
    }
    tabletLeases.delete(tablet);
  }

  nsp.on("connection", (socket) => {
    socket.emit("server:tablet_locks", getTabletLocks());

    socket.on("tablet:watch_locks", (_payload: unknown, ack?: Ack) => {
      const locks = getTabletLocks();
      ack?.({ ok: true, tabletLocks: locks });
      socket.emit("server:tablet_locks", locks);
    });

    socket.on("teacher:join", (_payload: unknown, ack?: Ack) => {
      socket.join("teachers");
      const res = {
        ok: true,
        lesson: store.getLesson(),
        onlineTablets: getOnlineMap(),
        tabletLocks: getTabletLocks(),
        demoState: store.getDemoState(),
        serverTime: Date.now()
      };
      ack?.(res);
      socket.emit("server:lesson_state", {
        lesson: res.lesson,
        onlineTablets: res.onlineTablets,
        tabletLocks: res.tabletLocks,
        serverTime: res.serverTime
      });
    });

    socket.on("screen:join", (_payload: unknown, ack?: Ack) => {
      socket.join("teachers");
      const res = {
        ok: true,
        lesson: store.getLesson(),
        onlineTablets: getOnlineMap(),
        tabletLocks: getTabletLocks(),
        demoState: store.getDemoState(),
        serverTime: Date.now()
      };
      ack?.(res);
      socket.emit("server:lesson_state", {
        lesson: res.lesson,
        onlineTablets: res.onlineTablets,
        tabletLocks: res.tabletLocks,
        serverTime: res.serverTime
      });
      if (res.demoState) socket.emit("server:demo_state", res.demoState);
    });

    socket.on("teacher:demo_state", (payload: unknown) => {
      store.setDemoState(payload);
      socket.to("teachers").emit("server:demo_state", payload);
    });

    socket.on("teacher:set_stage", (payload: { stage: LessonStage }, ack?: Ack) => {
      if (!payload?.stage) return ack?.({ ok: false, error: "缺少阶段参数" });
      store.setStage(payload.stage);
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:timer_action", (payload: { action: TeacherTimerAction }, ack?: Ack) => {
      if (!payload?.action) return ack?.({ ok: false, error: "缺少倒计时指令" });
      store.applyTimer(payload.action);
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on(
      "teacher:update_settings",
      (payload: { kids?: Kid[]; pegsPerSide?: number; tabletCount?: number; timerSec?: number }, ack?: Ack) => {
        store.updateSettings(payload ?? {});
        broadcastEveryone();
        ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
      }
    );

    socket.on("teacher:start_game", (payload: { gameNo: GameNo; autoStartTimer?: boolean }, ack?: Ack) => {
      const gameNo = payload?.gameNo === 2 ? 2 : 1;
      store.startGame(gameNo, Boolean(payload?.autoStartTimer));
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:draw_lottery", (_payload: unknown, ack?: Ack) => {
      store.drawLottery();
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:swap_lottery", (payload: { kidA: string; kidB: string }, ack?: Ack) => {
      if (!payload?.kidA || !payload?.kidB) return ack?.({ ok: false, error: "缺少交换对象" });
      store.swapLottery(payload.kidA, payload.kidB);
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:end_all", (_payload: unknown, ack?: Ack) => {
      store.endAllMatches();
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:set_review_focus", (payload: { focus: { gameNo: GameNo; tablet: number } | null }, ack?: Ack) => {
      store.setReviewFocus(payload?.focus ?? null);
      broadcastTeachersNow();
      ack?.({ ok: true, lesson: store.getLesson() });
    });

    socket.on("teacher:reset_lesson", (payload: { keepKids?: boolean }, ack?: Ack) => {
      store.resetLesson(payload?.keepKids !== false);
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:clear_records", (_payload: unknown, ack?: Ack) => {
      store.clearRecords();
      broadcastEveryone();
      ack?.({ ok: true, lesson: store.getLesson(), serverTime: Date.now() });
    });

    socket.on("teacher:release_tablet", (payload: { tablet: number }, ack?: Ack) => {
      const tablet = Number(payload?.tablet);
      if (Number.isInteger(tablet) && tablet >= 1) {
        forceReleaseTablet(tablet, "老师已重置此平板绑定，请重新选择平板编号");
        broadcastTeachersNow();
        broadcastLocks();
      }
      ack?.({ ok: true, lesson: store.getLesson(), tabletLocks: getTabletLocks() });
    });

    socket.on("teacher:match_action", (payload: { tablet: number; action: TeacherMatchAction | KidAction }, ack?: Ack) => {
      const tablet = Number(payload?.tablet);
      if (!Number.isInteger(tablet) || !payload?.action) {
        return ack?.({ ok: false, error: "参数错误" });
      }
      const res = store.applyMatchAction(tablet, payload.action, "teacher");
      if (!res.ok) return ack?.(res);
      broadcastAllTablets();
      broadcastTeachersNow();
      ack?.({ ok: true, lesson: store.getLesson() });
    });

    // --- Tablet events ---
    socket.on("tablet:join", (payload: { tablet: number; deviceId?: string; force?: boolean }, ack?: Ack) => {
      const tablet = Number(payload?.tablet);
      if (!Number.isInteger(tablet) || tablet < 1 || tablet > 12) {
        return ack?.({ ok: false, error: "请选择 1–8 号平板" });
      }
      const incomingDeviceId = String(payload?.deviceId || `sock_${socket.id}`).slice(0, 64);
      const existing = tabletLeases.get(tablet);

      if (existing && existing.sockets.size > 0 && existing.deviceId !== incomingDeviceId) {
        if (!payload?.force) {
          const locks = getTabletLocks();
          return ack?.({
            ok: false,
            code: "TABLET_OCCUPIED",
            error: `${tablet}号平板正在被另一台设备使用，请选择其他平板号！`,
            tabletLocks: locks
          });
        }
        forceReleaseTablet(tablet, `另一台平板已接管 ${tablet} 号平板，请重新选择编号`);
      }

      leaveCurrentTablet(socket);
      socket.data.tablet = tablet;
      socket.data.deviceId = incomingDeviceId;
      socket.join(`tablet:${tablet}`);

      let lease = tabletLeases.get(tablet);
      if (!lease) {
        lease = { deviceId: incomingDeviceId, sockets: new Set(), updatedAt: Date.now() };
        tabletLeases.set(tablet, lease);
      } else {
        lease.deviceId = incomingDeviceId;
        lease.updatedAt = Date.now();
      }
      lease.sockets.add(socket.id);

      const view = store.getTabletView(tablet);
      ack?.({ ok: true, view, tabletLocks: getTabletLocks() });
      socket.emit("server:tablet_view", view);
      broadcastLocks();
      broadcastTeachers();
    });

    socket.on("tablet:leave", (_payload: unknown, ack?: Ack) => {
      leaveCurrentTablet(socket);
      broadcastLocks();
      broadcastTeachers();
      ack?.({ ok: true, tabletLocks: getTabletLocks() });
    });

    socket.on("tablet:sync", (payload: { tablet?: number }, ack?: Ack) => {
      const tablet = Number(payload?.tablet ?? socket.data.tablet);
      if (!Number.isInteger(tablet) || tablet < 1) return ack?.({ ok: false, error: "未绑定平板" });
      const view = store.getTabletView(tablet);
      ack?.({ ok: true, view });
      socket.emit("server:tablet_view", view);
    });

    socket.on("tablet:lottery_checkin", (payload: { tablet?: number; side: SideIndex; checked?: boolean }, ack?: Ack) => {
      const tablet = Number(payload?.tablet ?? socket.data.tablet);
      const side = payload?.side === 1 ? 1 : 0;
      if (!Number.isInteger(tablet) || tablet < 1) return ack?.({ ok: false, error: "未绑定平板" });
      store.lotteryCheckIn(tablet, side, payload?.checked !== false);
      const view = store.getTabletView(tablet);
      ack?.({ ok: true, view });
      broadcastTablet(tablet);
      broadcastTeachersNow();
    });

    socket.on("tablet:action", (payload: { tablet?: number; action: KidAction }, ack?: Ack) => {
      const tablet = Number(payload?.tablet ?? socket.data.tablet);
      if (!Number.isInteger(tablet) || !payload?.action) {
        return ack?.({ ok: false, error: "无效操作" });
      }
      const res = store.applyMatchAction(tablet, payload.action, "kid");
      const view = store.getTabletView(tablet);
      if (!res.ok) {
        return ack?.({ ok: false, error: res.error, view });
      }
      if (payload.action.type === "pick_kid" || payload.action.type === "unpick_kid") {
        broadcastAllTablets();
      } else {
        broadcastTablet(tablet);
      }
      broadcastTeachers();
      ack?.({ ok: true, view });
    });

    socket.on("disconnect", () => {
      const had = socket.data.tablet != null;
      leaveCurrentTablet(socket);
      if (had) {
        broadcastLocks();
        broadcastTeachers();
      }
    });
  });

  // 1 秒级权威倒计时巡检：时间一到立即联动收起 8 台平板并通知教师大屏响铃
  setInterval(() => {
    if (store.tickTimer()) {
      broadcastEveryone();
      nsp.to("teachers").emit("server:timer_timeup", { stage: store.getLesson().stage });
    }
  }, 1000);

  setInterval(() => {
    const changed = store.tickIdle();
    if (changed.length > 0) {
      broadcastTeachers();
    }
  }, 10_000);

  return store;
}
