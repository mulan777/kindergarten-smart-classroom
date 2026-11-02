import type {
  ActivityConfig,
  ClassifyActivityConfig,
  ClassifyStudentGameState,
  Direction,
  DropResultEvent,
  ItemId,
  OperationEvent,
  SafeRouteActivityConfig,
  SafeRouteStudentGameState,
  SafeRouteTask,
  SortActivityConfig,
  SortStudentGameState,
  StudentActivityResult,
  StudentGameState,
  TargetId
} from "@smart-classroom/shared-types";

const clampRatio = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const MAX_ROUTE_STEPS = 24;

export function createInitialState(
  config: ActivityConfig,
  studentId = "",
  now = Date.now()
): StudentGameState {
  if (config.type === "safe_route") {
    return {
      type: "safe_route",
      studentId,
      activityId: config.activityId,
      startedAt: now,
      finishedAt: null,
      wrongCount: 0,
      correctCount: 0,
      totalCount: config.tasks.length,
      lastSeq: 0,
      lastActiveAt: now,
      currentTaskIndex: 0,
      tasks: Object.fromEntries(
        config.tasks.map((task) => [
          task.id,
          {
            taskId: task.id,
            steps: [],
            isSolved: false,
            isCorrect: null,
            reachedExit: false
          }
        ])
      )
    };
  }

  if (config.type === "sort") {
    return {
      type: "sort",
      studentId,
      activityId: config.activityId,
      startedAt: now,
      finishedAt: null,
      wrongCount: 0,
      correctCount: 0,
      totalCount: config.cards.length,
      lastSeq: 0,
      lastActiveAt: now,
      // 同一台平板每次进来顺序一致（按学号做种子），避免刷新后重新洗牌
      order: shuffleWithSeed(
        config.cards.map((card) => card.id),
        `${studentId}:${config.activityId}`
      ),
      submitted: false
    } satisfies SortStudentGameState;
  }

  const items = Object.fromEntries(
    config.items.map((item, index) => [
      item.id,
      {
        itemId: item.id,
        xRatio: item.initialXRatio ?? (index + 1) / (config.items.length + 1),
        yRatio: item.initialYRatio ?? 0.18,
        targetId: null,
        status: "idle" as const,
        correct: null
      }
    ])
  );

  return {
    type: "classify",
    studentId,
    activityId: config.activityId,
    items,
    startedAt: now,
    finishedAt: null,
    wrongCount: 0,
    correctCount: 0,
    totalCount: config.items.length,
    lastSeq: 0,
    lastActiveAt: now
  };
}

export function checkDropResult(
  config: ClassifyActivityConfig,
  itemId: ItemId,
  targetId: TargetId | null
): boolean {
  if (!targetId) {
    return false;
  }

  const item = config.items.find((candidate) => candidate.id === itemId);
  return item?.correctTargetId === targetId;
}

export function calculateProgress(state: StudentGameState): number {
  if (state.totalCount === 0) {
    return 0;
  }

  return state.correctCount / state.totalCount;
}

export function calculateResult(
  state: StudentGameState,
  lessonId: string,
  now = Date.now(),
  config?: ActivityConfig
): StudentActivityResult {
  const finishedAt = state.finishedAt ?? now;
  const score = state.totalCount === 0 ? 0 : Math.round((state.correctCount / state.totalCount) * 100);

  return {
    lessonId,
    activityId: state.activityId,
    studentId: state.studentId,
    status: state.finishedAt ? "completed" : "running",
    correctCount: state.correctCount,
    wrongCount: state.wrongCount,
    totalCount: state.totalCount,
    durationMs: Math.max(0, finishedAt - state.startedAt),
    score,
    resultJson: state,
    details: buildResultDetails(state, config)
  };
}

