/**
 * 第16课《占地盘》（感知数的大小关系——7以内）核心类型 v2
 *
 * 核心设计：
 * - 左右双人并坐（side 0 = 左席·默认红钉派派，side 1 = 右席·默认黄钉麦麦），全屏正向无 180° 倒置。
 * - 极简一步入座（"seat" -> "play" -> "finished"），无繁琐选角色/选颜色/定先手向导。
 * - 真实教具物理守恒：每方 pegsPerSide 颗插钉（默认 20 颗，2×10 孔），严格分布在
 *   旁边木盘 (dishCount) + 中间木棍比对槽 (stickSlots[7]) + 自己地盘孔位 (holes[20])。
 * - 格子级事件溯源 (GridEvent[])：精确记录每一次掷数与每一颗插钉在盘子/木棍槽/地盘具体孔位之间的移动，
 *   支持教师端实时格子镜像、多底板真实孔位对比墙与全过程 3D 逐轮/逐步回放。
 */

export type SideIndex = 0 | 1;
export type Role = "paipai" | "maimai";
export type PegColor = "red" | "yellow";
export type RollerKind = "dice" | "spinner";
export type GameNo = 1 | 2;

export type MatchPhase =
  | "seat" // 左右一步入座（点自己头像即刻开玩）
  | "play" // 3D 自由真实对局（自主商量先后、掷数、从旁盘取钉摆木棍、插孔、收回旁盘）
  | "finished"; // 一方插钉用完（或老师结束），比一比谁占的地盘大

export type LessonStage =
  | "lobby"
  | "demo" // 环节1：集体 3D 师生同台真示范
  | "game1" // 环节2：第一局（好朋友，3D数字骰子 1–6）
  | "lottery" // 环节3：3D 抽签换对手
  | "game2" // 环节4：第二局（随机新对手，3D数字转盘 1–7）
  | "review" // 环节5：交流评价（多底板真实孔位墙 + 3D全过程格子回放 + 数线）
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
  /** 每方总插钉数与地盘总孔数（默认 20 = 2排×10列；也可切换 10 = 1排×10列） */
  pegsPerSide: number;
}

/** 插钉所在的真实物理区域与精确格子编号 */
export type PegZone =
  | { zone: "dish" }
  | { zone: "stick"; index: number } // 0..6（左端红旗起点算起第 index 槽；传入 -1 表示自动吸附空槽/末槽）
  | { zone: "hole"; index: number }; // 0..pegsPerSide-1（row = Math.floor(i/10), col = i%10；传入 -1 表示自动找空孔）

/** 格子级原子操作事件（用于 100% 还原与 3D 动画回放） */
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

/** 自动从格子事件流提取的“回合书签”，用于回放器快速跳轮与课堂观察 */
export interface RoundBookmark {
  roundNo: number;
  /** 在 timeline 中的起始事件下标（含） */
  startStep: number;
  /** 在 timeline 中的结束事件下标（不含，即回放到此步恰好完成本轮） */
  endStep: number;
  /** 本轮内出现过的骰子/转盘数字（按时间顺序） */
  rolls: number[];
  /** 本轮分界木棍上双方各自摆出的最大颗数 [左方, 右方] */
  peakStick: [number, number];
  /** 本轮双方地盘净增插钉数 [左方, 右方] */
  plantedDelta: [number, number];
  /** 本轮新插进的地盘孔位列表 [左方孔位[], 右方孔位[]] */
  plantedHoles: [number[], number[]];
  /** 结果：0=左方插钉，1=右方插钉，"tie"=平局全收回，"mixed"=其他 */
  outcome: SideIndex | "tie" | "mixed";
  /** 是否跳过木棍直接从木盘看数字插进地盘（教材P79高阶表现） */
  directCompare: boolean;
  /** 观察备注（如 "平局收回重掷" / "直接看数比大小" / "按数取物偏差"） */
  tag: string | null;
}

