import type {
  AlertKind,
  GameConfig,
  GameNo,
  GridEvent,
  Kid,
  MatchAction,
  MatchState,
  PegColor,
  PegZone,
  ReplayBoardSnapshot,
  RoundBookmark,
  SideIndex,
  SideState,
  SideStats
} from "./types";

export const STICK_SLOTS = 7;

export interface ReduceContext {
  now: number;
  rng: () => number;
  kids: Kid[];
  /** 其他平板已被选走的孩子 ID 集合 */
  kidIdsTakenElsewhere?: Set<string>;
}

export interface ReduceResult {
  state: MatchState;
  error?: string;
}

export function gameConfigFor(gameNo: GameNo, pegsPerSide: number): GameConfig {
  return gameNo === 1
    ? { gameNo, roller: "dice", maxRoll: 6, pegsPerSide }
    : { gameNo, roller: "spinner", maxRoll: 7, pegsPerSide };
}

export function emptyStats(): SideStats {
  return {
    takeCorrect: 0,
    takeWrong: 0,
    judgeCorrect: 0,
    judgeWrong: 0,
    directCompareCount: 0,
    helpCount: 0
  };
}

export function other(side: SideIndex): SideIndex {
  return side === 0 ? 1 : 0;
}

export function countTrue(arr: readonly boolean[]): number {
  let c = 0;
  for (let i = 0; i < arr.length; i += 1) if (arr[i]) c += 1;
  return c;
}

export function plantedOf(side: SideState): number {
  return countTrue(side.holes);
}

export function stickOf(side: SideState): number {
  return countTrue(side.stickSlots);
}

export function territoryWinner(state: MatchState): SideIndex | "tie" {
  const a = plantedOf(state.sides[0]);
  const b = plantedOf(state.sides[1]);
  if (a === b) return "tie";
  return a > b ? 0 : 1;
}

function emptySide(sideIdx: SideIndex, pegsPerSide: number, kidId: string | null = null): SideState {
  return {
    kidId,
    seated: false,
    role: sideIdx === 0 ? "paipai" : "maimai",
    color: sideIdx === 0 ? "red" : "yellow",
    dishCount: pegsPerSide,
    stickSlots: Array.from({ length: STICK_SLOTS }, () => false),
    holes: Array.from({ length: pegsPerSide }, () => false),
    needsHelp: false,
    stats: emptyStats()
  };
}

export function createMatch(params: {
  tablet: number;
  config: GameConfig;
  now: number;
  preassigned?: [string, string] | null;
}): MatchState {
  const { tablet, config, now, preassigned } = params;
  return {
    matchId: `g${config.gameNo}_t${tablet}_${now.toString(36)}`,
    tablet,
    config,
    sides: [
      emptySide(0, config.pegsPerSide, preassigned?.[0] ?? null),
      emptySide(1, config.pegsPerSide, preassigned?.[1] ?? null)
    ],
    phase: "seat",
    rollerValue: null,
    rollSeq: 0,
    recentRolls: [],
    showGuideBeams: false,
    timeline: [],
    rounds: [],
    winner: null,
    endedBy: null,
    preassigned: Boolean(preassigned),
    pinned: false,
    alerts: [],
    idleAlerted: false,
    version: 0,
    startedAt: now,
    updatedAt: now,
    lastActionAt: now,
    seq: 0
  };
}

function addAlert(state: MatchState, kind: AlertKind, side: SideIndex | null, now: number, detail?: string) {
  state.seq += 1;
  state.alerts.push({
    id: state.seq,
    kind,
    side,
    kidId: side == null ? null : state.sides[side].kidId,
    detail,
    at: now,
    seen: false
  });
  if (state.alerts.length > 30) state.alerts.splice(0, state.alerts.length - 30);
}

/** 找到最合适的空木棍比对槽（默认从左端红旗 0..6 依次排开；指定槽位被占时吸附最近空槽） */
function resolveTargetStickSlot(slots: readonly boolean[], preferred: number): number {
  if (preferred >= 0 && preferred < slots.length && !slots[preferred]) {
    return preferred;
  }
  if (preferred >= 0 && preferred < slots.length) {
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < slots.length; i += 1) {
      if (!slots[i]) {
        const d = Math.abs(i - preferred);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
    }
    return best;
  }
  return slots.findIndex((v) => !v);
}