/** 逐题明细：分类看每个道具放对没，安全路线看每个关卡过没过 */
export function buildResultDetails(
  state: StudentGameState,
  config?: ActivityConfig
): Array<{ id: string; name: string; correct: boolean | null; note?: string }> {
  if (state.type === "classify") {
    const items = config && config.type === "classify" ? config.items : [];
    return Object.values(state.items).map((itemState) => {
      const item = items.find((candidate) => candidate.id === itemState.itemId);
      return {
        id: itemState.itemId,
        name: item?.name ?? itemState.itemId,
        correct: itemState.correct ?? null,
        note: itemState.targetId ? undefined : "还没放"
      };
    });
  }

  if (state.type === "sort") {
    const cards = config && config.type === "sort" ? config.cards : [];
    const correctOrder = cards.map((card) => card.id);
    return state.order.map((cardId, index) => {
      const card = cards.find((candidate) => candidate.id === cardId);
      return {
        id: cardId,
        name: card?.name ?? cardId,
        correct: correctOrder[index] === cardId,
        note: `第 ${index + 1} 位`
      };
    });
  }

  if (state.type === "safe_route") {
    const tasks = config && config.type === "safe_route" ? config.tasks : [];
    return Object.values(state.tasks).map((taskState, index) => {
      const task = tasks.find((candidate) => candidate.id === taskState.taskId);
      return {
        id: taskState.taskId,
        name: task?.sceneTitle ?? `第 ${index + 1} 关`,
        correct: taskState.isCorrect,
        note: taskState.isSolved ? "已走通" : "没走通"
      };
    });
  }

  return [];
}

export function applyOperationEvent(
  currentState: StudentGameState,
  event: OperationEvent,
  config?: ActivityConfig
): StudentGameState {
  if (event.eventType !== "state_sync" && event.seq <= currentState.lastSeq) {
    return currentState;
  }

  if (event.eventType === "state_sync") {
    return {
      ...event.state,
      lastActiveAt: event.timestamp,
      lastEventType: event.eventType,
      lastSeq: Math.max(currentState.lastSeq, event.seq)
    };
  }

  if (currentState.type === "sort") {
    return applySortEvent(currentState, event, config);
  }

  if (currentState.type === "safe_route") {
    return applySafeRouteEvent(currentState, event, config);
  }

  return applyClassifyEvent(currentState, event, config);
}

export function replayEvents(
  config: ActivityConfig,
  events: OperationEvent[],
  studentId?: string
): StudentGameState {
  const initialTimestamp = events[0]?.timestamp ?? Date.now();
  return events
    .slice()
    .sort((a, b) => a.seq - b.seq || a.timestamp - b.timestamp)
    .reduce(
      (state, event) => applyOperationEvent(state, event, config),
      createInitialState(config, studentId ?? events[0]?.studentId ?? "", initialTimestamp)
    );
}

export function eventToDropResult(
  config: ClassifyActivityConfig,
  event: Extract<OperationEvent, { eventType: "drag_end" }>
): DropResultEvent | null {
  if (!event.targetId) {
    return null;
  }

  return {
    eventType: "drop_result",
    lessonId: event.lessonId,
    activityId: event.activityId,
    studentId: event.studentId,
    itemId: event.itemId,
    targetId: event.targetId,
    correct: checkDropResult(config, event.itemId, event.targetId),
    timestamp: event.timestamp + 1,
    seq: event.seq + 1
  };
}

export function describeOperationEvent(event: OperationEvent | null | undefined): string {
  if (!event) {
    return "暂无操作";
  }

  const labels: Record<string, string> = {
    drag_start: "开始拖动",
    drag_move: "拖动中",
    drag_end: "放下",
    drop_result: "判定结果",
    route_step: "添加方向",
    route_undo: "撤销一步",
    route_clear: "清空路线",
    route_check: "检查路线",
    submit: "提交答案",
    state_sync: "状态同步"
  };

  return labels[event.eventType] ?? event.eventType;
}