export interface SideStats {
  /** 按数取物吻合轮数 */
  takeCorrect: number;
  /** 按数取物偏差轮数 */
  takeWrong: number;
  /** 比较并按规则插/收正确轮数 */
  judgeCorrect: number;
  /** 比较或插/收规则偏差轮数 */
  judgeWrong: number;
  /** 不经木棍直接看数字比大小轮数 */
  directCompareCount: number;
  /** 求助次数 */
  helpCount: number;
}

export interface SideState {
  kidId: string | null;
  /** 入座是否已确认 */
  seated: boolean;
  role: Role;
  color: PegColor;
  /** 侧边木盘里剩余的插钉颗数 */
  dishCount: number;
  /** 中间分界木棍旁 7 个比对凹槽（true = 有插钉） */
  stickSlots: boolean[];
  /** 自己地盘的孔位矩阵（长度 = config.pegsPerSide，如 20 个孔：0..9 第1排，10..19 第2排） */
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
  /** sides[0] = 左席（默认红钉·派派），sides[1] = 右席（默认黄钉·麦麦） */
  sides: [SideState, SideState];
  phase: MatchPhase;
  /** 共用骰子/转盘当前显示的数字（1..maxRoll） */
  rollerValue: number | null;
  /** 每次掷骰/转转盘递增，前端据此触发 3D 翻滚/旋转动画 */
  rollSeq: number;
  /** 最近一次掷出的历史数字（最多保留最近2次方便桌角小字提示，绝不锁死操作） */
  recentRolls: number[];
  /** 学生主动点亮的“一一对应对齐光束”开关 */
  showGuideBeams: boolean;
  /** 完整格子级操作时间轴（回放器唯一真实数据源） */
  timeline: GridEvent[];
  /** 自动汇总的回合书签 */
  rounds: RoundBookmark[];
  winner: SideIndex | "tie" | null;
  endedBy: "pegs" | "kid" | "teacher" | null;
  /** 第二局是否由抽签预分配座位 */
  preassigned: boolean;
  /** 老师是否标记收藏到交流评价环节 */
  pinned: boolean;
  alerts: MatchAlert[];
  idleAlerted: boolean;
  version: number;
  startedAt: number;
  updatedAt: number;
  lastActionAt: number;
  seq: number;
}

/** 回放器在任意 step 计算出的 3D 棋盘快照 */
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
  | { type: "t_seat_skip" } // 跳过入座，直接进入 3D 桌面开玩
  | { type: "t_clear_stick" } // 帮把木棍上的插钉全部收回各自木盘
  | { type: "t_end" } // 结束本局，进入比地盘
  | { type: "t_restart" } // 重开本局（保留已入座小朋友）
  | { type: "t_pin"; pinned: boolean }
  | { type: "t_seen_alerts" }
  | { type: "t_clear_help"; side: SideIndex };

export type MatchAction = KidAction | TeacherMatchAction;

export interface LotteryPair {
  tablet: number;
  kidIds: [string, string];
}

export interface LotteryState {
  pairs: LotteryPair[];
  drawnAt: number;
  drawNo: number;
  confirmed: boolean;
}

/** 平板物理设备占用锁信息（防止两台平板都选1号平板互撞） */
export interface TabletLockInfo {
  tablet: number;
  online: boolean;
  /** 当前持有该平板号的设备 ID（无在线设备时为 null） */
  holderDeviceId: string | null;
  /** 该平板当前入座的两位小朋友姓名预览 */
  kidNames: [string | null, string | null];
}

/** 已被选走的小朋友所在位置（防止不同平板或左右席撞选同一个孩子） */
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
  /** 全局所有平板已入座的孩子绑定表（用于精准显示“已在3号平板”并锁死防撞） */
  seatBindings: Record<string, KidSeatBinding>;
  match: MatchState | null;
  lotteryPair: LotteryPair | null;
  lotteryConfirmed: boolean;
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