/** 找到木棍上要拿走的槽位（指定槽有钉则拿指定槽，否则拿最右侧的一颗） */
function resolveSourceStickSlot(slots: readonly boolean[], preferred: number): number {
  if (preferred >= 0 && preferred < slots.length && slots[preferred]) {
    return preferred;
  }
  for (let i = slots.length - 1; i >= 0; i -= 1) {
    if (slots[i]) return i;
  }
  return -1;
}

/** 找到地盘目标空孔（支持插进任意指定空孔；若指定孔已满则吸附最近空孔） */
function resolveTargetHole(holes: readonly boolean[], preferred: number): number {
  if (preferred >= 0 && preferred < holes.length && !holes[preferred]) {
    return preferred;
  }
  if (preferred >= 0 && preferred < holes.length) {
    const pr = Math.floor(preferred / 10);
    const pc = preferred % 10;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < holes.length; i += 1) {
      if (!holes[i]) {
        const r = Math.floor(i / 10);
        const c = i % 10;
        const dist = Math.hypot(r - pr, c - pc);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
    }
    return best;
  }
  return holes.findIndex((v) => !v);
}

function resolveSourceHole(holes: readonly boolean[], preferred: number): number {
  if (preferred >= 0 && preferred < holes.length && holes[preferred]) {
    return preferred;
  }
  for (let i = holes.length - 1; i >= 0; i -= 1) {
    if (holes[i]) return i;
  }
  return -1;
}

/**
 * 从格子事件时间轴自动分析出回合书签 (RoundBookmark[]) 与双方课堂观察指标 (SideStats)
 */
