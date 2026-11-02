export type LessonId = string;
export type ActivityId = string;
export type StudentId = string;
export type DeviceId = string;
export type RoomCode = string;
export type TargetId = string;
export type ItemId = string;

export type LessonStatus = "created" | "waiting" | "running" | "paused" | "ended";
export type ActivityType =
  | "classify"
  | "safe_route"
  | "arithmetic_10"
  | "image_text_match"
  | "sequence"
  | "sort"
  | "counting"
  | "line_match"
  | "puzzle";
export type ItemVisual = "apple" | "banana" | "carrot" | "tomato" | "generic";

export interface Teacher {
  id: string;
  name: string;
  phone?: string;
  schoolId?: string;
}

export interface Classroom {
  id: string;
  schoolId?: string;
  name: string;
  grade?: string;
}

export interface Student {
  id: StudentId;
  displayName: string;
  avatar?: string;
  studentNo?: string;
  classId?: string;
}

export interface Lesson {
  id: LessonId;
  roomCode: RoomCode;
  teacherId?: string;
  classId?: string;
  title: string;
  status: LessonStatus;
  currentActivityId?: ActivityId;
  startedAt?: number;
  endedAt?: number;
  /** 老师是否按下了"暂停" */
  paused?: boolean;
  /** 当前环节序号（从 0 开始）与环节总数，用于教师端/学生端显示"第 2/4 环节" */
  activityIndex?: number;
  activityCount?: number;
  activityTitles?: string[];
}

/** 座位信息 —— 学生端加入课堂前先拉取，用于显示真实姓名并选择自己 */
export interface SeatInfo {
  seatId: StudentId;
  displayName: string;
  joined: boolean;
  online: boolean;
  /** 是否有孩子在求助 */
  needsHelp?: boolean;
}

export interface GameTarget {
  id: TargetId;
  name: string;
  color: string;
}

export interface GameItem {
  id: ItemId;
  name: string;
  image?: string;
  visual?: ItemVisual;
  correctTargetId: TargetId;
  initialXRatio?: number;
  initialYRatio?: number;
}

export interface ActivityFeedbackConfig {
  successFeedback?: FeedbackConfig;
  failureFeedback?: FeedbackConfig;
}

export interface ClassifyActivityConfig extends ActivityFeedbackConfig {
  activityId: ActivityId;
  type: "classify";
  title: string;
  description?: string;
  targets: GameTarget[];
  items: GameItem[];
}

export type Direction = "up" | "right" | "down" | "left";

export interface GridPoint {
  row: number;
  col: number;
}

export interface SafeRouteExit extends GridPoint {
  id: string;
  label: string;
}

export interface SafeRouteTask {
  id: string;
  sceneId: string;
  sceneTitle: string;
  prompt: string;
  characterName: string;
  /** 角色图片 URL（base64 dataURL 或 http URL）。未设置时降级用 emoji。 */
  characterImageSrc?: string;
  /** 地图背景图片 URL。未设置时显示默认棋盘格样式。 */
  mapBackgroundSrc?: string;
  startLabel: string;
  layout: string[];
  start: GridPoint;
  exits: SafeRouteExit[];
  shortestPath: Direction[];
}

export interface SafeRouteActivityConfig extends ActivityFeedbackConfig {
  activityId: ActivityId;
  type: "safe_route";
  title: string;
  description?: string;
  objective?: string;
  tasks: SafeRouteTask[];
}

export interface SortCard {
  id: ItemId;
  name: string;
  image?: string;
}

/** 排序游戏：cards 数组的顺序就是正确顺序，孩子把卡片排回去 */
export interface SortActivityConfig extends ActivityFeedbackConfig {
  activityId: ActivityId;
  type: "sort";
  title: string;
  description?: string;
  prompt?: string;
  cards: SortCard[];
}

export type ActivityConfig = ClassifyActivityConfig | SafeRouteActivityConfig | SortActivityConfig;

