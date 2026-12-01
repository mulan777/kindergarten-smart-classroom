/**
 * 第16课《占地盘》（感知数的大小关系——7以内）核心类型 v3
 *
 * 完整课堂脉络：
 * ① intro   情境开场《派派和麦麦分果园》
 * ② demo    规则介绍与师生 3D 同台真示范
 * ③ game1   第一局合作游戏（1–6 数字骰子 + 教师倒计时收屏控制台）
 * ④ review1 第一局回放与幼儿解析
 * ⑤ lottery 挑战升级（解锁数字7）+ 3D 随机抽签 & 平板实时签到
 * ⑥ game2   第二局升级挑战（1–7 数字转盘，签到后直进棋盘 + 倒计时控制台）
 * ⑦ review2 第二局回放与进阶点评
 * ⑧ finale  总结升华（森林合作荣誉墙 + 可选开关的 3D《1～7数字阶梯塔》）
 */

export type SideIndex = 0 | 1;
export type Role = "paipai" | "maimai";
export type PegColor = "red" | "yellow";
export type RollerKind = "dice" | "spinner";
export type GameNo = 1 | 2;

export type MatchPhase =
  | "seat" // 第一局左右一步入座
  | "play" // 3D 自由真实对局
  | "finished"; // 完成比地盘

export type LessonStage =
  | "lobby"
  | "intro"
  | "demo"
  | "game1"
  | "review1"
  | "lottery"
  | "game2"
  | "review2"
  | "finale"
  | "review"
  | "ended";

export interface Kid {
  id: string;
  name: string;
  animal: string;
  animalName: string;
  color: string;
  present: boolean;
}

export interface GameConfig {
  gameNo: GameNo;
  roller: RollerKind;
  maxRoll: number;
  pegsPerSide: number;
}

export type PegZone =
  | { zone: "dish" }
  | { zone: "stick"; index: number }
  | { zone: "hole"; index: number };

export type GridEvent =
  | {
      seq: number;
      at: number;
      kind: "roll";
      value: number;
      bySide: SideIndex | null;
    }
  | {
      seq: number;
      at: number;
      kind: "move";
      side: SideIndex;
      from: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
      to: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
    }
  | {
      seq: number;
      at: number;
      kind: "swap_colors";
    };

export interface RoundBookmark {
  roundNo: number;
  startStep: number;
  endStep: number;
  rolls: number[];
  peakStick: [number, number];
  plantedDelta: [number, number];
  plantedHoles: [number[], number[]];
  outcome: SideIndex | "tie" | "mixed";
  directCompare: boolean;
  tag: string | null;
}

export interface SideStats {
  takeCorrect: number;
  takeWrong: number;
  judgeCorrect: number;
  judgeWrong: number;
  directCompareCount: number;
  helpCount: number;
}

export interface SideState {
  kidId: string | null;
  seated: boolean;
  role: Role;
  color: PegColor;
  dishCount: number;
  stickSlots: boolean[];
  holes: boolean[];
  needsHelp: boolean;
  stats: SideStats;
}

export type AlertKind = "take_mismatch" | "rule_slip" | "direct_compare" | "help" | "idle";

export interface MatchAlert {
  id: number;
  kind: AlertKind;
  side: SideIndex | null;
  kidId: string | null;
  detail?: string;
  at: number;
  seen: boolean;
}

export interface MatchState {
  matchId: string;
  tablet: number;
  config: GameConfig;
  sides: [SideState, SideState];
  phase: MatchPhase;
  rollerValue: number | null;
  rollSeq: number;
  recentRolls: number[];
  showGuideBeams: boolean;
  timeline: GridEvent[];
  rounds: RoundBookmark[];
  winner: SideIndex | "tie" | null;
  endedBy: "pegs" | "kid" | "teacher" | null;
  preassigned: boolean;
  pinned: boolean;
  alerts: MatchAlert[];
  idleAlerted: boolean;
  version: number;
  startedAt: number;
  updatedAt: number;
  lastActionAt: number;
  seq: number;
}

