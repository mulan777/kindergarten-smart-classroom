import { useEffect, useMemo, useRef, useState } from "react";
import { createInitialState } from "@smart-classroom/game-engine";
import type {
  ClassifyActivityConfig,
  ClassifyStudentGameState,
  ItemId,
  OperationEvent,
  StudentId,
  TargetId
} from "@smart-classroom/shared-types";

export type RendererVariant = "student" | "teacher" | "thumbnail" | "zoom";

export interface ClassifyGameRendererProps {
  config: ClassifyActivityConfig;
  state?: ClassifyStudentGameState | null;
  studentId?: StudentId;
  studentName?: string;
  lessonId?: string;
  interactive?: boolean;
  variant?: RendererVariant;
  nextSeq?: () => number;
  onOperationEvent?: (event: OperationEvent) => void;
  onSubmit?: (event: OperationEvent) => void;
}

const VIEWBOX_WIDTH = 1000;
const VIEWBOX_HEIGHT = 620;
const MOVE_THROTTLE_MS = 80;

interface RatioPoint {
  xRatio: number;
  yRatio: number;
}

interface TargetLayout {
  id: TargetId;
  name: string;
  color: string;
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
}

export function ClassifyGameRenderer({
  config,
  state,
  studentId = "",
  studentName,
  lessonId = "",
  interactive = false,
  variant = "teacher",
  nextSeq,
  onOperationEvent
}: ClassifyGameRendererProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const localSeqRef = useRef(0);
  const lastMoveAtRef = useRef(0);
  const dragOffsetRef = useRef<RatioPoint>({ xRatio: 0, yRatio: 0 });
  const localDragFrameRef = useRef<number | null>(null);
  const pendingLocalDragPointRef = useRef<RatioPoint | null>(null);
  const [draggingItemId, setDraggingItemId] = useState<ItemId | null>(null);
  const [localDragPoint, setLocalDragPoint] = useState<RatioPoint | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "failure"; message: string } | null>(null);
  const effectiveState = (state ?? createInitialState(config, studentId)) as ClassifyStudentGameState;
  const shouldSmooth = !interactive && variant !== "thumbnail";
  const smoothPositions = useSmoothItemPositions(config, effectiveState, shouldSmooth);
  const targetLayouts = useMemo(() => getTargetLayouts(config), [config]);
  const isThumbnail = variant === "thumbnail";

  useEffect(() => {
    return () => {
      if (localDragFrameRef.current !== null) {
        window.cancelAnimationFrame(localDragFrameRef.current);
      }
    };
  }, []);

  const emit = (event: OperationEvent) => {
    onOperationEvent?.(event);
  };

  const buildBase = () => ({
    lessonId,
    activityId: config.activityId,
    studentId,
    timestamp: Date.now(),
    seq: nextSeq ? nextSeq() : ++localSeqRef.current
  });

  const pointFromPointer = (event: React.PointerEvent): RatioPoint => {
    const svg = svgRef.current;
    if (!svg) {
      return { xRatio: 0, yRatio: 0 };
    }

    const rect = svg.getBoundingClientRect();
    return {
      xRatio: clampRatio((event.clientX - rect.left) / rect.width),
      yRatio: clampRatio((event.clientY - rect.top) / rect.height)
    };
  };

  const handlePointerDown = (event: React.PointerEvent<SVGGElement>, itemId: ItemId) => {
    if (!interactive) {
      return;
    }

    event.preventDefault();
    const pointerPoint = pointFromPointer(event);
    const itemState = effectiveState.items[itemId];
    const itemPoint = {
      xRatio: itemState?.xRatio ?? config.items.find((item) => item.id === itemId)?.initialXRatio ?? 0.5,
      yRatio: itemState?.yRatio ?? config.items.find((item) => item.id === itemId)?.initialYRatio ?? 0.2
    };
    dragOffsetRef.current = {
      xRatio: itemPoint.xRatio - pointerPoint.xRatio,
      yRatio: itemPoint.yRatio - pointerPoint.yRatio
    };
    svgRef.current?.setPointerCapture(event.pointerId);
    setDraggingItemId(itemId);
    setLocalDragPoint(itemPoint);
    lastMoveAtRef.current = 0;
    emit({
      ...buildBase(),
      eventType: "drag_start",
      itemId
    });
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive || !draggingItemId) {
      return;
    }

    const now = Date.now();
    const point = pointWithDragOffset(pointFromPointer(event), dragOffsetRef.current);
    updateLocalDragPoint(point);
    if (now - lastMoveAtRef.current < MOVE_THROTTLE_MS) {
      return;
    }

    lastMoveAtRef.current = now;
    emit({
      ...buildBase(),
      eventType: "drag_move",
      itemId: draggingItemId,
      ...point
    });
  };

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive || !draggingItemId) {
      return;
    }

    const point = pointWithDragOffset(pointFromPointer(event), dragOffsetRef.current);
    const target = findTargetAt(point, targetLayouts);
    const itemId = draggingItemId;
    const timestamp = Date.now();
    setDraggingItemId(null);
    setLocalDragPoint(null);
    svgRef.current?.releasePointerCapture(event.pointerId);

    emit({
      ...buildBase(),
      timestamp,
      eventType: "drag_end",
      itemId,
      targetId: target?.id ?? null,
      ...point
    });

    if (target) {
      const item = config.items.find((candidate) => candidate.id === itemId);
      const correct = item?.correctTargetId === target.id;
      if (correct) {
        setFeedback({ kind: "success", message: config.successFeedback?.message || "真棒，放对了！" });
      } else {
        setFeedback({ kind: "failure", message: config.failureFeedback?.message || "再想一想，试试看别的分类。" });
      }
      emit({
        ...buildBase(),
        timestamp: timestamp + 1,
        eventType: "drop_result",
        itemId,
        targetId: target.id,
        correct
      });
    }
  };

  return (
    <div className={`sc-renderer sc-renderer--${variant}`}>
      <svg
        ref={svgRef}
        className="sc-renderer__svg"
        viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
        role="img"
        aria-label={studentName ? `${studentName} 的分类活动画面` : "分类活动画面"}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          setDraggingItemId(null);
          setLocalDragPoint(null);
        }}
      >
        {/* 背景：有自定义图片则铺满，否则用默认填充矩形 */}
        {(config as any).backgroundImageSrc ? (
          <image
            href={(config as any).backgroundImageSrc}
            x="0" y="0"
            width={VIEWBOX_WIDTH}
            height={VIEWBOX_HEIGHT}
            preserveAspectRatio="xMidYMid slice"
          />
        ) : (
          <rect className="sc-renderer__stage" x="0" y="0" width={VIEWBOX_WIDTH} height={VIEWBOX_HEIGHT} />
        )}
        <g className="sc-renderer__title">
          <text x="48" y="62">{config.title}</text>
          {!isThumbnail && studentName ? <text className="sc-renderer__student" x="48" y="102">{studentName}</text> : null}
        </g>

        <g className="sc-renderer__targets">
          {targetLayouts.map((target) => {
            const rect = ratioRectToViewBox(target);
            return (
              <g key={target.id}>
                <rect
                  className="sc-renderer__target"
                  x={rect.x}
                  y={rect.y}
                  width={rect.width}
                  height={rect.height}
                  rx="8"
                  style={{ "--target-color": target.color } as React.CSSProperties}
                />
                <text className="sc-renderer__target-label" x={rect.x + 28} y={rect.y + 46}>
                  {target.name}
                </text>
              </g>
            );
          })}
        </g>

        <g className="sc-renderer__items">
          {config.items.map((item) => {
            const itemState = effectiveState.items[item.id];
            const smoothPoint = smoothPositions[item.id];
            const point =
              interactive && draggingItemId === item.id && localDragPoint
                ? localDragPoint
                : smoothPoint ?? {
                    xRatio: itemState?.xRatio ?? item.initialXRatio ?? 0.5,
                    yRatio: itemState?.yRatio ?? item.initialYRatio ?? 0.2
                  };
            const x = point.xRatio * VIEWBOX_WIDTH;
            const y = point.yRatio * VIEWBOX_HEIGHT;
            const correctnessClass =
              itemState?.correct === true
                ? "sc-renderer__item--correct"
                : itemState?.correct === false
                  ? "sc-renderer__item--wrong"
                  : "";

            return (
              <g
                key={item.id}
                className={`sc-renderer__item ${correctnessClass} ${interactive ? "sc-renderer__item--interactive" : ""}`}
                transform={`translate(${x} ${y})`}
                onPointerDown={(event) => handlePointerDown(event, item.id)}
              >
                <ItemVisual visual={item.visual ?? "generic"} imageSrc={item.image} />
                {!isThumbnail ? <text className="sc-renderer__item-label" x="0" y="74">{item.name}</text> : null}
              </g>
            );
          })}
        </g>
      </svg>
      {interactive && feedback ? (
        <div className={`sc-feedback sc-feedback--${feedback.kind}`} role="alertdialog" aria-live="polite" onClick={() => setFeedback(null)}>
          <div className="sc-feedback__panel" onClick={(event) => event.stopPropagation()}>
            <div className="sc-feedback__icon" aria-hidden>{feedback.kind === "success" ? "🎉" : "🤔"}</div>
            <p className="sc-feedback__msg">{feedback.message}</p>
            <button type="button" className="sc-feedback__btn" onClick={() => setFeedback(null)}>知道啦</button>
          </div>
        </div>
      ) : null}
    </div>
  );

  function updateLocalDragPoint(point: RatioPoint) {
    pendingLocalDragPointRef.current = point;
    if (localDragFrameRef.current !== null) {
      return;
    }

    localDragFrameRef.current = window.requestAnimationFrame(() => {
      localDragFrameRef.current = null;
      if (pendingLocalDragPointRef.current) {
        setLocalDragPoint(pendingLocalDragPointRef.current);
      }
    });
  }
}