export function analyzeTimeline(
  timeline: readonly GridEvent[],
  pegsPerSide: number
): { rounds: RoundBookmark[]; stats: [SideStats, SideStats] } {
  const stats: [SideStats, SideStats] = [emptyStats(), emptyStats()];
  const rounds: RoundBookmark[] = [];

  const stick = [
    Array.from({ length: STICK_SLOTS }, () => false),
    Array.from({ length: STICK_SLOTS }, () => false)
  ];
  const holes = [
    Array.from({ length: pegsPerSide }, () => false),
    Array.from({ length: pegsPerSide }, () => false)
  ];

  let curStart = 0;
  let curRolls: number[] = [];
  let peakStick: [number, number] = [0, 0];
  let hadStickActivity = false;
  let startPlanted: [number, number] = [0, 0];
  let newHoles: [number[], number[]] = [[], []];
  let directMoves = 0;

  const flushRound = (endStep: number) => {
    const endPlanted: [number, number] = [countTrue(holes[0]), countTrue(holes[1])];
    const delta: [number, number] = [
      Math.max(0, endPlanted[0] - startPlanted[0]),
      Math.max(0, endPlanted[1] - startPlanted[1])
    ];
    if (!hadStickActivity && delta[0] === 0 && delta[1] === 0) {
      return;
    }

    const roundNo = rounds.length + 1;
    const directCompare = !hadStickActivity && directMoves > 0 && (delta[0] > 0 || delta[1] > 0);
    let outcome: SideIndex | "tie" | "mixed" = "tie";
    if (delta[0] > 0 && delta[1] === 0) outcome = 0;
    else if (delta[1] > 0 && delta[0] === 0) outcome = 1;
    else if (delta[0] === 0 && delta[1] === 0) outcome = "tie";
    else outcome = "mixed";

    let tag: string | null = null;

    if (directCompare) {
      tag = "直接看数比大小";
      if (outcome === 0) stats[0].directCompareCount += 1;
      if (outcome === 1) stats[1].directCompareCount += 1;
    }

    // 统计按数取物（对比本轮最近两次掷出的数字与木棍峰值）
    if (hadStickActivity && curRolls.length >= 2) {
      const rPair = curRolls.slice(-2);
      const sortedRolls = [...rPair].sort((a, b) => a - b);
      const sortedPeaks = [...peakStick].sort((a, b) => a - b);
      if (sortedRolls[0] === sortedPeaks[0] && sortedRolls[1] === sortedPeaks[1]) {
        stats[0].takeCorrect += 1;
        stats[1].takeCorrect += 1;
      } else {
        // 找出偏差侧（无法区分哪侧掷的时仅温和标记一次）
        if (!rPair.includes(peakStick[0]) && peakStick[0] > 0) stats[0].takeWrong += 1;
        else stats[0].takeCorrect += 1;
        if (!rPair.includes(peakStick[1]) && peakStick[1] > 0) stats[1].takeWrong += 1;
        else stats[1].takeCorrect += 1;
        tag = tag ?? `按数取物偏差(掷${rPair.join("/")}摆${peakStick.join(":")})`;
      }
    } else if (hadStickActivity && (peakStick[0] > 0 || peakStick[1] > 0)) {
      if (peakStick[0] > 0) stats[0].takeCorrect += 1;
      if (peakStick[1] > 0) stats[1].takeCorrect += 1;
    }

    // 统计比较与插/收规则是否正确
    if (hadStickActivity && peakStick[0] > 0 && peakStick[1] > 0) {
      if (peakStick[0] === peakStick[1]) {
        if (outcome === "tie") {
          stats[0].judgeCorrect += 1;
          stats[1].judgeCorrect += 1;
          tag = tag ?? `平局(${peakStick[0]}:${peakStick[1]})收回重掷`;
        } else {
          if (delta[0] > 0) stats[0].judgeWrong += 1;
          if (delta[1] > 0) stats[1].judgeWrong += 1;
          tag = "一样多误插地盘";
        }
      } else {
        const expectedWinner: SideIndex = peakStick[0] > peakStick[1] ? 0 : 1;
        if (outcome === expectedWinner) {
          stats[0].judgeCorrect += 1;
          stats[1].judgeCorrect += 1;
        } else {
          stats[other(expectedWinner)].judgeWrong += 1;
          tag = "少的一方误插或未按多者插";
        }
      }
    } else if (directCompare && curRolls.length >= 2) {
      const rMax = Math.max(...curRolls.slice(-2));
      const winDelta = outcome === 0 ? delta[0] : outcome === 1 ? delta[1] : 0;
      if (winDelta === rMax) {
        stats[0].judgeCorrect += 1;
        stats[1].judgeCorrect += 1;
      }
    }

    rounds.push({
      roundNo,
      startStep: curStart,
      endStep,
      rolls: [...curRolls],
      peakStick: [peakStick[0], peakStick[1]],
      plantedDelta: delta,
      plantedHoles: [[...newHoles[0]], [...newHoles[1]]],
      outcome,
      directCompare,
      tag
    });

    curStart = endStep;
    curRolls = [];
    peakStick = [0, 0];
    hadStickActivity = false;
    startPlanted = [endPlanted[0], endPlanted[1]];
    newHoles = [[], []];
    directMoves = 0;
  };

  for (let idx = 0; idx < timeline.length; idx += 1) {
    const ev = timeline[idx];
    if (ev.kind === "roll") {
      // 如果上一轮直接从盘子插了钉但没有走木棍，遇到新掷骰就结算上一轮
      const curPlanted0 = countTrue(holes[0]);
      const curPlanted1 = countTrue(holes[1]);
      if (
        countTrue(stick[0]) === 0 &&
        countTrue(stick[1]) === 0 &&
        (curPlanted0 > startPlanted[0] || curPlanted1 > startPlanted[1])
      ) {
        flushRound(idx);
      }
      if (curRolls.length === 0 && !hadStickActivity) {
        curStart = idx;
      }
      curRolls.push(ev.value);
    } else if (ev.kind === "move") {
      const s = ev.side;
      if (ev.from.zone === "stick") stick[s][ev.from.index] = false;
      else if (ev.from.zone === "hole") holes[s][ev.from.index] = false;

      if (ev.to.zone === "stick") {
        stick[s][ev.to.index] = true;
        hadStickActivity = true;
      } else if (ev.to.zone === "hole") {
        holes[s][ev.to.index] = true;
        if (!newHoles[s].includes(ev.to.index)) newHoles[s].push(ev.to.index);
        if (ev.from.zone === "dish") directMoves += 1;
      }

      const st0 = countTrue(stick[0]);
      const st1 = countTrue(stick[1]);
      if (st0 > peakStick[0]) peakStick[0] = st0;
      if (st1 > peakStick[1]) peakStick[1] = st1;

      // 当木棍曾摆过双方插钉（或一方摆过且已插进地盘），现在双方木棍都收空了 → 自动生成一轮书签！
      const anyPlanted = countTrue(holes[0]) > startPlanted[0] || countTrue(holes[1]) > startPlanted[1];
      if (hadStickActivity && st0 === 0 && st1 === 0 && (anyPlanted || (peakStick[0] > 0 && peakStick[1] > 0))) {
        flushRound(idx + 1);
      }
    }
  }

  // 收尾：若末尾有直接插钉或已完成终局但尚未归档成轮，补齐最后一轮书签
  if (
    countTrue(holes[0]) > startPlanted[0] ||
    countTrue(holes[1]) > startPlanted[1] ||
    (hadStickActivity && (peakStick[0] > 0 || peakStick[1] > 0))
  ) {
    flushRound(timeline.length);
  }

  return { rounds, stats };
}