function applyClassifyEvent(
  currentState: ClassifyStudentGameState,
  event: OperationEvent,
  config?: ActivityConfig
): ClassifyStudentGameState {
  const state: ClassifyStudentGameState = {
    ...currentState,
    items: { ...currentState.items },
    lastActiveAt: event.timestamp,
    lastEventType: event.eventType,
    lastSeq: event.seq
  };

  if (event.eventType === "submit") {
    return {
      ...recalculateClassifyCounts(state),
      finishedAt: event.timestamp
    };
  }

  if (
    event.eventType !== "drag_start" &&
    event.eventType !== "drag_move" &&
    event.eventType !== "drag_end" &&
    event.eventType !== "drop_result"
  ) {
    return recalculateClassifyCounts(state);
  }

  const itemState = state.items[event.itemId];
  if (!itemState) {
    return state;
  }

  if (event.eventType === "drag_start") {
    state.items[event.itemId] = {
      ...itemState,
      status: "dragging"
    };
    return recalculateClassifyCounts(state);
  }

  if (event.eventType === "drag_move") {
    state.items[event.itemId] = {
      ...itemState,
      xRatio: clampRatio(event.xRatio),
      yRatio: clampRatio(event.yRatio),
      status: "dragging"
    };
    return recalculateClassifyCounts(state);
  }

  if (event.eventType === "drag_end") {
    const correct =
      config?.type === "classify" && event.targetId
        ? checkDropResult(config, event.itemId, event.targetId)
        : itemState.correct;

    state.items[event.itemId] = {
      ...itemState,
      xRatio: clampRatio(event.xRatio),
      yRatio: clampRatio(event.yRatio),
      targetId: event.targetId,
      status: event.targetId ? "placed" : "idle",
      correct: event.targetId ? correct : null
    };
    return recalculateClassifyCounts(state);
  }

  state.items[event.itemId] = {
    ...itemState,
    targetId: event.targetId,
    status: event.targetId ? "placed" : "idle",
    correct: event.correct
  };

  const nextState = recalculateClassifyCounts(state);
  return event.correct
    ? nextState
    : {
        ...nextState,
        wrongCount: nextState.wrongCount + 1
      };
}

function applySafeRouteEvent(
  currentState: SafeRouteStudentGameState,
  event: OperationEvent,
  config?: ActivityConfig
): SafeRouteStudentGameState {
  const safeRouteConfig = config?.type === "safe_route" ? config : undefined;
  const state: SafeRouteStudentGameState = {
    ...currentState,
    tasks: { ...currentState.tasks },
    lastActiveAt: event.timestamp,
    lastEventType: event.eventType,
    lastSeq: event.seq
  };

  if (event.eventType === "submit") {
    return {
      ...recalculateSafeRouteCounts(state),
      finishedAt: event.timestamp
    };
  }

  if (
    event.eventType !== "route_step" &&
    event.eventType !== "route_undo" &&
    event.eventType !== "route_clear" &&
    event.eventType !== "route_check"
  ) {
    return recalculateSafeRouteCounts(state);
  }

  const currentTaskState = state.tasks[event.taskId];
  if (!currentTaskState) {
    return recalculateSafeRouteCounts(state);
  }

  if (event.eventType === "route_step") {
    if (currentTaskState.isSolved || currentTaskState.steps.length >= MAX_ROUTE_STEPS) {
      return recalculateSafeRouteCounts(state);
    }

    state.tasks[event.taskId] = {
      ...currentTaskState,
      steps: [...currentTaskState.steps, event.direction],
      isCorrect: null,
      reachedExit: false
    };
    state.currentTaskIndex = findTaskIndex(safeRouteConfig, event.taskId, state.currentTaskIndex);
    return recalculateSafeRouteCounts(state);
  }

  if (event.eventType === "route_undo") {
    if (currentTaskState.isSolved || currentTaskState.steps.length === 0) {
      return recalculateSafeRouteCounts(state);
    }

    state.tasks[event.taskId] = {
      ...currentTaskState,
      steps: currentTaskState.steps.slice(0, -1),
      isCorrect: null,
      reachedExit: false
    };
    state.currentTaskIndex = findTaskIndex(safeRouteConfig, event.taskId, state.currentTaskIndex);
    return recalculateSafeRouteCounts(state);
  }

  if (event.eventType === "route_clear") {
    if (currentTaskState.isSolved && currentTaskState.steps.length === 0) {
      return recalculateSafeRouteCounts(state);
    }

    state.tasks[event.taskId] = {
      ...currentTaskState,
      steps: [],
      isSolved: false,
      isCorrect: null,
      reachedExit: false
    };
    state.currentTaskIndex = findTaskIndex(safeRouteConfig, event.taskId, state.currentTaskIndex);
    return recalculateSafeRouteCounts(state);
  }

  const taskConfig = safeRouteConfig?.tasks.find((task) => task.id === event.taskId);
  if (!taskConfig) {
    return recalculateSafeRouteCounts(state);
  }

  const evaluation = evaluateRouteTask(taskConfig, currentTaskState.steps);
  const solved = evaluation.valid && evaluation.reachedExit && currentTaskState.steps.length === taskConfig.shortestPath.length;
  state.tasks[event.taskId] = {
    ...currentTaskState,
    isSolved: solved,
    isCorrect: solved,
    reachedExit: evaluation.reachedExit
  };

  const nextState = recalculateSafeRouteCounts(state);
  if (!solved) {
    nextState.wrongCount += 1;
    return nextState;
  }

  nextState.currentTaskIndex = findNextUnsolvedTaskIndex(safeRouteConfig, nextState);
  return nextState;
}