export function StudentInteractiveGame(props: ClassifyGameRendererProps) {
  const state = (props.state ?? createInitialState(props.config, props.studentId)) as ClassifyStudentGameState;
  const canSubmit = state.correctCount >= state.totalCount && state.totalCount > 0;
  const [submitFeedback, setSubmitFeedback] = useState<string>("");
  const submit = () => {
    setSubmitFeedback(props.config.successFeedback?.message || "真棒，全部放对了！");
    const event: OperationEvent = {
      lessonId: props.lessonId ?? "",
      activityId: props.config.activityId,
      studentId: props.studentId ?? "",
      timestamp: Date.now(),
      seq: props.nextSeq ? props.nextSeq() : state.lastSeq + 1,
      eventType: "submit"
    };
    props.onOperationEvent?.(event);
    props.onSubmit?.(event);
  };

  return (
    <div className="sc-student-game">
      <ClassifyGameRenderer {...props} state={state} interactive variant="student" />
      <div className="sc-student-game__bar">
        <span>完成进度 {state.correctCount}/{state.totalCount}</span>
        <button className="sc-student-game__submit" type="button" disabled={!canSubmit} onClick={submit}>
          提交答案
        </button>
      </div>
      {submitFeedback ? (
        <div className="sc-feedback sc-feedback--success" role="alertdialog" aria-live="polite" onClick={() => setSubmitFeedback("")}>
          <div className="sc-feedback__panel" onClick={(event) => event.stopPropagation()}>
            <div className="sc-feedback__icon" aria-hidden>🎉</div>
            <p className="sc-feedback__msg">{submitFeedback}</p>
            <button type="button" className="sc-feedback__btn" onClick={() => setSubmitFeedback("")}>知道啦</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function TeacherReadonlyGame(props: ClassifyGameRendererProps) {
  return <ClassifyGameRenderer {...props} interactive={false} variant="teacher" />;
}

export function StudentThumbnailGame(props: ClassifyGameRendererProps) {
  return <ClassifyGameRenderer {...props} interactive={false} variant="thumbnail" />;
}

export function StudentZoomGame(props: ClassifyGameRendererProps) {
  return <ClassifyGameRenderer {...props} interactive={false} variant="zoom" />;
}

function ItemVisual({ visual, imageSrc }: { visual: string; imageSrc?: string }) {
  // 优先用自定义图片
  if (imageSrc) {
    return (
      <g>
        <rect x="-44" y="-52" width="88" height="88" rx="12" className="sc-item-img-bg" />
        <image
          href={imageSrc}
          x="-40" y="-48"
          width="80"
          height="80"
          preserveAspectRatio="xMidYMid meet"
          clipPath="url(#item-clip)"
          style={{ borderRadius: 8 }}
        />
      </g>
    );
  }

  if (visual === "apple") {
    return (
      <g>
        <circle className="sc-food sc-food--apple" cx="-10" cy="4" r="36" />
        <circle className="sc-food sc-food--apple" cx="13" cy="4" r="34" />
        <path className="sc-food-stem" d="M0 -28 C4 -50 20 -58 34 -58" />
        <path className="sc-food-leaf" d="M18 -44 C46 -58 58 -34 28 -28 Z" />
      </g>
    );
  }

  if (visual === "banana") {
    return (
      <g>
        <path className="sc-food sc-food--banana" d="M-54 8 C-10 72 58 42 62 -28 C38 18 -10 22 -48 -18 Z" />
        <path className="sc-food-detail" d="M-34 10 C-4 42 34 30 48 -8" />
      </g>
    );
  }

  if (visual === "carrot") {
    return (
      <g>
        <path className="sc-food-leaf" d="M-8 -42 L-34 -76 L-12 -58 L0 -88 L10 -58 L34 -76 L12 -42 Z" />
        <path className="sc-food sc-food--carrot" d="M-42 -30 C-20 56 18 70 44 -30 Z" />
        <path className="sc-food-detail" d="M-22 -2 L16 -8 M-10 24 L24 16" />
      </g>
    );
  }

  if (visual === "tomato") {
    return (
      <g>
        <circle className="sc-food sc-food--tomato" cx="0" cy="6" r="42" />
        <path className="sc-food-leaf" d="M0 -46 L10 -24 L34 -34 L18 -12 L42 -4 L14 0 L0 22 L-14 0 L-42 -4 L-18 -12 L-34 -34 L-10 -24 Z" />
      </g>
    );
  }

  return (
    <g>
      <circle className="sc-food sc-food--generic" cx="0" cy="0" r="40" />
    </g>
  );
}

function getTargetLayouts(config: ClassifyActivityConfig): TargetLayout[] {
  const count = Math.max(1, config.targets.length);
  const gap = 0.04;
  const width = (0.86 - gap * (count - 1)) / count;

  return config.targets.map((target, index) => ({
    id: target.id,
    name: target.name,
    color: target.color,
    xRatio: 0.07 + index * (width + gap),
    yRatio: 0.53,
    widthRatio: width,
    heightRatio: 0.38
  }));
}

function ratioRectToViewBox(target: TargetLayout) {
  return {
    x: target.xRatio * VIEWBOX_WIDTH,
    y: target.yRatio * VIEWBOX_HEIGHT,
    width: target.widthRatio * VIEWBOX_WIDTH,
    height: target.heightRatio * VIEWBOX_HEIGHT
  };
}

function findTargetAt(point: RatioPoint, layouts: TargetLayout[]) {
  return layouts.find(
    (target) =>
      point.xRatio >= target.xRatio &&
      point.xRatio <= target.xRatio + target.widthRatio &&
      point.yRatio >= target.yRatio &&
      point.yRatio <= target.yRatio + target.heightRatio
  );
}

function clampRatio(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function pointWithDragOffset(point: RatioPoint, offset: RatioPoint): RatioPoint {
  return {
    xRatio: clampRatio(point.xRatio + offset.xRatio),
    yRatio: clampRatio(point.yRatio + offset.yRatio)
  };
}

function getStatePositions(config: ClassifyActivityConfig, state: ClassifyStudentGameState): Record<ItemId, RatioPoint> {
  return Object.fromEntries(
    config.items.map((item) => {
      const itemState = state.items[item.id];
      return [
        item.id,
        {
          xRatio: itemState?.xRatio ?? item.initialXRatio ?? 0.5,
          yRatio: itemState?.yRatio ?? item.initialYRatio ?? 0.2
        }
      ];
    })
  );
}

function useSmoothItemPositions(
  config: ClassifyActivityConfig,
  state: ClassifyStudentGameState,
  enabled: boolean
): Record<ItemId, RatioPoint> {
  const [positions, setPositions] = useState<Record<ItemId, RatioPoint>>(() => getStatePositions(config, state));
  const positionsRef = useRef(positions);
  const targetRef = useRef(positions);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const nextTarget = getStatePositions(config, state);
    targetRef.current = nextTarget;

    if (!enabled || hasDifferentKeys(positionsRef.current, nextTarget)) {
      positionsRef.current = nextTarget;
      setPositions(nextTarget);
      return;
    }

    if (frameRef.current === null) {
      frameRef.current = window.requestAnimationFrame(tick);
    }
  }, [config, enabled, state, state.lastSeq]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
    };
  }, []);

  return positions;

  function tick() {
    frameRef.current = null;
    const current = positionsRef.current;
    const target = targetRef.current;
    let settled = true;
    const next: Record<ItemId, RatioPoint> = {};

    for (const item of config.items) {
      const currentPoint = current[item.id] ?? target[item.id];
      const targetPoint = target[item.id] ?? currentPoint;
      const dx = targetPoint.xRatio - currentPoint.xRatio;
      const dy = targetPoint.yRatio - currentPoint.yRatio;
      const closeEnough = Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001;
      next[item.id] = closeEnough
        ? targetPoint
        : {
            xRatio: currentPoint.xRatio + dx * 0.28,
            yRatio: currentPoint.yRatio + dy * 0.28
          };
      settled = settled && closeEnough;
    }

    positionsRef.current = next;
    setPositions(next);

    if (!settled) {
      frameRef.current = window.requestAnimationFrame(tick);
    }
  }
}

function hasDifferentKeys(left: Record<ItemId, RatioPoint>, right: Record<ItemId, RatioPoint>) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length !== rightKeys.length || leftKeys.some((key) => !(key in right));
}
