import { STICK_SLOTS, createMatch, emptyStats, gameConfigFor, other, plantedOf } from "./engine";
import type {
  ClassroomTimer,
  GameNo,
  Kid,
  KidReportRow,
  KidSeatBinding,
  LessonStage,
  LessonState,
  LotteryPair,
  MatchState,
  SideIndex,
  SideState,
  TabletView,
  TeacherTimerAction
} from "./types";

export const ANIMALS: Array<{ emoji: string; name: string; color: string }> = [
  { emoji: "🐰", name: "小兔", color: "#ffd6e0" },
  { emoji: "🐻", name: "小熊", color: "#f2d0a9" },
  { emoji: "🐱", name: "小猫", color: "#ffe8a3" },
  { emoji: "🐶", name: "小狗", color: "#d7ecff" },
  { emoji: "🐵", name: "小猴", color: "#ffe0c2" },
  { emoji: "🐼", name: "熊猫", color: "#e6e6e6" },
  { emoji: "🦁", name: "狮子", color: "#ffd98a" },
  { emoji: "🐯", name: "老虎", color: "#ffc58f" },
  { emoji: "🐥", name: "小鸡", color: "#fff3a0" },
  { emoji: "🐸", name: "青蛙", color: "#c9f2c0" },
  { emoji: "🐧", name: "企鹅", color: "#cfe3ff" },
  { emoji: "🐷", name: "小猪", color: "#ffd1dc" },
  { emoji: "🦊", name: "狐狸", color: "#ffcfa8" },
  { emoji: "🐨", name: "考拉", color: "#dde3ea" },
  { emoji: "🐘", name: "大象", color: "#d9e1f2" },
  { emoji: "🦒", name: "长颈鹿", color: "#fbe7b5" }
];

export const DEFAULT_TABLET_COUNT = 8;
export const DEFAULT_PEGS_PER_SIDE = 20;
export const DEFAULT_TIMER_SEC = 300; // 默认 5 分钟

export function createTimer(now: number, durationSec = DEFAULT_TIMER_SEC): ClassroomTimer {
  return {
    durationSec,
    endsAt: null,
    remainingSec: durationSec,
    status: "idle",
    curtain: "none",
    updatedAt: now
  };
}

export function applyTimerAction(prev: ClassroomTimer, action: TeacherTimerAction, now: number): ClassroomTimer {
  const t = structuredClone(prev);
  const currentRem =
    t.status === "running" && t.endsAt != null
      ? Math.max(0, Math.ceil((t.endsAt - now) / 1000))
      : t.remainingSec;

  switch (action.type) {
    case "set_duration": {
      const sec = Math.max(30, Math.min(1800, Math.round(action.durationSec)));
      t.durationSec = sec;
      t.remainingSec = sec;
      if (action.autoStart) {
        t.status = "running";
        t.endsAt = now + sec * 1000;
        t.curtain = "none";
      } else {
        t.status = "idle";
        t.endsAt = null;
        t.curtain = "none";
      }
      break;
    }
    case "start": {
      const sec = currentRem > 0 ? currentRem : t.durationSec;
      t.remainingSec = sec;
      t.endsAt = now + sec * 1000;
      t.status = "running";
      t.curtain = "none";
      break;
    }
    case "pause": {
      t.remainingSec = currentRem;
      t.endsAt = null;
      t.status = "paused";
      t.curtain = "paused";
      break;
    }
    case "resume": {
      const sec = t.remainingSec > 0 ? t.remainingSec : t.durationSec;
      t.remainingSec = sec;
      t.endsAt = now + sec * 1000;
      t.status = "running";
      t.curtain = "none";
      break;
    }
    case "add_time": {
      const nextRem = Math.max(10, Math.min(1800, currentRem + Math.round(action.deltaSec)));
      t.remainingSec = nextRem;
      if (t.status === "running") {
        t.endsAt = now + nextRem * 1000;
      } else if (t.status === "ended") {
        t.status = "running";
        t.endsAt = now + nextRem * 1000;
        t.curtain = "none";
      }
      break;
    }
    case "timeup_curtain": {
      t.remainingSec = 0;
      t.endsAt = null;
      t.status = "ended";
      t.curtain = "timeup";
      break;
    }
    case "clear_curtain": {
      t.curtain = "none";
      if (t.status === "paused") {
        // 保持暂停秒数但允许平板操作
      }
      break;
    }
  }
  t.updatedAt = now;
  return t;
}

