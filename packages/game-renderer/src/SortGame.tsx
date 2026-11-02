import { useEffect, useRef, useState } from "react";
import type {
  OperationEvent,
  SortActivityConfig,
  SortStudentGameState,
  StudentId
} from "@smart-classroom/shared-types";

export type RendererVariant = "student" | "teacher" | "thumbnail" | "zoom";

export interface SortGameRendererProps {
  config: SortActivityConfig;
  state?: SortStudentGameState | null;
  studentId?: StudentId;
  studentName?: string;
  lessonId?: string;
  interactive?: boolean;
  variant?: RendererVariant;
  nextSeq?: () => number;
  onOperationEvent?: (event: OperationEvent) => void;
  onSubmit?: (event: OperationEvent) => void;
}

/**
 * 排序游戏渲染器：把卡片按正确顺序排回去。
 * 交互用"点一张、再点另一张交换"，比拖拽在平板上更稳，孩子也不会拖丢。
 */
export function SortGameRenderer({
  config,
  state,
  studentId = "",
  lessonId = "",
  interactive = false,
  variant = "teacher",
  nextSeq,
  onOperationEvent,
  onSubmit
}: SortGameRendererProps) {
  const localSeqRef = useRef(0);
  const [order, setOrder] = useState<string[]>(() =>
    state?.order?.length
      ? state.order
      : config.cards.map((card) => card.id)
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState<boolean>(Boolean(state?.submitted));

  // 服务端状态变化（重连/回放/老师重置）时跟上
  useEffect(() => {
    if (state?.order?.length) {
      setOrder(state.order);
      setSubmitted(Boolean(state.submitted));
      setSelectedIndex(null);
    }
    // 只在事件序号变化时同步，避免每次 render 覆盖本地交换
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.lastSeq, state?.order?.join(",")]);

  const nextSequence = () => {
    if (nextSeq) {
      return nextSeq();
    }
    localSeqRef.current += 1;
    return localSeqRef.current;
  };

  const emit = (event: OperationEvent) => {
    onOperationEvent?.(event);
  };

  const handleCardClick = (index: number) => {
    if (!interactive) {
      return;
    }
    if (selectedIndex === null) {
      setSelectedIndex(index);
      return;
    }
    if (selectedIndex === index) {
      setSelectedIndex(null);
      return;
    }

    const nextOrder = order.slice();
    [nextOrder[selectedIndex], nextOrder[index]] = [nextOrder[index], nextOrder[selectedIndex]];
    setOrder(nextOrder);
    setSelectedIndex(null);
    emit({
      eventType: "sort_swap",
      lessonId,
      activityId: config.activityId,
      studentId,
      timestamp: Date.now(),
      seq: nextSequence(),
      fromIndex: selectedIndex,
      toIndex: index
    } as OperationEvent);
  };

  const handleSubmit = () => {
    if (!interactive || submitted) {
      return;
    }
    setSubmitted(true);
    const event = {
      eventType: "submit",
      lessonId,
      activityId: config.activityId,
      studentId,
      timestamp: Date.now(),
      seq: nextSequence()
    } as OperationEvent;
    if (onSubmit) {
      onSubmit(event);
    } else {
      emit(event);
    }
  };

  const correctOrder = config.cards.map((card) => card.id);
  const cardById = new Map(config.cards.map((card) => [card.id, card]));
  const showResult = submitted || Boolean(state?.submitted);
  const compact = variant === "thumbnail";

  return (
    <div className={compact ? "sort-game sort-game--compact" : "sort-game"}>
      {config.prompt ? <p className="sort-game__prompt">{config.prompt}</p> : null}

      <div className="sort-game__row">
        {order.map((cardId, index) => {
          const card = cardById.get(cardId);
          const isCorrect = showResult ? correctOrder[index] === cardId : null;
          const classes = [
            "sort-card",
            selectedIndex === index ? "sort-card--selected" : "",
            showResult && isCorrect === true ? "sort-card--right" : "",
            showResult && isCorrect === false ? "sort-card--wrong" : ""
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              type="button"
              key={`${cardId}-${index}`}
              className={classes}
              onClick={() => handleCardClick(index)}
              disabled={!interactive}
            >
              <span className="sort-card__index">{index + 1}</span>
              {card?.image ? (
                <img className="sort-card__image" src={card.image} alt={card?.name ?? ""} />
              ) : null}
              <span className="sort-card__name">{card?.name ?? cardId}</span>
            </button>
          );
        })}
      </div>

      {interactive ? (
        <div className="sort-game__foot">
          <span className="sort-game__hint">
            {selectedIndex === null ? "先点一张卡片，再点另一张，就可以换位置" : "再点一张卡片换过来"}
          </span>
          <button
            type="button"
            className="sort-game__submit"
            onClick={handleSubmit}
            disabled={submitted}
          >
            {submitted ? "已提交" : "提交答案"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SortStudentInteractiveGame(props: SortGameRendererProps) {
  return <SortGameRenderer {...props} interactive variant="student" />;
}

export function SortStudentThumbnailGame(props: SortGameRendererProps) {
  return <SortGameRenderer {...props} interactive={false} variant="thumbnail" />;
}

export function SortStudentZoomGame(props: SortGameRendererProps) {
  return <SortGameRenderer {...props} interactive={false} variant="zoom" />;
}

export function SortTeacherReadonlyGame(props: SortGameRendererProps) {
  return <SortGameRenderer {...props} interactive={false} variant="teacher" />;
}
