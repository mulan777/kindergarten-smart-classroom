import { createMatch, gameConfigFor, other } from "./engine";
import type {
  GameNo,
  Kid,
  KidReportRow,
  LessonState,
  LotteryPair,
  MatchState,
  SideIndex,
  TabletView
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
export const DEFAULT_PEGS_PER_SIDE = 10;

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
    stage: "lobby",
    tabletCount: DEFAULT_TABLET_COUNT,
    pegsPerSide: DEFAULT_PEGS_PER_SIDE,
    kids,
    matches: {},
    archive: { game1: [], game2: [] },
    lottery: null,
    currentGame: null,
    reviewFocus: null,
    createdAt: now,
    updatedAt: now,
    version: 0
  };
}

/** 开始第 gameNo 局：为每台平板创建对局。第二局按抽签结果预先分配孩子。 */
export function startGame(lesson: LessonState, gameNo: GameNo, now: number): LessonState {
  const next = structuredClone(lesson);
  archiveCurrent(next);
  const config = gameConfigFor(gameNo, next.pegsPerSide);
  next.matches = {};
  if (gameNo === 2 && next.lottery) {
    for (const pair of next.lottery.pairs) {
      next.matches[pair.tablet] = createMatch({ tablet: pair.tablet, config, now, preassigned: pair.kidIds });
    }
    next.lottery.confirmed = true;
  } else {
    for (let t = 1; t <= next.tabletCount; t += 1) {
      next.matches[t] = createMatch({ tablet: t, config, now });
    }
  }
  next.stage = gameNo === 1 ? "game1" : "game2";
  next.currentGame = gameNo;
  return touch(next, now);
}

/** 把当前进行中的对局放进归档（同一局重复开始时覆盖） */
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

/** 第一局里实际在玩的搭档（用来避免第二局重复） */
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

/**
 * 随机两两配对：不和第一局的搭档重复；人数为奇数时最后一个孩子和"老师"一组。
 * 参与者：第一局玩过的孩子；如果第一局没人玩（直接抽签），用全部出勤的孩子。
 */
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
  const lotteryPairs: LotteryPair[] = best.slice(0, tablets).map((pair, i) => ({ tablet: i + 1, kidIds: pair }));
  next.lottery = {
    pairs: lotteryPairs,
    drawnAt: now,
    drawNo: (lesson.lottery?.drawNo ?? 0) + 1,
    confirmed: false
  };
  next.stage = "lottery";
  return touch(next, now);
}

/** 老师手动交换两个孩子的位置 */
export function swapLotteryKids(lesson: LessonState, kidA: string, kidB: string, now: number): LessonState {
  const next = structuredClone(lesson);
  if (!next.lottery) return lesson;
  const locate = (id: string) => {
    for (const pair of next.lottery!.pairs) {
      const idx = pair.kidIds.indexOf(id);
      if (idx >= 0) return { pair, idx };
    }
    return null;
  };
  const a = locate(kidA);
  const b = locate(kidB);
  if (!a || !b) return lesson;
  a.pair.kidIds[a.idx] = kidB;
  b.pair.kidIds[b.idx] = kidA;
  return touch(next, now);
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
    takenKidIds: [...kidIdsOnOtherTablets(lesson, tablet)],
    match: lesson.matches[tablet] ?? null,
    lotteryPair: lesson.lottery?.pairs.find((p) => p.tablet === tablet) ?? null,
    lotteryConfirmed: Boolean(lesson.lottery?.confirmed),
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

/** 课后报告：每个孩子两局的表现 */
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
      finalCorrect: 0,
      finalWrong: 0,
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
        const result: KidReportRow["games"][number]["result"] =
          m.phase !== "finished" || m.winner == null ? "unfinished" : m.winner === "tie" ? "tie" : m.winner === i ? "win" : "lose";
        row.games.push({
          gameNo,
          tablet: m.tablet,
          opponentId: opp.kidId,
          myPlanted: side.planted,
          opponentPlanted: opp.planted,
          result,
          rounds: m.history.length
        });
        row.takeCorrect += side.stats.takeCorrect;
        row.takeWrong += side.stats.takeWrong;
        row.judgeCorrect += side.stats.judgeCorrect;
        row.judgeWrong += side.stats.judgeWrong;
        row.finalCorrect += side.stats.finalCorrect;
        row.finalWrong += side.stats.finalWrong;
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
    "按数取物-一次拿对",
    "按数取物-拿错次数",
    "比多少-说对",
    "比多少-说错",
    "比地盘-说对",
    "比地盘-说错",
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
      r.finalCorrect,
      r.finalWrong,
      r.helpCount
    ];
  });
  return [header, ...lines].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}