export function defaultKids(count = 16): Kid[] {
  return Array.from({ length: count }, (_, i) => {
    const animal = ANIMALS[i % ANIMALS.length];
    return {
      id: `kid_${String(i + 1).padStart(2, "0")}`,
      name: `小朋友${i + 1}`,
      animal: animal.emoji,
      animalName: animal.name,
      color: animal.color,
      present: true
    };
  });
}

export function createLesson(now: number, kids: Kid[] = defaultKids()): LessonState {
  return {
    lessonId: `lesson_${now.toString(36)}`,
    stage: "intro",
    tabletCount: DEFAULT_TABLET_COUNT,
    pegsPerSide: DEFAULT_PEGS_PER_SIDE,
    kids,
    matches: {},
    archive: { game1: [], game2: [] },
    lottery: null,
    timer: createTimer(now),
    currentGame: null,
    reviewFocus: null,
    createdAt: now,
    updatedAt: now,
    version: 0
  };
}

export function normalizeMatch(raw: unknown, fallbackTablet = 1, fallbackPegs = DEFAULT_PEGS_PER_SIDE): MatchState {
  const m = (raw ?? {}) as Record<string, unknown>;
  const cfgRaw = (m.config ?? {}) as Record<string, unknown>;
  const gameNo: GameNo = cfgRaw.gameNo === 2 ? 2 : 1;
  const pegsPerSide = cfgRaw.pegsPerSide === 10 || cfgRaw.pegsPerSide === 20 ? (cfgRaw.pegsPerSide as number) : fallbackPegs;
  const base = createMatch({
    tablet: typeof m.tablet === "number" ? m.tablet : fallbackTablet,
    config: gameConfigFor(gameNo, pegsPerSide),
    now: typeof m.startedAt === "number" ? m.startedAt : Date.now(),
    preassigned: Boolean(m.preassigned) ? ["", ""] : null
  });

  const rawSides = Array.isArray(m.sides) ? (m.sides as Array<Record<string, unknown>>) : [];
  ([0, 1] as SideIndex[]).forEach((idx) => {
    const rs = rawSides[idx] ?? {};
    const target: SideState = base.sides[idx];
    target.kidId = typeof rs.kidId === "string" ? rs.kidId : null;
    target.seated = Boolean(rs.seated ?? rs.confirmed ?? target.kidId);
    target.role = rs.role === "maimai" || rs.role === "paipai" ? rs.role : idx === 0 ? "paipai" : "maimai";
    target.color = rs.color === "yellow" || rs.color === "red" ? rs.color : idx === 0 ? "red" : "yellow";

    if (Array.isArray(rs.holes) && rs.holes.length === pegsPerSide) {
      target.holes = rs.holes.map(Boolean);
    } else {
      const legacyPlanted = typeof rs.planted === "number" ? Math.max(0, Math.min(pegsPerSide, rs.planted)) : 0;
      target.holes = Array.from({ length: pegsPerSide }, (_, i) => i < legacyPlanted);
    }

    if (Array.isArray(rs.stickSlots) && rs.stickSlots.length === STICK_SLOTS) {
      target.stickSlots = rs.stickSlots.map(Boolean);
    } else {
      const legacyTaken = typeof rs.taken === "number" ? Math.max(0, Math.min(STICK_SLOTS, rs.taken)) : 0;
      target.stickSlots = Array.from({ length: STICK_SLOTS }, (_, i) => i < legacyTaken);
    }

    const used = target.holes.filter(Boolean).length + target.stickSlots.filter(Boolean).length;
    target.dishCount =
      typeof rs.dishCount === "number"
        ? Math.max(0, Math.min(pegsPerSide - used, rs.dishCount))
        : Math.max(0, pegsPerSide - used);
    target.needsHelp = Boolean(rs.needsHelp);
    const st = (rs.stats ?? {}) as Record<string, unknown>;
    target.stats = {
      ...emptyStats(),
      takeCorrect: Number(st.takeCorrect || 0),
      takeWrong: Number(st.takeWrong || 0),
      judgeCorrect: Number(st.judgeCorrect || 0),
      judgeWrong: Number(st.judgeWrong || 0),
      directCompareCount: Number(st.directCompareCount || 0),
      helpCount: Number(st.helpCount || 0)
    };
  });

  if (m.phase === "finished") base.phase = "finished";
  else if (m.phase === "play" || (base.sides[0].kidId && base.sides[1].kidId && base.sides[0].seated && base.sides[1].seated)) {
    base.phase = m.phase === "seat" ? "seat" : "play";
  } else {
    base.phase = "seat";
  }

  base.matchId = typeof m.matchId === "string" ? m.matchId : base.matchId;
  base.rollerValue = typeof m.rollerValue === "number" ? m.rollerValue : null;
  base.rollSeq = typeof m.rollSeq === "number" ? m.rollSeq : 0;
  base.recentRolls = Array.isArray(m.recentRolls) ? m.recentRolls.map(Number).filter(Boolean) : [];
  base.showGuideBeams = Boolean(m.showGuideBeams);
  base.timeline = Array.isArray(m.timeline) ? (m.timeline as MatchState["timeline"]) : [];
  base.rounds = Array.isArray(m.rounds) ? (m.rounds as MatchState["rounds"]) : [];
  base.winner = m.winner === 0 || m.winner === 1 || m.winner === "tie" ? m.winner : null;
  base.endedBy = m.endedBy === "pegs" || m.endedBy === "kid" || m.endedBy === "teacher" ? m.endedBy : null;
  base.preassigned = Boolean(m.preassigned);
  base.pinned = Boolean(m.pinned);
  base.alerts = Array.isArray(m.alerts) ? (m.alerts as MatchState["alerts"]) : [];
  base.version = Number(m.version || 0);
  base.updatedAt = Number(m.updatedAt || Date.now());
  base.lastActionAt = Number(m.lastActionAt || Date.now());
  base.seq = Number(m.seq || base.timeline.length);
  return base;
}