function recalculateClassifyCounts(state: ClassifyStudentGameState): ClassifyStudentGameState {
  const correctCount = Object.values(state.items).filter((item) => item.correct === true).length;
  return {
    ...state,
    correctCount
  };
}

function recalculateSafeRouteCounts(state: SafeRouteStudentGameState): SafeRouteStudentGameState {
  const correctCount = Object.values(state.tasks).filter((task) => task.isSolved).length;
  return {
    ...state,
    correctCount,
    totalCount: Object.keys(state.tasks).length
  };
}

function evaluateRouteTask(task: SafeRouteTask, steps: Direction[]) {
  let row = task.start.row;
  let col = task.start.col;

  for (const step of steps) {
    const delta = directionDelta(step);
    row += delta.row;
    col += delta.col;

    if (!isWalkable(task.layout, row, col)) {
      return {
        valid: false,
        reachedExit: false
      };
    }
  }

  const reachedExit = task.exits.some((exit) => exit.row === row && exit.col === col);
  return {
    valid: true,
    reachedExit
  };
}

function directionDelta(direction: Direction) {
  const deltas: Record<Direction, { row: number; col: number }> = {
    up: { row: -1, col: 0 },
    right: { row: 0, col: 1 },
    down: { row: 1, col: 0 },
    left: { row: 0, col: -1 }
  };
  return deltas[direction];
}

function isWalkable(layout: string[], row: number, col: number) {
  if (row < 0 || col < 0 || row >= layout.length) {
    return false;
  }

  const line = layout[row];
  if (!line || col >= line.length) {
    return false;
  }

  return line[col] !== "#";
}

function findTaskIndex(
  config: SafeRouteActivityConfig | undefined,
  taskId: string,
  fallback: number
) {
  const index = config?.tasks.findIndex((task) => task.id === taskId) ?? -1;
  return index >= 0 ? index : fallback;
}

function findNextUnsolvedTaskIndex(
  config: SafeRouteActivityConfig | undefined,
  state: SafeRouteStudentGameState
) {
  if (!config) {
    return state.currentTaskIndex;
  }

  const nextIndex = config.tasks.findIndex((task) => !state.tasks[task.id]?.isSolved);
  return nextIndex >= 0 ? nextIndex : config.tasks.length - 1;
}

/** 排序游戏：交换两张卡片 / 提交判卷 */
function applySortEvent(
  state: SortStudentGameState,
  event: OperationEvent,
  config?: ActivityConfig
): StudentGameState {
  const base = {
    lastSeq: Math.max(state.lastSeq, event.seq),
    lastActiveAt: event.timestamp,
    lastEventType: event.eventType
  };

  if (event.eventType === "sort_swap") {
    const { fromIndex, toIndex } = event;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.order.length ||
      toIndex >= state.order.length
    ) {
      return { ...state, ...base };
    }
    const order = state.order.slice();
    [order[fromIndex], order[toIndex]] = [order[toIndex], order[fromIndex]];
    return { ...state, ...base, order, submitted: false };
  }

  if (event.eventType === "submit") {
    const cards = config && config.type === "sort" ? config.cards : [];
    const correctOrder = cards.map((card) => card.id);
    const correctCount = state.order.filter((cardId, index) => correctOrder[index] === cardId).length;
    return {
      ...state,
      ...base,
      submitted: true,
      correctCount,
      wrongCount: Math.max(0, state.order.length - correctCount),
      finishedAt: event.timestamp
    };
  }

  return { ...state, ...base };
}

/** 确定性洗牌：同一学生、同一活动每次得到同一个初始顺序（回放与重连才对得上） */
function shuffleWithSeed(ids: string[], seed: string): string[] {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  const result = ids.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0;
    const swapIndex = hash % (index + 1);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }

  if (result.length > 1 && result.every((id, index) => id === ids[index])) {
    [result[0], result[1]] = [result[1], result[0]];
  }
  return result;
}