export type DesignerLayerKind = "background" | "image" | "text" | "shape" | "table" | "mindmap" | "feedback";
export type DesignerShapeType = "rectangle" | "circle" | "triangle" | "line" | "arrow" | "star";
export type DesignerAnimationType =
  | "none"
  | "fade_in"
  | "fade_out"
  | "wipe"
  | "float"
  | "zoom"
  | "move_in"
  | "move_out"
  | "pulse"
  | "custom_path";
export type DesignerAnimationDirection = "none" | "left" | "right" | "top" | "bottom" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
export type DesignerAnimationTrigger = "on_click" | "with_previous" | "after_previous" | "on_page";
export type FeedbackStyle = "thumbs_up" | "star" | "smile" | "flower" | "custom";
export type DesignedActivityLogicType = ActivityType;

export interface DesignerCanvas {
  width: number;
  height: number;
  backgroundColor: string;
}

export interface DesignerLayer {
  id: string;
  kind: DesignerLayerKind;
  name: string;
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
  rotation: number;
  zIndex: number;
  opacity: number;
  visible: boolean;
  locked?: boolean;
  src?: string;
  text?: string;
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
  borderRadius?: number;
  shapeType?: DesignerShapeType;
  strokeWidth?: number;
  rows?: number;
  columns?: number;
  cells?: string[][];
  mindMapNodes?: string[];
  entranceAnimation?: DesignerAnimationType;
  emphasisAnimation?: DesignerAnimationType;
  exitAnimation?: DesignerAnimationType;
  animationDirection?: DesignerAnimationDirection;
  animationTrigger?: DesignerAnimationTrigger;
  animationDurationMs?: number;
  animationDelayMs?: number;
  animationOrder?: number;
}

export interface DesignerAnimationStep {
  id: string;
  layerId: string;
  phase: "entrance" | "emphasis" | "exit";
  type: DesignerAnimationType;
  direction: DesignerAnimationDirection;
  trigger: DesignerAnimationTrigger;
  durationMs: number;
  delayMs: number;
  order: number;
}

export interface DesignerPage {
  id: string;
  name: string;
  backgroundColor: string;
  backgroundSrc?: string;
  layers: DesignerLayer[];
}

export interface FeedbackConfig {
  style: FeedbackStyle;
  message: string;
  imageSrc?: string;
  audioSrc?: string;
  audioName?: string;
}

export interface ClassifyGameItemDef {
  id: string;
  name: string;
  /** 道具图片 URL（base64 dataURL 或 http URL）。未设置时降级用内置 SVG 图形。 */
  imageSrc?: string;
  /** 所属一级分类名称（对应 level1Targets 里的值） */
  targetName: string;
}

export interface ClassifyRuleConfig {
  level1Targets: string[];
  level2Targets: Record<string, string[]>;
  allowSecondLevel: boolean;
  successStyle: FeedbackStyle;
  failureStyle: FeedbackStyle;
  /** 自定义道具列表（名称 + 图片 + 分类）。为空时自动根据 level1Targets 生成默认道具。 */
  items?: ClassifyGameItemDef[];
  /** 分类游戏背景图片 URL */
  backgroundImageSrc?: string;
}

export interface Arithmetic10RuleConfig {
  operations: Array<"add" | "subtract">;
  maxNumber: number;
  questionCount: number;
  answerMode: "click" | "drag";
}

export interface SafeRouteRuleConfig {
  tasks: SafeRouteTask[];
}

export interface SortRuleConfig {
  prompt?: string;
  /** 卡片文字，顺序即正确顺序 */
  cards: string[];
}

export interface DesignedActivityRuleConfig {
  logicType: DesignedActivityLogicType;
  classify?: ClassifyRuleConfig;
  arithmetic10?: Arithmetic10RuleConfig;
  safeRoute?: SafeRouteRuleConfig;
  sort?: SortRuleConfig;
}