const VALID_STAGES = new Set<LessonStage>([
  "lobby",
  "intro",
  "demo",
  "game1",
  "review1",
  "lottery",
  "game2",
  "review2",
  "finale",
  "review",
  "ended"
]);

export function normalizeLesson(raw: unknown): LessonState {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const now = Date.now();
  const fresh = createLesson(now);
  if (!obj || typeof obj.lessonId !== "string" || !Array.isArray(obj.kids)) {
    return fresh;
  }
  const pegs = obj.pegsPerSide === 10 || obj.pegsPerSide === 20 ? (obj.pegsPerSide as number) : DEFAULT_PEGS_PER_SIDE;
  const matchesOut: Record<number, MatchState> = {};
  const rawMatches = (obj.matches ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(rawMatches)) {
    const t = Number(k);
    if (Number.isInteger(t) && t >= 1) {
      matchesOut[t] = normalizeMatch(v, t, pegs);
    }
  }
  const archRaw = (obj.archive ?? {}) as Record<string, unknown>;
  const g1 = Array.isArray(archRaw.game1) ? archRaw.game1.map((x) => normalizeMatch(x, 1, pegs)) : [];
  const g2 = Array.isArray(archRaw.game2) ? archRaw.game2.map((x) => normalizeMatch(x, 1, pegs)) : [];

  let lotteryNorm: LessonState["lottery"] = null;
  if (obj.lottery && typeof obj.lottery === "object") {
    const lr = obj.lottery as Record<string, unknown>;
    const rawPairs = Array.isArray(lr.pairs) ? (lr.pairs as Array<Record<string, unknown>>) : [];
    lotteryNorm = {
      pairs: rawPairs.map((p, idx) => ({
        tablet: typeof p.tablet === "number" ? p.tablet : idx + 1,
        kidIds: Array.isArray(p.kidIds) ? [String(p.kidIds[0] ?? ""), String(p.kidIds[1] ?? "")] : ["", ""],
        checkedIn: Array.isArray(p.checkedIn) ? [Boolean(p.checkedIn[0]), Boolean(p.checkedIn[1])] : [false, false]
      })),
      drawnAt: Number(lr.drawnAt || now),
      drawNo: Number(lr.drawNo || 1),
      confirmed: Boolean(lr.confirmed)
    };
  }

  let timerNorm = createTimer(now);
  if (obj.timer && typeof obj.timer === "object") {
    const tr = obj.timer as Record<string, unknown>;
    const dur = typeof tr.durationSec === "number" ? tr.durationSec : DEFAULT_TIMER_SEC;
    timerNorm = {
      durationSec: dur,
      endsAt: typeof tr.endsAt === "number" ? tr.endsAt : null,
      remainingSec: typeof tr.remainingSec === "number" ? tr.remainingSec : dur,
      status: tr.status === "running" || tr.status === "paused" || tr.status === "ended" ? tr.status : "idle",
      curtain: tr.curtain === "paused" || tr.curtain === "timeup" ? tr.curtain : "none",
      updatedAt: Number(tr.updatedAt || now)
    };
  }

  const rawStage = String(obj.stage || "intro") as LessonStage;
  const stage: LessonStage = VALID_STAGES.has(rawStage) ? rawStage : "intro";

  return {
    lessonId: obj.lessonId,
    stage,
    tabletCount: typeof obj.tabletCount === "number" ? obj.tabletCount : DEFAULT_TABLET_COUNT,
    pegsPerSide: pegs,
    kids: obj.kids as Kid[],
    matches: matchesOut,
    archive: { game1: g1, game2: g2 },
    lottery: lotteryNorm,
    timer: timerNorm,
    currentGame: obj.currentGame === 1 || obj.currentGame === 2 ? obj.currentGame : null,
    reviewFocus: (obj.reviewFocus as LessonState["reviewFocus"]) ?? null,
    createdAt: Number(obj.createdAt || now),
    updatedAt: Number(obj.updatedAt || now),
    version: Number(obj.version || 0)
  };
}