export interface ReplayBoardSnapshot {
  step: number;
  totalSteps: number;
  colors: [PegColor, PegColor];
  dishCount: [number, number];
  stickSlots: [boolean[], boolean[]];
  holes: [boolean[], boolean[]];
  plantedCount: [number, number];
  stickCount: [number, number];
  rollerValue: number | null;
  lastEvent: GridEvent | null;
}

export type KidAction =
  | { type: "pick_kid"; side: SideIndex; kidId: string }
  | { type: "unpick_kid"; side: SideIndex }
  | { type: "swap_colors" }
  | { type: "roll"; bySide?: SideIndex | null; forcedValue?: number }
  | { type: "move_peg"; side: SideIndex; from: PegZone; to: PegZone }
  | { type: "toggle_beams"; on?: boolean }
  | { type: "finish_game" }
  | { type: "help"; side: SideIndex; on: boolean };

export type TeacherMatchAction =
  | { type: "t_seat_skip" }
  | { type: "t_clear_stick" }
  | { type: "t_end" }
  | { type: "t_restart" }
  | { type: "t_pin"; pinned: boolean }
  | { type: "t_seen_alerts" }
  | { type: "t_clear_help"; side: SideIndex };

export type MatchAction = KidAction | TeacherMatchAction;

export interface LotteryPair {
  tablet: number;
  kidIds: [string, string];
  /** 左右两个座位的小朋友是否已在对应平板上点“我到啦”签到 */
  checkedIn: [boolean, boolean];
}

export interface LotteryState {
  pairs: LotteryPair[];
  drawnAt: number;
  drawNo: number;
  confirmed: boolean;
}

/** 教师端控场倒计时与平板联动锁屏帘状态 */
export type TimerCurtain = "none" | "paused" | "timeup";

export interface ClassroomTimer {
  /** 本轮设定时长（秒），默认 300 = 5分钟 */
  durationSec: number;
  /** 正在倒计时时的结束时间戳（ms）；未开始或暂停时为 null */
  endsAt: number | null;
  /** 暂停或未开始时的剩余秒数 */
  remainingSec: number;
  status: "idle" | "running" | "paused" | "ended";
  /** 学生端平板是否盖上温馨锁屏帘（none=正常操作，paused=暂停听讲，timeup=时间到回座位看大屏） */
  curtain: TimerCurtain;
  updatedAt: number;
}

export type TeacherTimerAction =
  | { type: "set_duration"; durationSec: number; autoStart?: boolean }
  | { type: "start" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "add_time"; deltaSec: number }
  | { type: "timeup_curtain" }
  | { type: "clear_curtain" };

export interface TabletLockInfo {
  tablet: number;
  online: boolean;
  holderDeviceId: string | null;
  kidNames: [string | null, string | null];
}

export interface KidSeatBinding {
  kidId: string;
  tablet: number;
  side: SideIndex;
}

export interface LessonState {
  lessonId: string;
  stage: LessonStage;
  tabletCount: number;
  pegsPerSide: number;
  kids: Kid[];
  matches: Record<number, MatchState>;
  archive: { game1: MatchState[]; game2: MatchState[] };
  lottery: LotteryState | null;
  timer: ClassroomTimer;
  currentGame: GameNo | null;
  reviewFocus: { gameNo: GameNo; tablet: number } | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface TabletView {
  lessonId: string;
  stage: LessonStage;
  tablet: number;
  kids: Kid[];
  seatBindings: Record<string, KidSeatBinding>;
  match: MatchState | null;
  lotteryPair: LotteryPair | null;
  lotteryConfirmed: boolean;
  timer: ClassroomTimer;
  currentGame: GameNo | null;
  serverTime: number;
}

export interface KidReportRow {
  kidId: string;
  name: string;
  animal: string;
  games: Array<{
    gameNo: GameNo;
    tablet: number;
    opponentId: string | null;
    myPlanted: number;
    opponentPlanted: number;
    result: "win" | "lose" | "tie" | "unfinished";
    rounds: number;
  }>;
  takeCorrect: number;
  takeWrong: number;
  judgeCorrect: number;
  judgeWrong: number;
  directCompareCount: number;
  helpCount: number;
}
