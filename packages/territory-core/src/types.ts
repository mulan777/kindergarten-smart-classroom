/**
 * 占地盘（第16课 感知数的大小关系——7以内）共享类型
 *
 * 一台平板 = 一局 (Match) = 两个座位 (side 0 在屏幕下半，side 1 在屏幕上半、旋转180°)。
 * 第一局：数字骰子 1–6；第二局：数字转盘 1–7。除此之外规则和界面完全一样。
 */

export type SideIndex = 0 | 1;
export type Role = "paipai" | "maimai";
export type PegColor = "red" | "yellow";
export type RollerKind = "dice" | "spinner";
/** 站在自己这一方说："我多 / 一样多 / 我少" */
export type Judgement = "me_more" | "same" | "me_less";

export type MatchPhase =
  | "pick_kid" // 点自己的头像（第一局自选；第二局抽签后确认"我来了"）
  | "pick_role" // 选派派 / 麦麦
  | "pick_color" // 选红色 / 黄色插钉
  | "pick_first" // 谁先掷
  | "roll" // turn 方掷骰 / 转转盘
  | "take" // turn 方按数取插钉，放到木棍旁
  | "judge" // 两人各自判断谁多
  | "plant" // 多的一方 (turn) 把插钉插到地盘
  | "tie" // 一样多，都不插，再来一次
  | "final_judge" // 插钉用完，两人判断谁的地盘大
  | "finished";

export type LessonStage =
  | "lobby" // 等待上课
  | "demo" // 集体 3D 演示
  | "game1" // 第一局：好朋友，骰子 1–6
  | "lottery" // 大屏抽签
  | "game2" // 第二局：随机对手，转盘 1–7
  | "review" // 交流评价
  | "ended";

export type GameNo = 1 | 2;

export interface Kid {
  id: string;
  name: string;
  /** emoji 头像 */
  animal: string;
  animalName: string;
  /** 头像底色 */
  color: string;
  present: boolean;
}

export interface GameConfig {
  gameNo: GameNo;
  roller: RollerKind;
  maxRoll: number;
  pegsPerSide: number;
}

export interface SideStats {
  takeCorrect: number;
  takeWrong: number;
  judgeCorrect: number;
  judgeWrong: number;
  finalCorrect: number;
  finalWrong: number;
  helpCount: number;
}

export interface SideState {
  kidId: string | null;
  /** 第二局：抽签分配的孩子是否已到位点了自己头像 */
  confirmed: boolean;
  role: Role | null;
  color: PegColor | null;
  /** 已插到地盘上的插钉 */
  planted: number;
  /** 本回合放在木棍旁的插钉 */
  taken: number;
  /** 本回合掷出的数 */
  roll: number | null;
  takeConfirmed: boolean;
  takeWrongThisRound: number;
  judgement: Judgement | null;
  needsHelp: boolean;
  stats: SideStats;
}

export interface RoundRecord {
  roundNo: number;
  rolls: [number, number];
  taken: [number, number];
  winner: SideIndex | "tie";
  judgeAttempts: number;
  at: number;
}

export type FeedbackKind =
  | "rolled"
  | "take_ok"
  | "take_wrong"
  | "judge_wrong"
  | "judge_right"
  | "judge_reveal"
  | "tie"
  | "planted_all"
  | "final_right"
  | "final_wrong"
  | "final_reveal";

export interface Feedback {
  id: number;
  kind: FeedbackKind;
  /** 和这条反馈相关的座位（例如取错数量的那一方）；双方相关时为 null */
  side: SideIndex | null;
  /** 判断题里答错的座位 */
  wrongSides?: SideIndex[];
  at: number;
}

export type AlertKind = "take_wrong" | "judge_wrong" | "final_wrong" | "help" | "idle";

export interface MatchAlert {
  id: number;
  kind: AlertKind;
  side: SideIndex | null;
  kidId: string | null;
  at: number;
  /** 老师端是否已看过 */
  seen: boolean;
}

export interface MatchState {
  matchId: string;
  tablet: number;
  config: GameConfig;
  sides: [SideState, SideState];
  phase: MatchPhase;
  /** 本回合谁先掷 */
  first: SideIndex | null;
  /** 当前轮到谁（roll / take / plant 阶段有效） */
  turn: SideIndex | null;
  roundNo: number;
  judgeAttempts: number;
  /** 显示"一一对应"连线提示（答错后出现） */
  showMatchLines: boolean;
  /** 两次都没判断对，直接揭晓答案 */
  revealAnswer: boolean;
  feedback: Feedback | null;
  history: RoundRecord[];
  winner: SideIndex | "tie" | null;
  endedBy: "pegs" | "teacher" | null;
  /** 第二局由抽签预先分配孩子 */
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

export type KidAction =
  | { type: "pick_kid"; side: SideIndex; kidId: string }
  | { type: "unpick_kid"; side: SideIndex }
  | { type: "pick_role"; side: SideIndex; role: Role }
  | { type: "pick_color"; side: SideIndex; color: PegColor }
  | { type: "pick_first"; side: SideIndex }
  | { type: "roll"; side: SideIndex }
  | { type: "take_add"; side: SideIndex }
  | { type: "take_remove"; side: SideIndex }
  | { type: "take_confirm"; side: SideIndex }
  | { type: "judge"; side: SideIndex; judgement: Judgement }
  | { type: "plant"; side: SideIndex }
  | { type: "next_round"; side: SideIndex }
  | { type: "final_judge"; side: SideIndex; judgement: Judgement }
  | { type: "help"; side: SideIndex; on: boolean };

export type TeacherMatchAction =
  /** 老师帮一把：自动修正取钉数 / 揭晓判断 / 跳过选角色等 */
  | { type: "t_skip" }
  /** 本局结束，进入比地盘 */
  | { type: "t_end" }
  /** 本局重新开始（保留孩子） */
  | { type: "t_restart" }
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
  /** 每次重新抽签 +1，大屏据此重播动画 */
  drawNo: number;
  confirmed: boolean;
}

export interface LessonState {
  lessonId: string;
  stage: LessonStage;
  tabletCount: number;
  pegsPerSide: number;
  kids: Kid[];
  /** 当前正在进行 / 最近一局的平板对局，key = 平板号 */
  matches: Record<number, MatchState>;
  /** 已经结束的局归档 */
  archive: { game1: MatchState[]; game2: MatchState[] };
  lottery: LotteryState | null;
  /** 当前（或最近）是第几局 */
  currentGame: GameNo | null;
  /** 交流环节大屏展示的局：{ gameNo, tablet } */
  reviewFocus: { gameNo: GameNo; tablet: number } | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

/** 平板拿到的视图（不含其他平板细节） */
export interface TabletView {
  lessonId: string;
  stage: LessonStage;
  tablet: number;
  kids: Kid[];
  /** 其他平板上已经被选走的孩子 ID（第一局选人时置灰） */
  takenKidIds: string[];
  match: MatchState | null;
  /** 抽签结果中分到本平板的两个孩子 */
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
  finalCorrect: number;
  finalWrong: number;
  helpCount: number;
}