/**
 * 开启第 gameNo 局：
 * - 第一局：进入一步选头像入座 ("seat")。
 * - 第二局：因孩子们已在抽签页签到入座，8 台平板直接设为 seated=true 并进入 3D 棋盘 ("play")，零停留！
 */
export function startGame(lesson: LessonState, gameNo: GameNo, now: number, autoStartTimer = false): LessonState {
  const next = structuredClone(lesson);
  archiveCurrent(next);
  const config = gameConfigFor(gameNo, next.pegsPerSide);
  next.matches = {};
  if (gameNo === 2 && next.lottery) {
    for (const pair of next.lottery.pairs) {
      const m = createMatch({ tablet: pair.tablet, config, now, preassigned: pair.kidIds });
      // 抽签签到后直接进入正式对局，无需再弹第二次确认页！
      m.sides[0].seated = true;
      m.sides[1].seated = true;
      m.phase = "play";
      next.matches[pair.tablet] = m;
    }
    next.lottery.confirmed = true;
  } else {
    for (let t = 1; t <= next.tabletCount; t += 1) {
      next.matches[t] = createMatch({ tablet: t, config, now });
    }
  }
  const dur = next.timer?.durationSec || DEFAULT_TIMER_SEC;
  next.timer = autoStartTimer
    ? {
        durationSec: dur,
        endsAt: now + dur * 1000,
        remainingSec: dur,
        status: "running",
        curtain: "none",
        updatedAt: now
      }
    : createTimer(now, dur);
  next.stage = gameNo === 1 ? "game1" : "game2";
  next.currentGame = gameNo;
  return touch(next, now);
}

export function archiveCurrent(lesson: LessonState) {
  if (!lesson.currentGame) return;
  const list = Object.values(lesson.matches);
  if (list.length === 0) return;
  const key = lesson.currentGame === 1 ? "game1" : "game2";
  lesson.archive[key] = list.map((m) => structuredClone(m));
}

export function touch(lesson: LessonState, now: number): LessonState {
  lesson.updatedAt = now;
  lesson.version += 1;
  return lesson;
}

/** 一键清空所有测试/历史对局、回放与抽签记录（保留小朋友名单与每方插钉颗数配置） */
export function clearAllRecords(lesson: LessonState, now: number): LessonState {
  const next = createLesson(now, structuredClone(lesson.kids));
  next.pegsPerSide = lesson.pegsPerSide;
  next.tabletCount = lesson.tabletCount;
  next.timer = createTimer(now, lesson.timer?.durationSec || DEFAULT_TIMER_SEC);
  if (lesson.stage === "review1" || lesson.stage === "review2" || lesson.stage === "demo") {
    next.stage = lesson.stage;
  }
  next.version = lesson.version + 1;
  return next;
}