export interface DesignedActivity {
  id: string;
  title: string;
  description: string;
  canvas: DesignerCanvas;
  layers: DesignerLayer[];
  pages?: DesignerPage[];
  activePageId?: string;
  animationSteps?: DesignerAnimationStep[];
  rule: DesignedActivityRuleConfig;
  successFeedback: FeedbackConfig;
  failureFeedback: FeedbackConfig;
  createdAt: number;
  updatedAt: number;
}

export interface BuiltinActivityLogic {
  type: DesignedActivityLogicType;
  name: string;
  description: string;
}

export type GameItemStatus = "idle" | "dragging" | "placed";

export interface GameItemState {
  itemId: ItemId;
  xRatio: number;
  yRatio: number;
  targetId: TargetId | null;
  status: GameItemStatus;
  correct: boolean | null;
}

export interface BaseStudentGameState {
  studentId: StudentId;
  activityId: ActivityId;
  startedAt: number;
  finishedAt: number | null;
  wrongCount: number;
  correctCount: number;
  totalCount: number;
  lastSeq: number;
  lastEventType?: OperationEventType;
  lastActiveAt: number;
}

export interface ClassifyStudentGameState extends BaseStudentGameState {
  type: "classify";
  items: Record<ItemId, GameItemState>;
}

export interface SafeRouteTaskState {
  taskId: string;
  steps: Direction[];
  isSolved: boolean;
  isCorrect: boolean | null;
  reachedExit: boolean;
}

export interface SafeRouteStudentGameState extends BaseStudentGameState {
  type: "safe_route";
  currentTaskIndex: number;
  tasks: Record<string, SafeRouteTaskState>;
}

export interface SortStudentGameState extends BaseStudentGameState {
  type: "sort";
  order: ItemId[];
  submitted: boolean;
}

export type StudentGameState =
  | ClassifyStudentGameState
  | SafeRouteStudentGameState
  | SortStudentGameState;

export type OperationEventType =
  | "drag_start"
  | "drag_move"
  | "drag_end"
  | "drop_result"
  | "route_step"
  | "route_undo"
  | "route_clear"
  | "route_check"
  | "sort_swap"
  | "submit"
  | "state_sync";

export interface BaseOperationEvent {
  eventType: OperationEventType;
  lessonId: LessonId;
  activityId: ActivityId;
  studentId: StudentId;
  timestamp: number;
  seq: number;
}

export interface DragStartEvent extends BaseOperationEvent {
  eventType: "drag_start";
  itemId: ItemId;
}

export interface DragMoveEvent extends BaseOperationEvent {
  eventType: "drag_move";
  itemId: ItemId;
  xRatio: number;
  yRatio: number;
}

export interface DragEndEvent extends BaseOperationEvent {
  eventType: "drag_end";
  itemId: ItemId;
  xRatio: number;
  yRatio: number;
  targetId: TargetId | null;
}

export interface DropResultEvent extends BaseOperationEvent {
  eventType: "drop_result";
  itemId: ItemId;
  targetId: TargetId | null;
  correct: boolean;
}

export interface RouteStepEvent extends BaseOperationEvent {
  eventType: "route_step";
  taskId: string;
  direction: Direction;
}

export interface RouteUndoEvent extends BaseOperationEvent {
  eventType: "route_undo";
  taskId: string;
}

export interface RouteClearEvent extends BaseOperationEvent {
  eventType: "route_clear";
  taskId: string;
}

export interface RouteCheckEvent extends BaseOperationEvent {
  eventType: "route_check";
  taskId: string;
}

export interface SubmitEvent extends BaseOperationEvent {
  eventType: "submit";
}

export interface StateSyncEvent extends BaseOperationEvent {
  eventType: "state_sync";
  state: StudentGameState;
}

export interface SortSwapEvent extends BaseOperationEvent {
  eventType: "sort_swap";
  fromIndex: number;
  toIndex: number;
}