/**
 * 3D 回放核心纯函数：给定对局与目标步数 step (0..timeline.length)，
 * 100% 精确还原该时刻的木盘余量、木棍7槽状态、地盘20孔坐标与刚发生的动作。
 */
export function replayBoardAt(match: MatchState, step: number): ReplayBoardSnapshot {
  const totalSteps = match.timeline.length;
  const clamped = Math.max(0, Math.min(totalSteps, Math.round(step)));
  const pegs = match.config.pegsPerSide;

  const colors: [PegColor, PegColor] = ["red", "yellow"];
  const dishCount: [number, number] = [pegs, pegs];
  const stickSlots: [boolean[], boolean[]] = [
    Array.from({ length: STICK_SLOTS }, () => false),
    Array.from({ length: STICK_SLOTS }, () => false)
  ];
  const holes: [boolean[], boolean[]] = [
    Array.from({ length: pegs }, () => false),
    Array.from({ length: pegs }, () => false)
  ];
  let rollerValue: number | null = null;
  let lastEvent: GridEvent | null = null;

  for (let i = 0; i < clamped; i += 1) {
    const ev = match.timeline[i];
    lastEvent = ev;
    if (ev.kind === "swap_colors") {
      const tmp = colors[0];
      colors[0] = colors[1];
      colors[1] = tmp;
    } else if (ev.kind === "roll") {
      rollerValue = ev.value;
    } else if (ev.kind === "move") {
      const s = ev.side;
      if (ev.from.zone === "dish") dishCount[s] = Math.max(0, dishCount[s] - 1);
      else if (ev.from.zone === "stick") stickSlots[s][ev.from.index] = false;
      else if (ev.from.zone === "hole") holes[s][ev.from.index] = false;

      if (ev.to.zone === "dish") dishCount[s] = Math.min(pegs, dishCount[s] + 1);
      else if (ev.to.zone === "stick") stickSlots[s][ev.to.index] = true;
      else if (ev.to.zone === "hole") holes[s][ev.to.index] = true;

      const remHoles = Math.max(0, pegs - countTrue(holes[s]));
      const cap = remHoles === 0 ? 0 : Math.max(remHoles, match.config.maxRoll);
      dishCount[s] = Math.max(0, cap - countTrue(stickSlots[s]));
    }
  }

  return {
    step: clamped,
    totalSteps,
    colors,
    dishCount,
    stickSlots,
    holes,
    plantedCount: [countTrue(holes[0]), countTrue(holes[1])],
    stickCount: [countTrue(stickSlots[0]), countTrue(stickSlots[1])],
    rollerValue,
    lastEvent
  };
}