export function game1Partners(lesson: LessonState): Array<[string, string]> {
  const source = lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1;
  const pairs: Array<[string, string]> = [];
  for (const m of source) {
    const a = m.sides[0].kidId;
    const b = m.sides[1].kidId;
    if (a && b) pairs.push([a, b]);
  }
  return pairs;
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const TEACHER_KID_ID = "teacher";

export function drawLottery(lesson: LessonState, rng: () => number, now: number): LessonState {
  const next = structuredClone(lesson);
  const partners = game1Partners(next);
  const played = new Set(partners.flat());
  let pool = next.kids.filter((k) => (played.size > 0 ? played.has(k.id) : k.present)).map((k) => k.id);
  if (pool.length === 0) pool = next.kids.map((k) => k.id);
  const forbidden = new Set(partners.map(([a, b]) => [a, b].sort().join("|")));

  let best: Array<[string, string]> = [];
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const order = shuffle(pool, rng);
    if (order.length % 2 === 1) order.push(TEACHER_KID_ID);
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < order.length; i += 2) pairs.push([order[i], order[i + 1]]);
    const score = pairs.filter(([a, b]) => forbidden.has([a, b].sort().join("|"))).length;
    if (score < bestScore) {
      best = pairs;
      bestScore = score;
    }
    if (score === 0) break;
  }

  const tablets = Math.max(next.tabletCount, best.length);
  const lotteryPairs: LotteryPair[] = best.slice(0, tablets).map((pair, i) => ({
    tablet: i + 1,
    kidIds: pair,
    checkedIn: [false, false]
  }));
  next.lottery = {
    pairs: lotteryPairs,
    drawnAt: now,
    drawNo: (lesson.lottery?.drawNo ?? 0) + 1,
    confirmed: false
  };
  next.timer = { ...next.timer, curtain: "none", status: "idle", endsAt: null };
  next.stage = "lottery";
  return touch(next, now);
}

/** 抽签揭晓页上，学生在各自新平板上点击自己头像完成签到 */
export function checkInLotterySeat(
  lesson: LessonState,
  tablet: number,
  side: SideIndex,
  checked: boolean,
  now: number
): LessonState {
  if (!lesson.lottery) return lesson;
  const next = structuredClone(lesson);
  const pair = next.lottery!.pairs.find((p) => p.tablet === tablet);
  if (!pair) return lesson;
  pair.checkedIn[side] = checked;
  return touch(next, now);
}

export function swapLotteryKids(lesson: LessonState, kidA: string, kidB: string, now: number): LessonState {
  const next = structuredClone(lesson);
  if (!next.lottery) return lesson;
  const locate = (id: string) => {
    for (const pair of next.lottery!.pairs) {
      const idx = pair.kidIds.indexOf(id);
      if (idx >= 0) return { pair, idx: idx as SideIndex };
    }
    return null;
  };
  const a = locate(kidA);
  const b = locate(kidB);
  if (!a || !b) return lesson;
  a.pair.kidIds[a.idx] = kidB;
  a.pair.checkedIn[a.idx] = false;
  b.pair.kidIds[b.idx] = kidA;
  b.pair.checkedIn[b.idx] = false;
  return touch(next, now);
}

export function buildSeatBindings(lesson: LessonState): Record<string, KidSeatBinding> {
  const map: Record<string, KidSeatBinding> = {};
  for (const m of Object.values(lesson.matches)) {
    ([0, 1] as SideIndex[]).forEach((side) => {
      const kidId = m.sides[side].kidId;
      if (kidId) {
        map[kidId] = { kidId, tablet: m.tablet, side };
      }
    });
  }
  return map;
}

export function kidIdsOnOtherTablets(lesson: LessonState, tablet: number): Set<string> {
  const set = new Set<string>();
  for (const m of Object.values(lesson.matches)) {
    if (m.tablet === tablet) continue;
    for (const s of m.sides) if (s.kidId) set.add(s.kidId);
  }
  return set;
}