export type OperationEvent =
  | DragStartEvent
  | DragMoveEvent
  | DragEndEvent
  | DropResultEvent
  | RouteStepEvent
  | RouteUndoEvent
  | RouteClearEvent
  | RouteCheckEvent
  | SortSwapEvent
  | SubmitEvent
  | StateSyncEvent;

/** 逐题/逐关的对错，结果页可以告诉老师"错在哪一步" */
export interface ActivityResultDetail {
  id: string;
  name: string;
  correct: boolean | null;
  note?: string;
}

export interface StudentActivityResult {
  lessonId: LessonId;
  activityId: ActivityId;
  studentId: StudentId;
  status: "not_started" | "running" | "completed";
  correctCount: number;
  wrongCount: number;
  totalCount: number;
  durationMs: number;
  score: number;
  resultJson: StudentGameState;
  details?: ActivityResultDetail[];
}

export interface StudentRealtimeView {
  student: Student;
  online: boolean;
  progress: number;
  correctCount: number;
  wrongCount: number;
  lastActiveAt: number;
  state: StudentGameState | null;
  result: StudentActivityResult | null;
  lastEvent: OperationEvent | null;
  /** 孩子点了"我需要帮助" */
  needsHelp?: boolean;
}

export interface LessonSnapshot {
  lesson: Lesson;
  activityConfig: ActivityConfig;
  students: StudentRealtimeView[];
}

export interface ReplayPayload {
  lesson: Lesson;
  activityConfig: ActivityConfig;
  student: Student;
  events: OperationEvent[];
  result: StudentActivityResult | null;
}

export const DEMO_STUDENTS: Student[] = Array.from({ length: 16 }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  return {
    id: `student_${number}`,
    displayName: `小朋友 ${index + 1}`,
    studentNo: number
  };
});

export const DEFAULT_CLASSIFY_ACTIVITY: ClassifyActivityConfig = {
  activityId: "fruit_classify_001",
  type: "classify",
  title: "把水果和蔬菜分开",
  description: "把上方的苹果、香蕉、胡萝卜和西红柿拖到正确的分类框。",
  targets: [
    {
      id: "fruit",
      name: "水果",
      color: "#18a058"
    },
    {
      id: "vegetable",
      name: "蔬菜",
      color: "#f08c00"
    }
  ],
  items: [
    {
      id: "apple",
      name: "苹果",
      visual: "apple",
      image: "/assets/apple.svg",
      correctTargetId: "fruit",
      initialXRatio: 0.17,
      initialYRatio: 0.2
    },
    {
      id: "banana",
      name: "香蕉",
      visual: "banana",
      image: "/assets/banana.svg",
      correctTargetId: "fruit",
      initialXRatio: 0.39,
      initialYRatio: 0.2
    },
    {
      id: "carrot",
      name: "胡萝卜",
      visual: "carrot",
      image: "/assets/carrot.svg",
      correctTargetId: "vegetable",
      initialXRatio: 0.61,
      initialYRatio: 0.2
    },
    {
      id: "tomato",
      name: "西红柿",
      visual: "tomato",
      image: "/assets/tomato.svg",
      correctTargetId: "vegetable",
      initialXRatio: 0.83,
      initialYRatio: 0.2
    }
  ]
};

export const DEFAULT_SORT_ACTIVITY: SortActivityConfig = {
  activityId: "sort_numbers_001",
  type: "sort",
  title: "把数字排排队",
  description: "把打乱的数字卡片按从小到大的顺序排好。",
  prompt: "从小到大排一排",
  cards: [
    { id: "sort_n1", name: "1" },
    { id: "sort_n2", name: "2" },
    { id: "sort_n3", name: "3" },
    { id: "sort_n4", name: "4" },
    { id: "sort_n5", name: "5" }
  ]
};