function syncDerivedAnalysis(state: MatchState, now: number) {
  const prevRoundCount = state.rounds.length;
  const { rounds, stats } = analyzeTimeline(state.timeline, state.config.pegsPerSide);
  state.rounds = rounds;
  for (const sIdx of [0, 1] as SideIndex[]) {
    const helpKeep = state.sides[sIdx].stats.helpCount;
    state.sides[sIdx].stats = { ...stats[sIdx], helpCount: helpKeep };
  }

  if (rounds.length > prevRoundCount) {
    const latest = rounds[rounds.length - 1];
    if (latest?.tag) {
      if (latest.tag.startsWith("直接看数")) {
        addAlert(state, "direct_compare", latest.outcome === 0 || latest.outcome === 1 ? latest.outcome : null, now, latest.tag);
      } else if (latest.tag.includes("取物偏差")) {
        addAlert(state, "take_mismatch", null, now, latest.tag);
      } else if (latest.tag.includes("误插")) {
        addAlert(state, "rule_slip", null, now, latest.tag);
      }
    }
  }
}

function returnAllStickToDish(state: MatchState, now: number) {
  for (const sIdx of [0, 1] as SideIndex[]) {
    const s = state.sides[sIdx];
    for (let i = s.stickSlots.length - 1; i >= 0; i -= 1) {
      if (s.stickSlots[i]) {
        s.stickSlots[i] = false;
        s.dishCount = Math.min(state.config.pegsPerSide, s.dishCount + 1);
        state.seq += 1;
        state.timeline.push({
          seq: state.seq,
          at: now,
          kind: "move",
          side: sIdx,
          from: { zone: "stick", index: i },
          to: { zone: "dish" }
        });
      }
    }
  }
}

function refreshDishSupply(state: MatchState) {
  for (const sIdx of [0, 1] as SideIndex[]) {
    const s = state.sides[sIdx];
    const remainingHoles = Math.max(0, state.config.pegsPerSide - plantedOf(s));
    // 插满全部地盘孔（remainingHoles === 0）时木盘必须归零，符合“一方盘子用完即结束”的规则；
    // 未满时至少保留 maxRoll 颗防残局死锁
    const capacity = remainingHoles === 0 ? 0 : Math.max(remainingHoles, state.config.maxRoll);
    s.dishCount = Math.max(0, capacity - stickOf(s));
  }
}

function checkAutoFinish(state: MatchState, now: number) {
  const full0 = plantedOf(state.sides[0]) >= state.config.pegsPerSide;
  const full1 = plantedOf(state.sides[1]) >= state.config.pegsPerSide;
  if (full0 || full1) {
    returnAllStickToDish(state, now);
    refreshDishSupply(state);
    state.phase = "finished";
    state.endedBy = "pegs";
    state.winner = territoryWinner(state);
    syncDerivedAnalysis(state, now);
  }
}

