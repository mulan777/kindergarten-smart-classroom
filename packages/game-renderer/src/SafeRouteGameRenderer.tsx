import type { CSSProperties } from "react";
import { createInitialState } from "@smart-classroom/game-engine";
import type {
  Direction,
  OperationEvent,
  SafeRouteActivityConfig,
  SafeRouteStudentGameState,
  SafeRouteTask,
  StudentId
} from "@smart-classroom/shared-types";
import type { RendererVariant } from "./ClassifyGameRenderer";

export interface SafeRouteGameRendererProps {
  config: SafeRouteActivityConfig;
  state?: SafeRouteStudentGameState | null;
  studentId?: StudentId;
  studentName?: string;
  lessonId?: string;
  interactive?: boolean;
  variant?: RendererVariant;
  nextSeq?: () => number;
  onOperationEvent?: (event: OperationEvent) => void;
  onSubmit?: (event: OperationEvent) => void;
}

const DIRECTION_LABELS: Record<Direction, string> = {
  up: "↑",
  right: "→",
  down: "↓",
  left: "←"
};

const DIRECTION_TEXT: Record<Direction, string> = {
  up: "向上",
  right: "向右",
  down: "向下",
  left: "向左"
};

export function SafeRouteGameRenderer({
  config,
  state,
  studentId = "",
  studentName,
  lessonId = "",
  interactive = false,
  variant = "teacher",
  nextSeq,
  onOperationEvent,
  onSubmit
}: SafeRouteGameRendererProps) {
  const effectiveState = (state ?? createInitialState(config, studentId)) as SafeRouteStudentGameState;
  const taskIndex = Math.min(effectiveState.currentTaskIndex, Math.max(0, config.tasks.length - 1));
  const activeTask = config.tasks[taskIndex] ?? config.tasks[0];
  const activeTaskState = effectiveState.tasks[activeTask.id];
  const trace = buildRouteTrace(activeTask, activeTaskState?.steps ?? []);
  const rows = activeTask.layout.length;
  const cols = activeTask.layout[0]?.length ?? 1;
  const isThumbnail = variant === "thumbnail";
  const canSubmit = effectiveState.correctCount >= effectiveState.totalCount && effectiveState.totalCount > 0;

  const emit = (event: OperationEvent) => {
    onOperationEvent?.(event);
  };

  const buildBase = () => ({
    lessonId,
    activityId: config.activityId,
    studentId,
    timestamp: Date.now(),
    seq: nextSeq ? nextSeq() : effectiveState.lastSeq + 1
  });

  const handleDirection = (direction: Direction) => {
    if (!interactive || activeTaskState?.isSolved) {
      return;
    }

    emit({
      ...buildBase(),
      eventType: "route_step",
      taskId: activeTask.id,
      direction
    });
  };

  const handleUndo = () => {
    if (!interactive || !activeTaskState?.steps.length || activeTaskState.isSolved) {
      return;
    }

    emit({
      ...buildBase(),
      eventType: "route_undo",
      taskId: activeTask.id
    });
  };

  const handleClear = () => {
    if (!interactive || (!activeTaskState?.steps.length && !activeTaskState?.isSolved)) {
      return;
    }

    emit({
      ...buildBase(),
      eventType: "route_clear",
      taskId: activeTask.id
    });
  };

  const handleCheck = () => {
    if (!interactive || activeTaskState?.isSolved) {
      return;
    }

    emit({
      ...buildBase(),
      eventType: "route_check",
      taskId: activeTask.id
    });
  };

  return (
    <div className={`sr-renderer sr-renderer--${variant}`}>
      {!isThumbnail ? (
        <div className="sr-renderer__header">
          <div>
            <p className="sr-renderer__eyebrow">{config.title}</p>
            <h2>{activeTask.sceneTitle} · {activeTask.characterName}</h2>
            <p className="sr-renderer__prompt">{activeTask.prompt}</p>
          </div>
          <div className="sr-renderer__progress">
            <strong>
              {effectiveState.correctCount}/{effectiveState.totalCount}
            </strong>
            <span>{studentName ? `${studentName} 的作答进度` : "完成进度"}</span>
          </div>
        </div>
      ) : null}

      {!isThumbnail ? (
        <div className="sr-task-strip">
          {config.tasks.map((task, index) => {
            const taskState = effectiveState.tasks[task.id];
            const statusClass = taskState?.isSolved
              ? "sr-task-chip sr-task-chip--done"
              : index === taskIndex
                ? "sr-task-chip sr-task-chip--active"
                : "sr-task-chip";
            return (
              <div key={task.id} className={statusClass}>
                <strong>
                  {index + 1}. {task.sceneTitle}
                </strong>
                <span>{task.characterName}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="sr-renderer__body">
        <div className="sr-grid-card">
          <div
            className="sr-grid"
            style={
              {
                "--sr-rows": String(rows),
                "--sr-cols": String(cols)
              } as CSSProperties
            }
          >
            {activeTask.layout.map((line, rowIndex) =>
              line.split("").map((cell, colIndex) => {
                const key = `${rowIndex}-${colIndex}`;
                const isBlocked = cell === "#";
                const isStart = activeTask.start.row === rowIndex && activeTask.start.col === colIndex;
                const exit = activeTask.exits.find((candidate) => candidate.row === rowIndex && candidate.col === colIndex);
                const isVisited = trace.visited.has(key);
                const isEnd = trace.current.row === rowIndex && trace.current.col === colIndex;
                const className = [
                  "sr-cell",
                  isBlocked ? "sr-cell--blocked" : "sr-cell--open",
                  isVisited ? "sr-cell--visited" : "",
                  isStart ? "sr-cell--start" : "",
                  exit ? "sr-cell--exit" : "",
                  isEnd ? "sr-cell--current" : ""
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div className={className} key={key}>
                    {isStart ? <span className="sr-cell__badge">{activeTask.startLabel}</span> : null}
                    {exit ? <span className="sr-cell__exit">{exit.label.slice(-1)}</span> : null}
                  </div>
                );
              })
            )}
            <svg className="sr-grid__overlay" viewBox={`0 0 ${cols} ${rows}`} aria-hidden="true">
              {trace.points.slice(1).map((point, index) => {
                const previous = trace.points[index];
                return (
                  <line
                    key={`line-${index}`}
                    className={trace.valid ? "sr-path" : "sr-path sr-path--invalid"}
                    x1={previous.col + 0.5}
                    y1={previous.row + 0.5}
                    x2={point.col + 0.5}
                    y2={point.row + 0.5}
                  />
                );
              })}
              {trace.points.map((point, index) => (
                <g key={`step-${index}`}>
                  <circle
                    className={index === 0 ? "sr-point sr-point--start" : "sr-point"}
                    cx={point.col + 0.5}
                    cy={point.row + 0.5}
                    r={index === 0 ? 0.18 : 0.15}
                  />
                  {index > 0 ? (
                    <text className="sr-step-number" x={point.col + 0.5} y={point.row + 0.58}>
                      {index}
                    </text>
                  ) : null}
                </g>
              ))}
            </svg>
          </div>
        </div>

        {!isThumbnail ? (
          <aside className="sr-side-panel">
            <div className="sr-side-panel__card">
              <span className="sr-side-panel__label">任务要求</span>
              <strong>最短路线共 {activeTask.shortestPath.length} 步</strong>
              <p>{statusMessage(activeTask, activeTaskState, trace)}</p>
            </div>
            <div className="sr-side-panel__card">
              <span className="sr-side-panel__label">方向记录</span>
              <div className="sr-step-strip">
                {(activeTaskState?.steps ?? []).length === 0 ? (
                  <span className="sr-step-strip__empty">还没有记录方向</span>
                ) : (
                  (activeTaskState?.steps ?? []).map((direction, index) => (
                    <span key={`${direction}-${index}`} className="sr-step-pill">
                      {index + 1}
                      {DIRECTION_LABELS[direction]}
                    </span>
                  ))
                )}
              </div>
            </div>
            <div className="sr-side-panel__card">
              <span className="sr-side-panel__label">出口对比</span>
              {activeTask.exits.map((exit) => (
                <div key={exit.id} className="sr-exit-row">
                  <strong>{exit.label}</strong>
                  <span>
                    第 {exit.row + 1} 行，第 {exit.col + 1} 列
                  </span>
                </div>
              ))}
            </div>
          </aside>
        ) : null}
      </div>

      {interactive && !isThumbnail ? (
        <div className="sr-controls">
          <div className="sr-direction-pad">
            <button type="button" className="sr-direction sr-direction--up" onClick={() => handleDirection("up")}>
              {DIRECTION_TEXT.up}
            </button>
            <button type="button" className="sr-direction sr-direction--left" onClick={() => handleDirection("left")}>
              {DIRECTION_TEXT.left}
            </button>
            <button type="button" className="sr-direction sr-direction--right" onClick={() => handleDirection("right")}>
              {DIRECTION_TEXT.right}
            </button>
            <button type="button" className="sr-direction sr-direction--down" onClick={() => handleDirection("down")}>
              {DIRECTION_TEXT.down}
            </button>
          </div>
          <div className="sr-actions">
            <button type="button" onClick={handleUndo} disabled={!activeTaskState?.steps.length || activeTaskState.isSolved}>
              撤销一步
            </button>
            <button type="button" onClick={handleClear} disabled={!activeTaskState?.steps.length && !activeTaskState?.isSolved}>
              清空路线
            </button>
            <button type="button" onClick={handleCheck} disabled={activeTaskState?.isSolved || !activeTaskState?.steps.length}>
              检查这一条
            </button>
            <button
              type="button"
              className="sr-actions__submit"
              disabled={!canSubmit}
              onClick={() => {
                const event: OperationEvent = {
                  ...buildBase(),
                  eventType: "submit"
                };
                onOperationEvent?.(event);
                onSubmit?.(event);
              }}
            >
              提交活动
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function SafeRouteStudentInteractiveGame(props: SafeRouteGameRendererProps) {
  return <SafeRouteGameRenderer {...props} interactive variant="student" />;
}

export function SafeRouteStudentThumbnailGame(props: SafeRouteGameRendererProps) {
  return <SafeRouteGameRenderer {...props} interactive={false} variant="thumbnail" />;
}

export function SafeRouteStudentZoomGame(props: SafeRouteGameRendererProps) {
  return <SafeRouteGameRenderer {...props} interactive={false} variant="zoom" />;
}

export function SafeRouteTeacherReadonlyGame(props: SafeRouteGameRendererProps) {
  return <SafeRouteGameRenderer {...props} interactive={false} variant="teacher" />;
}

function buildRouteTrace(task: SafeRouteTask, steps: Direction[]) {
  const points = [{ row: task.start.row, col: task.start.col }];
  const visited = new Set([`${task.start.row}-${task.start.col}`]);
  let row = task.start.row;
  let col = task.start.col;
  let valid = true;

  for (const direction of steps) {
    const delta = directionDelta(direction);
    const nextRow = row + delta.row;
    const nextCol = col + delta.col;
    if (!isWalkable(task.layout, nextRow, nextCol)) {
      valid = false;
      break;
    }

    row = nextRow;
    col = nextCol;
    points.push({ row, col });
    visited.add(`${row}-${col}`);
  }

  const reachedExit = task.exits.some((exit) => exit.row === row && exit.col === col);
  return {
    points,
    visited,
    current: { row, col },
    valid,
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

function statusMessage(
  task: SafeRouteTask,
  taskState: SafeRouteStudentGameState["tasks"][string] | undefined,
  trace: ReturnType<typeof buildRouteTrace>
) {
  if (taskState?.isSolved) {
    return `这条路线正确，而且只用了 ${task.shortestPath.length} 步。`;
  }

  if (taskState?.isCorrect === false) {
    if (!trace.valid) {
      return "路线碰到了墙体或房间，试着重新规划。";
    }
    if (!trace.reachedExit) {
      return "路线还没有到达安全出口，再看看出口在哪里。";
    }
    return `已经到出口了，但还不是最短路线，目标是 ${task.shortestPath.length} 步。`;
  }

  if ((taskState?.steps.length ?? 0) === 0) {
    return "先观察起点和两个出口，再用方向按钮记录每一步。";
  }

  return "画完以后点“检查这一条”，看看是不是最短安全路线。";
}