export const DEFAULT_SEQUENCE_ACTIVITY: SortActivityConfig = {
  activityId: "sort_daily_001",
  type: "sort",
  title: "一天的顺序",
  description: "把早上要做的事情按先后顺序排好。",
  prompt: "先做什么，再做什么？",
  cards: [
    { id: "seq_wake", name: "起床" },
    { id: "seq_brush", name: "刷牙" },
    { id: "seq_breakfast", name: "吃早饭" },
    { id: "seq_school", name: "去幼儿园" }
  ]
};

export const DEFAULT_SAFE_ROUTE_ACTIVITY: SafeRouteActivityConfig = {
  activityId: "safe_route_025",
  type: "safe_route",
  title: "活动25：安全路线（数学）",
  description: "观察平面图，为派派和麦麦设计到安全出口的最短路线，并用方向箭头记录每一步。",
  objective: "进一步体验方向标记的作用，比较不同路线并找出最短的安全路线。",
  tasks: [
    {
      id: "hotel_paipai",
      sceneId: "hotel",
      sceneTitle: "旅店",
      prompt: "派派住在 326 房间。请帮他找到到安全出口的最短路线。",
      characterName: "派派",
      startLabel: "326",
      layout: [
        "#########",
        "#...#...#",
        "#...#...#",
        "#.......#",
        "#.#####.#",
        "#.......#",
        "#########"
      ],
      start: { row: 1, col: 1 },
      exits: [
        { id: "hotel_left_exit", label: "安全出口A", row: 5, col: 1 },
        { id: "hotel_right_exit", label: "安全出口B", row: 5, col: 7 }
      ],
      shortestPath: ["down", "down", "down", "down"]
    },
    {
      id: "hotel_maimai",
      sceneId: "hotel",
      sceneTitle: "旅店",
      prompt: "麦麦住在 321 房间。请帮她找到到安全出口的最短路线。",
      characterName: "麦麦",
      startLabel: "321",
      layout: [
        "#########",
        "#...#...#",
        "#...#...#",
        "#.......#",
        "#.#####.#",
        "#.......#",
        "#########"
      ],
      start: { row: 2, col: 7 },
      exits: [
        { id: "hotel_left_exit", label: "安全出口A", row: 5, col: 1 },
        { id: "hotel_right_exit", label: "安全出口B", row: 5, col: 7 }
      ],
      shortestPath: ["down", "down", "down"]
    },
    {
      id: "mall_paipai",
      sceneId: "mall",
      sceneTitle: "商场",
      prompt: "派派在商场的玩具区。请为他设计到安全出口的最短路线。",
      characterName: "派派",
      startLabel: "玩具区",
      layout: [
        "#########",
        "#.......#",
        "#.###.#.#",
        "#...#.#.#",
        "###.#...#",
        "#...###.#",
        "#.#.....#",
        "#.......#",
        "#########"
      ],
      start: { row: 7, col: 6 },
      exits: [
        { id: "mall_top_exit", label: "安全出口A", row: 1, col: 7 },
        { id: "mall_left_exit", label: "安全出口B", row: 7, col: 1 }
      ],
      shortestPath: ["left", "left", "left", "left", "left"]
    },
    {
      id: "mall_maimai",
      sceneId: "mall",
      sceneTitle: "商场",
      prompt: "麦麦在商场的收银台旁。请为她设计到安全出口的最短路线。",
      characterName: "麦麦",
      startLabel: "收银台",
      layout: [
        "#########",
        "#.......#",
        "#.###.#.#",
        "#...#.#.#",
        "###.#...#",
        "#...###.#",
        "#.#.....#",
        "#.......#",
        "#########"
      ],
      start: { row: 3, col: 2 },
      exits: [
        { id: "mall_top_exit", label: "安全出口A", row: 1, col: 7 },
        { id: "mall_left_exit", label: "安全出口B", row: 7, col: 1 }
      ],
      shortestPath: ["right", "down", "down", "down", "down", "left", "left"]
    }
  ]
};