export function reduceMatch(prev: MatchState, action: MatchAction, ctx: ReduceContext): ReduceResult {
  const state = structuredClone(prev);
  const fail = (error: string): ReduceResult => ({ state: prev, error });
  const now = ctx.now;

  switch (action.type) {
    case "pick_kid": {
      if (state.phase !== "seat") return fail("已经入座开始游戏啦");
      const side = state.sides[action.side];
      const kid = ctx.kids.find((k) => k.id === action.kidId);
      if (!kid && action.kidId !== "teacher") return fail("没有找到这位小朋友");
      if (state.preassigned) {
        if (side.kidId !== action.kidId) return fail("请点自己对应的头像入座哦");
        side.seated = true;
      } else {
        const opp = state.sides[other(action.side)];
        if (opp.kidId === action.kidId) return fail("这位小朋友已经坐在旁边座位啦");
        if (ctx.kidIdsTakenElsewhere?.has(action.kidId)) {
          return fail("这位小朋友已经在别的平板入座啦");
        }
        side.kidId = action.kidId;
        side.seated = true;
      }
      if (state.sides[0].kidId && state.sides[0].seated && state.sides[1].kidId && state.sides[1].seated) {
        state.phase = "play";
      }
      break;
    }

    case "unpick_kid": {
      if (state.phase !== "seat") return fail("已经开始游戏，如需换人请找老师");
      const side = state.sides[action.side];
      if (state.preassigned) {
        side.seated = false;
      } else {
        side.kidId = null;
        side.seated = false;
      }
      break;
    }

    case "swap_colors": {
      const c0 = state.sides[0].color;
      state.sides[0].color = state.sides[1].color;
      state.sides[1].color = c0;
      state.seq += 1;
      state.timeline.push({ seq: state.seq, at: now, kind: "swap_colors" });
      break;
    }

    case "roll": {
      if (state.phase !== "play") return fail("请先入座开始游戏");
      const forced = action.forcedValue;
      const val =
        typeof forced === "number" && forced >= 1 && forced <= state.config.maxRoll
          ? Math.round(forced)
          : 1 + Math.min(state.config.maxRoll - 1, Math.floor(ctx.rng() * state.config.maxRoll));
      state.rollerValue = val;
      state.rollSeq += 1;
      state.recentRolls = [...state.recentRolls.slice(-1), val];
      state.seq += 1;
      state.timeline.push({
        seq: state.seq,
        at: now,
        kind: "roll",
        value: val,
        bySide: action.bySide ?? null
      });
      syncDerivedAnalysis(state, now);
      break;
    }

    case "move_peg": {
      if (state.phase !== "play") return fail("游戏尚未开始或已结束");
      const s = state.sides[action.side];
      const { from, to } = action;
      if (from.zone === "dish" && to.zone === "dish") break;

      // 1) 校验并确定源位置
      let resolvedFrom: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
      if (from.zone === "dish") {
        if (s.dishCount <= 0) return fail("盘子里的插钉已经拿完啦");
        resolvedFrom = { zone: "dish" };
      } else if (from.zone === "stick") {
        const srcIdx = resolveSourceStickSlot(s.stickSlots, from.index);
        if (srcIdx < 0) return fail("木棍旁没有可移动的插钉");
        resolvedFrom = { zone: "stick", index: srcIdx };
      } else {
        const srcIdx = resolveSourceHole(s.holes, from.index);
        if (srcIdx < 0) return fail("这个孔里没有插钉");
        resolvedFrom = { zone: "hole", index: srcIdx };
      }

      // 先临时腾出源位置（支持同一区域内换槽/换孔）
      if (resolvedFrom.zone === "dish") s.dishCount -= 1;
      else if (resolvedFrom.zone === "stick") s.stickSlots[resolvedFrom.index] = false;
      else s.holes[resolvedFrom.index] = false;

      // 2) 校验并确定目标位置
      let resolvedTo: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
      if (to.zone === "dish") {
        s.dishCount = Math.min(state.config.pegsPerSide, s.dishCount + 1);
        resolvedTo = { zone: "dish" };
      } else if (to.zone === "stick") {
        const dstIdx = resolveTargetStickSlot(s.stickSlots, to.index);
        if (dstIdx < 0) return fail("木棍旁最多排 7 颗插钉哦");
        s.stickSlots[dstIdx] = true;
        resolvedTo = { zone: "stick", index: dstIdx };
      } else {
        const dstIdx = resolveTargetHole(s.holes, to.index);
        if (dstIdx < 0) return fail("地盘已经全部插满啦");
        s.holes[dstIdx] = true;
        resolvedTo = { zone: "hole", index: dstIdx };
      }

      // 若起止完全相同则无须记录
      if (
        resolvedFrom.zone === resolvedTo.zone &&
        (resolvedFrom.zone === "dish" ||
          ("index" in resolvedFrom && "index" in resolvedTo && resolvedFrom.index === resolvedTo.index))
      ) {
        return { state: prev };
      }

      state.seq += 1;
      state.timeline.push({
        seq: state.seq,
        at: now,
        kind: "move",
        side: action.side,
        from: resolvedFrom,
        to: resolvedTo
      });

      refreshDishSupply(state);
      syncDerivedAnalysis(state, now);
      checkAutoFinish(state, now);
      break;
    }

    case "toggle_beams": {
      state.showGuideBeams = typeof action.on === "boolean" ? action.on : !state.showGuideBeams;
      break;
    }

    case "finish_game": {
      if (state.phase === "finished") break;
      returnAllStickToDish(state, now);
      refreshDishSupply(state);
      state.phase = "finished";
      state.endedBy = plantedOf(state.sides[0]) >= state.config.pegsPerSide || plantedOf(state.sides[1]) >= state.config.pegsPerSide ? "pegs" : "kid";
      state.winner = territoryWinner(state);
      syncDerivedAnalysis(state, now);
      break;
    }

    case "help": {
      const s = state.sides[action.side];
      if (action.on && !s.needsHelp) {
        s.stats.helpCount += 1;
        addAlert(state, "help", action.side, now, "小朋友点击求助");
      }
      s.needsHelp = action.on;
      break;
    }

    case "t_seat_skip": {
      if (state.phase === "seat") {
        state.sides[0].seated = true;
        state.sides[1].seated = true;
        state.phase = "play";
      }
      break;
    }

    case "t_clear_stick": {
      if (state.phase === "play") {
        returnAllStickToDish(state, now);
        refreshDishSupply(state);
        syncDerivedAnalysis(state, now);
        checkAutoFinish(state, now);
      }
      break;
    }

    case "t_end": {
      if (state.phase === "finished") break;
      returnAllStickToDish(state, now);
      refreshDishSupply(state);
      state.phase = "finished";
      state.endedBy = "teacher";
      state.winner = territoryWinner(state);
      syncDerivedAnalysis(state, now);
      break;
    }

    case "t_restart": {
      const fresh = createMatch({
        tablet: state.tablet,
        config: state.config,
        now,
        preassigned: state.preassigned ? [state.sides[0].kidId ?? "", state.sides[1].kidId ?? ""] : null
      });
      fresh.sides[0].kidId = state.sides[0].kidId;
      fresh.sides[1].kidId = state.sides[1].kidId;
      const bothHaveKids = Boolean(fresh.sides[0].kidId && fresh.sides[1].kidId);
      fresh.sides[0].seated = Boolean(fresh.sides[0].kidId);
      fresh.sides[1].seated = Boolean(fresh.sides[1].kidId);
      fresh.phase = bothHaveKids ? "play" : "seat";
      fresh.pinned = state.pinned;
      fresh.version = state.version + 1;
      fresh.seq = state.seq + 1;
      return { state: fresh };
    }

    case "t_pin": {
      state.pinned = action.pinned;
      state.version += 1;
      state.updatedAt = now;
      return { state };
    }

    case "t_seen_alerts": {
      for (const a of state.alerts) a.seen = true;
      state.version += 1;
      return { state };
    }

    case "t_clear_help": {
      state.sides[action.side].needsHelp = false;
      state.version += 1;
      return { state };
    }

    default:
      return fail("未知操作");
  }

  state.idleAlerted = false;
  state.version += 1;
  state.updatedAt = now;
  state.lastActionAt = now;
  return { state };
}

export function isSetup(state: MatchState): boolean {
  return state.phase === "seat";
}

export function isPlaying(state: MatchState): boolean {
  return state.phase === "play";
}

/** 是否已有一方把地盘全部插满（但另一方木棍上可能还留着插钉未收） */
export function hasOneSideFilledAllHoles(state: MatchState): boolean {
  return (
    plantedOf(state.sides[0]) >= state.config.pegsPerSide ||
    plantedOf(state.sides[1]) >= state.config.pegsPerSide
  );
}

export function checkIdle(state: MatchState, now: number, idleMs = 75_000): MatchState | null {
  if (state.idleAlerted) return null;
  if (state.phase === "finished") return null;
  if (now - state.lastActionAt < idleMs) return null;
  const next = structuredClone(state);
  next.idleAlerted = true;
  addAlert(next, "idle", null, now, "超过1分钟未操作");
  next.version += 1;
  next.updatedAt = now;
  return next;
}
