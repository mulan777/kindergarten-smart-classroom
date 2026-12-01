import type {
  AlertKind,
  Feedback,
  FeedbackKind,
  GameConfig,
  GameNo,
  Judgement,
  Kid,
  MatchAction,
  MatchState,
  SideIndex,
  SideState,
  SideStats
} from "./types";

export interface ReduceContext {
  now: number;
  /** 返回 [0,1) 的随机数；服务端用 Math.random，测试可注入 */
  rng: () => number;
  /** 当前所有孩子 */
  kids: Kid[];
  /** 其他平板上已被选走的孩子（第一局自选时不能重复） */
  kidIdsTakenElsewhere?: Set<string>;
}

export interface ReduceResult {
  state: MatchState;
  error?: string;
}

export const MAX_SLOTS = 7;

export function gameConfigFor(gameNo: GameNo, pegsPerSide: number): GameConfig {
  return gameNo === 1
    ? { gameNo, roller: "dice", maxRoll: 6, pegsPerSide }
    : { gameNo, roller: "spinner", maxRoll: 7, pegsPerSide };
}

export function emptyStats(): SideStats {
  return { takeCorrect: 0, takeWrong: 0, judgeCorrect: 0, judgeWrong: 0, finalCorrect: 0, finalWrong: 0, helpCount: 0 };
}