export function tabletView(lesson: LessonState, tablet: number, now: number): TabletView {
  return {
    lessonId: lesson.lessonId,
    stage: lesson.stage,
    tablet,
    kids: lesson.kids,
    seatBindings: buildSeatBindings(lesson),
    match: lesson.matches[tablet] ?? null,
    lotteryPair: lesson.lottery?.pairs.find((p) => p.tablet === tablet) ?? null,
    lotteryConfirmed: Boolean(lesson.lottery?.confirmed),
    timer: lesson.timer,
    currentGame: lesson.currentGame,
    serverTime: now
  };
}

export function teacherKid(): Kid {
  return { id: TEACHER_KID_ID, name: "老师", animal: "👩‍🏫", animalName: "老师", color: "#e8f4ff", present: true };
}

export function findKid(lesson: Pick<LessonState, "kids">, kidId: string | null | undefined): Kid | null {
  if (!kidId) return null;
  if (kidId === TEACHER_KID_ID) return teacherKid();
  return lesson.kids.find((k) => k.id === kidId) ?? null;
}

export function buildReport(lesson: LessonState): KidReportRow[] {
  const games: Array<{ gameNo: GameNo; matches: MatchState[] }> = [
    { gameNo: 1, matches: lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1 },
    { gameNo: 2, matches: lesson.currentGame === 2 ? Object.values(lesson.matches) : lesson.archive.game2 }
  ];
  const rows = new Map<string, KidReportRow>();
  for (const kid of lesson.kids) {
    rows.set(kid.id, {
      kidId: kid.id,
      name: kid.name,
      animal: kid.animal,
      games: [],
      takeCorrect: 0,
      takeWrong: 0,
      judgeCorrect: 0,
      judgeWrong: 0,
      directCompareCount: 0,
      helpCount: 0
    });
  }
  for (const { gameNo, matches } of games) {
    for (const m of matches) {
      ([0, 1] as SideIndex[]).forEach((i) => {
        const side = m.sides[i];
        if (!side.kidId) return;
        const row = rows.get(side.kidId);
        if (!row) return;
        const opp = m.sides[other(i)];
        const myP = plantedOf(side);
        const oppP = plantedOf(opp);
        const result: KidReportRow["games"][number]["result"] =
          m.phase !== "finished" || m.winner == null ? "unfinished" : m.winner === "tie" ? "tie" : m.winner === i ? "win" : "lose";
        row.games.push({
          gameNo,
          tablet: m.tablet,
          opponentId: opp.kidId,
          myPlanted: myP,
          opponentPlanted: oppP,
          result,
          rounds: m.rounds.length
        });
        row.takeCorrect += side.stats.takeCorrect;
        row.takeWrong += side.stats.takeWrong;
        row.judgeCorrect += side.stats.judgeCorrect;
        row.judgeWrong += side.stats.judgeWrong;
        row.directCompareCount += side.stats.directCompareCount;
        row.helpCount += side.stats.helpCount;
      });
    }
  }
  return [...rows.values()];
}

export function reportCsv(lesson: LessonState): string {
  const rows = buildReport(lesson);
  const name = (id: string | null) => findKid(lesson, id)?.name ?? "";
  const resultText = { win: "地盘大", lose: "地盘小", tie: "一样大", unfinished: "未完成" } as const;
  const header = [
    "姓名",
    "第一局对手",
    "第一局地盘(我:对方)",
    "第一局结果",
    "第二局对手",
    "第二局地盘(我:对方)",
    "第二局结果",
    "按数取物-吻合轮次",
    "按数取物-偏差轮次",
    "比较操作-正确轮次",
    "比较操作-偏差轮次",
    "直接看数比大小轮次",
    "求助次数"
  ];
  const lines = rows.map((r) => {
    const g1 = r.games.find((g) => g.gameNo === 1);
    const g2 = r.games.find((g) => g.gameNo === 2);
    return [
      r.name,
      g1 ? name(g1.opponentId) : "",
      g1 ? `${g1.myPlanted}:${g1.opponentPlanted}` : "",
      g1 ? resultText[g1.result] : "",
      g2 ? name(g2.opponentId) : "",
      g2 ? `${g2.myPlanted}:${g2.opponentPlanted}` : "",
      g2 ? resultText[g2.result] : "",
      r.takeCorrect,
      r.takeWrong,
      r.judgeCorrect,
      r.judgeWrong,
      r.directCompareCount,
      r.helpCount
    ];
  });
  return [header, ...lines].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}