export const BUILTIN_ACTIVITY_LOGICS: BuiltinActivityLogic[] = [
  {
    type: "safe_route",
    name: "安全路线",
    description: "观察平面图，规划到安全出口的最短路线，并用方向箭头记录路径。"
  },
  {
    type: "classify",
    name: "物品分类",
    description: "把图片或文字拖到一级分类或二级分类目标框。"
  },
  {
    type: "arithmetic_10",
    name: "10以内加减法",
    description: "生成10以内加法、减法或混合题，支持点击或拖答案。"
  },
  {
    type: "image_text_match",
    name: "图片文字配对",
    description: "把图片与名称、数字与数量、动物与影子进行配对。"
  },
  {
    type: "sequence",
    name: "顺序排列",
    description: "按故事顺序、数字大小、生活流程进行排序。"
  },
  {
    type: "sort",
    name: "高矮大小排序",
    description: "按高矮、大小、轻重、多少等规则排列物品。"
  },
  {
    type: "counting",
    name: "数一数",
    description: "数物品数量并选择或拖入正确数字。"
  },
  {
    type: "line_match",
    name: "连线配对",
    description: "用连线把左右两侧有关联的图片或文字连接起来。"
  },
  {
    type: "puzzle",
    name: "简单拼图",
    description: "把图片切片拖回正确位置，适合形状和空间认知。"
  }
];

export const DEFAULT_DESIGNED_ACTIVITY: DesignedActivity = {
  id: "designed_fruit_classify",
  title: "水果蔬菜分类",
  description: "拖动物品到正确分类框。",
  canvas: {
    width: 1280,
    height: 720,
    backgroundColor: "#f7fbf8"
  },
  layers: [
    {
      id: "layer_title",
      kind: "text",
      name: "标题",
      text: "把水果和蔬菜分开",
      xRatio: 0.5,
      yRatio: 0.1,
      widthRatio: 0.42,
      heightRatio: 0.09,
      rotation: 0,
      zIndex: 10,
      opacity: 1,
      visible: true,
      fontSize: 42,
      fontWeight: 800,
      color: "#172026"
    },
    {
      id: "layer_fruit_box",
      kind: "text",
      name: "水果分类框",
      text: "水果",
      xRatio: 0.3,
      yRatio: 0.68,
      widthRatio: 0.32,
      heightRatio: 0.26,
      rotation: 0,
      zIndex: 2,
      opacity: 1,
      visible: true,
      fontSize: 36,
      fontWeight: 800,
      color: "#0f5132",
      backgroundColor: "#ffffff",
      borderColor: "#18a058",
      borderRadius: 8
    },
    {
      id: "layer_vegetable_box",
      kind: "text",
      name: "蔬菜分类框",
      text: "蔬菜",
      xRatio: 0.7,
      yRatio: 0.68,
      widthRatio: 0.32,
      heightRatio: 0.26,
      rotation: 0,
      zIndex: 2,
      opacity: 1,
      visible: true,
      fontSize: 36,
      fontWeight: 800,
      color: "#7a3b00",
      backgroundColor: "#ffffff",
      borderColor: "#f08c00",
      borderRadius: 8
    }
  ],
  rule: {
    logicType: "classify",
    classify: {
      level1Targets: ["水果", "蔬菜"],
      level2Targets: {
        水果: ["红色水果", "黄色水果"],
        蔬菜: ["根茎类", "果实类"]
      },
      allowSecondLevel: true,
      successStyle: "thumbs_up",
      failureStyle: "smile"
    }
  },
  successFeedback: {
    style: "thumbs_up",
    message: "真棒，放对了！"
  },
  failureFeedback: {
    style: "smile",
    message: "再想一想，试试看别的分类。"
  },
  createdAt: 0,
  updatedAt: 0
};