function emptySide(kidId: string | null = null): SideState {
  return {
    kidId,
    confirmed: false,
    role: null,
    color: null,
    planted: 0,
    taken: 0,
    roll: null,
    takeConfirmed: false,
    takeWrongThisRound: 0,
    judgement: null,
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
    sides: [emptySide(preassigned?.[0] ?? null), emptySide(preassigned?.[1] ?? null)],
    phase: "pick_kid",
    first: null,
    turn: null,
    roundNo: 0,
    judgeAttempts: 0,
    showMatchLines: false,
    revealAnswer: false,
    feedback: null,
    history: [],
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

export function other(side: SideIndex): SideIndex {
  return side === 0 ? 1 : 0;
}

/** 盘子里还能取的插钉（每回合总够按骰子/转盘点数取满 7 颗，不会因盘子不够导致无法按数取物或平局死锁） */
export function supplyOf(state: MatchState, side: SideIndex): number {
  const s = state.sides[side];
  const remainingHoles = Math.max(0, state.config.pegsPerSide - s.planted);
  const basketCapacity = Math.max(remainingHoles, state.config.maxRoll);
  return Math.max(0, basketCapacity - s.taken);
}

/** 本回合这一方应该取几颗：严格等于掷出/转出的点数（保证按数取物、一一对应一致） */
export function requiredTake(state: MatchState, side: SideIndex): number {
  const s = state.sides[side];
  return s.roll ?? 0;
}

/** 正确判断：站在 side 这一方看 a 和 b */
export function correctJudgement(mine: number, theirs: number): Judgement {
  if (mine > theirs) return "me_more";
  if (mine < theirs) return "me_less";
  return "same";
}

export function roundWinner(state: MatchState): SideIndex | "tie" {
  const a = state.sides[0].taken;
  const b = state.sides[1].taken;
  if (a === b) return "tie";
  return a > b ? 0 : 1;
}

export function territoryWinner(state: MatchState): SideIndex | "tie" {
  const a = state.sides[0].planted;
  const b = state.sides[1].planted;
  if (a === b) return "tie";
  return a > b ? 0 : 1;
}

function clone(state: MatchState): MatchState {
  return structuredClone(state);
}

function setFeedback(state: MatchState, kind: FeedbackKind, now: number, side: SideIndex | null = null, wrongSides?: SideIndex[]) {
  state.seq += 1;
  const feedback: Feedback = { id: state.seq, kind, side, at: now };
  if (wrongSides) feedback.wrongSides = wrongSides;
  state.feedback = feedback;
}

function addAlert(state: MatchState, kind: AlertKind, side: SideIndex | null, now: number) {
  state.seq += 1;
  state.alerts.push({
    id: state.seq,
    kind,
    side,
    kidId: side == null ? null : state.sides[side].kidId,
    at: now,
    seen: false
  });
  if (state.alerts.length > 30) state.alerts.splice(0, state.alerts.length - 30);
}

function resetRoundFields(state: MatchState) {
  for (const s of state.sides) {
    s.taken = 0;
    s.roll = null;
    s.takeConfirmed = false;
    s.takeWrongThisRound = 0;
    s.judgement = null;
  }
  state.judgeAttempts = 0;
  state.showMatchLines = false;
  state.revealAnswer = false;
}

function startNextRound(state: MatchState) {
  resetRoundFields(state);
  state.roundNo += 1;
  if (state.roundNo > 1 && state.first != null) {
    // 轮流先掷
    state.first = other(state.first);
  }
  state.turn = state.first;
  state.phase = "roll";
}

function recordRound(state: MatchState, winner: SideIndex | "tie", now: number) {
  state.history.push({
    roundNo: state.roundNo,
    rolls: [state.sides[0].roll ?? 0, state.sides[1].roll ?? 0],
    taken: [state.sides[0].taken, state.sides[1].taken],
    winner,
    judgeAttempts: state.judgeAttempts + 1,
    at: now
  });
}

function enterFinalJudge(state: MatchState, endedBy: "pegs" | "teacher") {
  for (const s of state.sides) {
    s.taken = 0;
    s.roll = null;
    s.judgement = null;
    s.takeConfirmed = false;
  }
  state.judgeAttempts = 0;
  state.showMatchLines = false;
  state.revealAnswer = false;
  state.turn = null;
  state.endedBy = endedBy;
  state.winner = territoryWinner(state);
  state.phase = "final_judge";
}

function bothKidsReady(state: MatchState): boolean {
  return state.sides.every((s) => s.kidId && s.confirmed);
}

function afterSetupProgress(state: MatchState) {
  if (state.phase === "pick_kid" && bothKidsReady(state)) state.phase = "pick_role";
  if (state.phase === "pick_role" && state.sides.every((s) => s.role)) state.phase = "pick_color";
  if (state.phase === "pick_color" && state.sides.every((s) => s.color)) state.phase = "pick_first";
}

const ACTIVE_SIDE_PHASES = new Set(["roll", "take", "plant"]);

/**
 * 纯函数状态机：服务端权威执行，3D 演示在浏览器本地也用它。
 */
export function reduceMatch(prev: MatchState, action: MatchAction, ctx: ReduceContext): ReduceResult {
  const state = clone(prev);
  const fail = (error: string): ReduceResult => ({ state: prev, error });
  const now = ctx.now;

  switch (action.type) {
    case "pick_kid": {
      if (state.phase !== "pick_kid") return fail("现在不能选头像");
      const side = state.sides[action.side];
      const kid = ctx.kids.find((k) => k.id === action.kidId);
      if (!kid) return fail("没有这个小朋友");
      if (state.preassigned) {
        if (side.kidId !== action.kidId) return fail("这不是你的位置哦");
        side.confirmed = true;
      } else {
        const otherSide = state.sides[other(action.side)];
        if (otherSide.kidId === action.kidId) return fail("这个小朋友已经在对面啦");
        if (ctx.kidIdsTakenElsewhere?.has(action.kidId)) return fail("这个小朋友在别的平板上");
        side.kidId = action.kidId;
        side.confirmed = true;
      }
      afterSetupProgress(state);
      break;
    }
    case "unpick_kid": {
      if (state.phase !== "pick_kid") return fail("现在不能换人");
      const side = state.sides[action.side];
      if (state.preassigned) side.confirmed = false;
      else {
        side.kidId = null;
        side.confirmed = false;
      }
      break;
    }
    case "pick_role": {
      if (state.phase !== "pick_role") return fail("现在不能选角色");
      const otherSide = state.sides[other(action.side)];
      if (otherSide.role === action.role) return fail("对面已经选了");
      state.sides[action.side].role = action.role;
      afterSetupProgress(state);
      break;
    }
    case "pick_color": {
      if (state.phase !== "pick_color") return fail("现在不能选颜色");
      const otherSide = state.sides[other(action.side)];
      if (otherSide.color === action.color) return fail("对面已经选了这个颜色");
      state.sides[action.side].color = action.color;
      afterSetupProgress(state);
      break;
    }
    case "pick_first": {
      if (state.phase !== "pick_first") return fail("现在不能选谁先");
      state.first = action.side;
      state.roundNo = 0;
      startNextRound(state);
      break;
    }
    case "roll": {
      if (state.phase !== "roll" || state.turn !== action.side) return fail("还没轮到你");
      const s = state.sides[action.side];
      s.roll = 1 + Math.floor(ctx.rng() * state.config.maxRoll);
      if (s.roll > state.config.maxRoll) s.roll = state.config.maxRoll;
      s.taken = 0;
      s.takeConfirmed = false;
      s.takeWrongThisRound = 0;
      state.phase = "take";
      setFeedback(state, "rolled", now, action.side);
      break;
    }
    case "take_add": {
      if (state.phase !== "take" || state.turn !== action.side) return fail("还没轮到你");
      const s = state.sides[action.side];
      if (supplyOf(state, action.side) <= 0) return fail("盘子里没有插钉了");
      if (s.taken >= MAX_SLOTS) return fail("木棍旁放满啦");
      s.taken += 1;
      break;
    }
    case "take_remove": {
      if (state.phase !== "take" || state.turn !== action.side) return fail("还没轮到你");
      const s = state.sides[action.side];
      if (s.taken <= 0) return fail("木棍旁没有插钉");
      s.taken -= 1;
      break;
    }
    case "take_confirm": {
      if (state.phase !== "take" || state.turn !== action.side) return fail("还没轮到你");
      const s = state.sides[action.side];
      const need = requiredTake(state, action.side);
      if (s.taken !== need) {
        s.stats.takeWrong += 1;
        s.takeWrongThisRound += 1;
        setFeedback(state, "take_wrong", now, action.side);
        addAlert(state, "take_wrong", action.side, now);
        break;
      }
      if (s.takeWrongThisRound === 0) s.stats.takeCorrect += 1;
      s.takeConfirmed = true;
      setFeedback(state, "take_ok", now, action.side);
      advanceAfterTake(state, action.side);
      break;
    }
    case "judge": {
      if (state.phase !== "judge") return fail("现在不用比");
      const s = state.sides[action.side];
      if (s.judgement) return fail("你已经说过啦");
      s.judgement = action.judgement;
      if (state.sides.every((x) => x.judgement)) resolveJudge(state, now);
      break;
    }
    case "plant": {
      if (state.phase !== "plant" || state.turn !== action.side) return fail("不是你插");
      const s = state.sides[action.side];
      if (s.taken <= 0) return fail("没有要插的插钉");
      s.taken -= 1;
      s.planted = Math.min(state.config.pegsPerSide, s.planted + 1);
      if (s.planted >= state.config.pegsPerSide) {
        s.taken = 0;
        state.sides[other(action.side)].taken = 0;
        setFeedback(state, "planted_all", now, action.side);
        enterFinalJudge(state, "pegs");
      } else if (s.taken === 0) {
        // 少的一方插钉回到盘子里
        const loser = state.sides[other(action.side)];
        loser.taken = 0;
        setFeedback(state, "planted_all", now, action.side);
        startNextRound(state);
      }
      break;
    }
    case "next_round": {
      if (state.phase !== "tie") return fail("现在不能重掷");
      startNextRound(state);
      break;
    }
    case "final_judge": {
      if (state.phase !== "final_judge") return fail("现在不用比地盘");
      const s = state.sides[action.side];
      if (s.judgement) return fail("你已经说过啦");
      s.judgement = action.judgement;
      if (state.sides.every((x) => x.judgement)) resolveFinal(state, now);
      break;
    }
    case "help": {
      const s = state.sides[action.side];
      if (action.on && !s.needsHelp) {
        s.stats.helpCount += 1;
        addAlert(state, "help", action.side, now);
      }
      s.needsHelp = action.on;
      break;
    }
    case "t_skip": {
      teacherSkip(state, now, ctx);
      break;
    }
    case "t_end": {
      if (state.phase === "finished" || state.phase === "final_judge") break;
      if (["pick_kid", "pick_role", "pick_color", "pick_first"].includes(state.phase)) {
        state.phase = "finished";
        state.endedBy = "teacher";
        state.winner = null;
      } else {
        enterFinalJudge(state, "teacher");
      }
      break;
    }
    case "t_restart": {
      const fresh = createMatch({
        tablet: state.tablet,
        config: state.config,
        now,
        preassigned: state.preassigned ? [state.sides[0].kidId ?? "", state.sides[1].kidId ?? ""] : null
      });
      if (!state.preassigned) {
        fresh.sides[0].kidId = state.sides[0].kidId;
        fresh.sides[1].kidId = state.sides[1].kidId;
      }
      fresh.sides[0].confirmed = Boolean(state.sides[0].kidId);
      fresh.sides[1].confirmed = Boolean(state.sides[1].kidId);
      fresh.version = state.version + 1;
      fresh.seq = state.seq + 1;
      afterSetupProgress(fresh);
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

  if (ACTIVE_SIDE_PHASES.has(state.phase) || state.phase === "judge" || state.phase === "final_judge") {
    state.idleAlerted = false;
  }
  state.version += 1;
  state.updatedAt = now;
  state.lastActionAt = now;
  return { state };
}

function advanceAfterTake(state: MatchState, side: SideIndex) {
  const o = other(side);
  if (state.sides[o].roll == null) {
    state.turn = o;
    state.phase = "roll";
  } else {
    state.turn = null;
    state.phase = "judge";
    for (const s of state.sides) s.judgement = null;
  }
}

function resolveJudge(state: MatchState, now: number) {
  const a = state.sides[0].taken;
  const b = state.sides[1].taken;
  const wrong: SideIndex[] = [];
  ([0, 1] as SideIndex[]).forEach((i) => {
    const s = state.sides[i];
    const mine = i === 0 ? a : b;
    const theirs = i === 0 ? b : a;
    if (s.judgement === correctJudgement(mine, theirs)) s.stats.judgeCorrect += 1;
    else {
      s.stats.judgeWrong += 1;
      wrong.push(i);
    }
  });

  if (wrong.length > 0 && state.judgeAttempts < 1) {
    state.judgeAttempts += 1;
    state.showMatchLines = true;
    for (const s of state.sides) s.judgement = null;
    setFeedback(state, "judge_wrong", now, null, wrong);
    for (const i of wrong) addAlert(state, "judge_wrong", i, now);
    return;
  }

  if (wrong.length > 0) {
    state.revealAnswer = true;
    state.showMatchLines = true;
    setFeedback(state, "judge_reveal", now, null, wrong);
    for (const i of wrong) addAlert(state, "judge_wrong", i, now);
  } else {
    setFeedback(state, "judge_right", now, null);
  }
  settleRound(state, now);
}

function settleRound(state: MatchState, now: number) {
  const winner = roundWinner(state);
  recordRound(state, winner, now);
  if (winner === "tie") {
    for (const s of state.sides) s.taken = 0;
    state.turn = null;
    state.phase = "tie";
    if (state.feedback?.kind === "judge_right") setFeedback(state, "tie", now, null);
    return;
  }
  state.turn = winner;
  state.phase = "plant";
}

function resolveFinal(state: MatchState, now: number) {
  const a = state.sides[0].planted;
  const b = state.sides[1].planted;
  const wrong: SideIndex[] = [];
  ([0, 1] as SideIndex[]).forEach((i) => {
    const s = state.sides[i];
    const mine = i === 0 ? a : b;
    const theirs = i === 0 ? b : a;
    if (s.judgement === correctJudgement(mine, theirs)) s.stats.finalCorrect += 1;
    else {
      s.stats.finalWrong += 1;
      wrong.push(i);
    }
  });
  if (wrong.length > 0 && state.judgeAttempts < 1) {
    state.judgeAttempts += 1;
    state.showMatchLines = true;
    for (const s of state.sides) s.judgement = null;
    setFeedback(state, "final_wrong", now, null, wrong);
    for (const i of wrong) addAlert(state, "final_wrong", i, now);
    return;
  }
  if (wrong.length > 0) {
    state.revealAnswer = true;
    state.showMatchLines = true;
    setFeedback(state, "final_reveal", now, null, wrong);
  } else {
    setFeedback(state, "final_right", now, null);
  }
  state.winner = territoryWinner(state);
  state.phase = "finished";
}

function teacherSkip(state: MatchState, now: number, ctx: ReduceContext) {
  switch (state.phase) {
    case "pick_kid": {
      // 已经有孩子的位置直接确认
      for (const s of state.sides) if (s.kidId) s.confirmed = true;
      afterSetupProgress(state);
      break;
    }
    case "pick_role": {
      const [a, b] = state.sides;
      if (!a.role && !b.role) {
        a.role = "paipai";
        b.role = "maimai";
      } else if (!a.role) a.role = b.role === "paipai" ? "maimai" : "paipai";
      else if (!b.role) b.role = a.role === "paipai" ? "maimai" : "paipai";
      afterSetupProgress(state);
      break;
    }
    case "pick_color": {
      const [a, b] = state.sides;
      if (!a.color && !b.color) {
        a.color = "red";
        b.color = "yellow";
      } else if (!a.color) a.color = b.color === "red" ? "yellow" : "red";
      else if (!b.color) b.color = a.color === "red" ? "yellow" : "red";
      afterSetupProgress(state);
      break;
    }
    case "pick_first": {
      state.first = 0;
      state.roundNo = 0;
      startNextRound(state);
      break;
    }
    case "roll": {
      if (state.turn == null) break;
      const s = state.sides[state.turn];
      s.roll = 1 + Math.floor(ctx.rng() * state.config.maxRoll);
      state.phase = "take";
      setFeedback(state, "rolled", now, state.turn);
      break;
    }
    case "take": {
      if (state.turn == null) break;
      const side = state.turn;
      state.sides[side].taken = requiredTake(state, side);
      state.sides[side].takeConfirmed = true;
      setFeedback(state, "take_ok", now, side);
      advanceAfterTake(state, side);
      break;
    }
    case "judge": {
      state.revealAnswer = true;
      state.showMatchLines = true;
      setFeedback(state, "judge_reveal", now, null, []);
      settleRound(state, now);
      break;
    }
    case "plant": {
      if (state.turn == null) break;
      const s = state.sides[state.turn];
      s.planted = Math.min(state.config.pegsPerSide, s.planted + s.taken);
      s.taken = 0;
      state.sides[other(state.turn)].taken = 0;
      setFeedback(state, "planted_all", now, state.turn);
      if (s.planted >= state.config.pegsPerSide) enterFinalJudge(state, "pegs");
      else startNextRound(state);
      break;
    }
    case "tie": {
      startNextRound(state);
      break;
    }
    case "final_judge": {
      state.revealAnswer = true;
      state.showMatchLines = true;
      state.winner = territoryWinner(state);
      setFeedback(state, "final_reveal", now, null, []);
      state.phase = "finished";
      break;
    }
    default:
      break;
  }
}

/** 一局是否已经真正开始掷骰（用于老师端显示） */
export function isPlaying(state: MatchState): boolean {
  return ["roll", "take", "judge", "plant", "tie"].includes(state.phase);
}

export function isSetup(state: MatchState): boolean {
  return ["pick_kid", "pick_role", "pick_color", "pick_first"].includes(state.phase);
}

/** 服务端定时调用：长时间没人操作时给老师发提醒 */
export function checkIdle(state: MatchState, now: number, idleMs = 60_000): MatchState | null {
  if (state.idleAlerted) return null;
  if (state.phase === "finished") return null;
  if (now - state.lastActionAt < idleMs) return null;
  const next = clone(state);
  next.idleAlerted = true;
  const side = next.turn;
  addAlert(next, "idle", side, now);
  next.version += 1;
  next.updatedAt = now;
  return next;
}
