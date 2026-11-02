import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  BUILTIN_ACTIVITY_LOGICS,
  DEFAULT_DESIGNED_ACTIVITY,
  DEFAULT_SAFE_ROUTE_ACTIVITY,
  type ActivityType,
  type Arithmetic10RuleConfig,
  type ClassifyRuleConfig,
  type ClassifyGameItemDef,
  type DesignedActivity,
  type DesignerAnimationDirection,
  type DesignerAnimationStep,
  type DesignerAnimationTrigger,
  type DesignerAnimationType,
  type DesignerLayer,
  type DesignerShapeType,
  type FeedbackConfig,
  type FeedbackStyle,
  type SafeRouteRuleConfig,
  type SortRuleConfig,
  type SafeRouteTask
} from "@smart-classroom/shared-types";
import { SafeRouteGameRenderer } from "@smart-classroom/game-renderer";
import { ClassifyGameRenderer } from "@smart-classroom/game-renderer";

const STORAGE_KEY = "smart-classroom:designed-activities";
// 备课草稿：保存“正在编辑但还没点保存”的内容，防止刷新/误关丢失。
const DRAFT_KEY = "smart-classroom:designer-draft";

interface DesignerDraft {
  pages: DesignedActivity[];
  activePageIndex: number;
  savedAt: number;
}

function loadDraft(): DesignerDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DesignerDraft;
    if (!parsed?.pages?.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveDraft(pages: DesignedActivity[], activePageIndex: number) {
  try {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ pages, activePageIndex, savedAt: Date.now() } satisfies DesignerDraft)
    );
  } catch {
    /* localStorage 写满或不可用时静默忽略，不阻断备课 */
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

interface ActivityDesignerProps {
  onBack: () => void;
  /** 服务端课件库（跨设备共享），为空时退回本地缓存 */
  activities?: DesignedActivity[];
  /** 点了"保存游戏"后回调，由外层提交到课件库 */
  onSaved?: (activity: DesignedActivity) => void;
}

interface DragSession {
  layerId: string;
  startClientX: number;
  startClientY: number;
  startXRatio: number;
  startYRatio: number;
  stageWidth: number;
  stageHeight: number;
}

const FEEDBACK_STYLES: Array<{ value: FeedbackStyle; label: string }> = [
  { value: "thumbs_up", label: "大拇指" },
  { value: "star", label: "星星" },
  { value: "smile", label: "笑脸" },
  { value: "flower", label: "小花" },
  { value: "custom", label: "自定义图片" }
];

const SHAPES: Array<{ value: DesignerShapeType; label: string }> = [
  { value: "rectangle", label: "矩形" },
  { value: "circle", label: "圆形" },
  { value: "triangle", label: "三角形" },
  { value: "line", label: "直线" },
  { value: "arrow", label: "箭头" },
  { value: "star", label: "星形" }
];

const ANIMATIONS: Array<{ value: DesignerAnimationType; label: string }> = [
  { value: "none", label: "无" },
  { value: "fade_in", label: "淡入" },
  { value: "wipe", label: "擦入" },
  { value: "float", label: "浮现" },
  { value: "zoom", label: "放大" },
  { value: "move_in", label: "移入" },
  { value: "pulse", label: "强调" },
  { value: "fade_out", label: "淡出" },
  { value: "move_out", label: "移出" },
  { value: "custom_path", label: "自定义路径" }
];

const ANIMATION_DIRECTIONS: Array<{ value: DesignerAnimationDirection; label: string }> = [
  { value: "none", label: "无方向" },
  { value: "left", label: "从左到右" },
  { value: "right", label: "从右到左" },
  { value: "top", label: "从上到下" },
  { value: "bottom", label: "从下到上" },
  { value: "top_left", label: "左上" },
  { value: "top_right", label: "右上" },
  { value: "bottom_left", label: "左下" },
  { value: "bottom_right", label: "右下" }
];

const ANIMATION_TRIGGERS: Array<{ value: DesignerAnimationTrigger; label: string }> = [
  { value: "on_click", label: "点击下一页触发" },
  { value: "with_previous", label: "与上一个动画同时" },
  { value: "after_previous", label: "上一个动画之后" },
  { value: "on_page", label: "页面出现时" }
];

const BACKGROUND_THEMES = [
  { name: "白板", color: "#ffffff" },
  { name: "清新绿", color: "#f3faf6" },
  { name: "天空蓝", color: "#eef8ff" },
  { name: "暖阳黄", color: "#fff8dd" },
  { name: "粉色童趣", color: "#fff0f6" }
];

type InspectorTab = "properties" | "animation" | "background" | "order" | "logic";
type AnimationPhase = "entrance" | "emphasis" | "exit";

interface AnimationPreviewState {
  layerId: string;
  step: DesignerAnimationStep;
  token: number;
}

interface LayerPlaybackState {
  hidden: boolean;
  activeStep: DesignerAnimationStep | null;
  token: number;
}

type AnimationBatch = DesignerAnimationStep[];
type AnimationSegment = AnimationBatch[];

export default function ActivityDesigner({ onBack, activities, onSaved }: ActivityDesignerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const animationTimersRef = useRef<number[]>([]);
  const timelineSegmentsRef = useRef<AnimationSegment[]>([]);
  const timelineRunTokenRef = useRef(0);
  const [activity, setActivity] = useState<DesignedActivity>(() => createActivity("classify"));
  const [savedActivities, setSavedActivities] = useState<DesignedActivity[]>(() =>
    activities?.length ? activities : loadSavedActivities()
  );
  const [pages, setPages] = useState<DesignedActivity[]>(() => [createActivity("classify")]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [selectedLayerId, setSelectedLayerId] = useState<string>(activity.layers[0]?.id ?? "");
  const [selectedAnimationStepId, setSelectedAnimationStepId] = useState("");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("properties");
  const [presenting, setPresenting] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [animationPreview, setAnimationPreview] = useState<AnimationPreviewState | null>(null);
  const [layerPlayback, setLayerPlayback] = useState<Record<string, LayerPlaybackState>>({});
  const [timelineRunning, setTimelineRunning] = useState(false);
  const [remainingTimelineSegments, setRemainingTimelineSegments] = useState(0);
  const draftTimerRef = useRef<number | null>(null);
  const draftReadyRef = useRef(false);

  // 挂载时尝试恢复上次未保存的草稿（刷新/误关后不丢）
  useEffect(() => {
    const draft = loadDraft();
    if (draft && draft.pages.length) {
      const index = Math.min(Math.max(0, draft.activePageIndex), draft.pages.length - 1);
      const restored = draft.pages.map((page) => cloneActivity(page));
      setPages(restored);
      setActivePageIndex(index);
      setActivity(cloneActivity(restored[index]));
      setSelectedLayerId(restored[index].layers[0]?.id ?? "");
      setSelectedAnimationStepId("");
    }
    draftReadyRef.current = true;
    return () => {
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
      }
    };
    // 仅挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 编辑内容变化时，防抖（400ms）写入草稿
  useEffect(() => {
    if (!draftReadyRef.current) return;
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = window.setTimeout(() => {
      const snapshot = pages.map((page, index) =>
        index === activePageIndex ? cloneActivity(activity) : cloneActivity(page)
      );
      saveDraft(snapshot, activePageIndex);
    }, 400);
  }, [activity, pages, activePageIndex]);

  const selectedLayer = useMemo(
    () => activity.layers.find((layer) => layer.id === selectedLayerId) ?? null,
    [activity.layers, selectedLayerId]
  );
  const selectedLayerAnimationSteps = useMemo(
    () => getLayerAnimationSteps(activity.animationSteps, selectedLayerId),
    [activity.animationSteps, selectedLayerId]
  );
  const selectedAnimationStep = useMemo(
    () => selectedLayerAnimationSteps.find((step) => step.id === selectedAnimationStepId) ?? selectedLayerAnimationSteps[0] ?? null,
    [selectedAnimationStepId, selectedLayerAnimationSteps]
  );
  const sortedLayers = useMemo(
    () => activity.layers.filter((layer) => layer.visible).slice().sort((a, b) => a.zIndex - b.zIndex),
    [activity.layers]
  );

  useEffect(() => {
    if (!selectedLayer && activity.layers[0]) {
      setSelectedLayerId(activity.layers[0].id);
    }
  }, [activity.layers, selectedLayer]);

  useEffect(() => {
    if (!selectedLayerAnimationSteps.length) {
      setSelectedAnimationStepId("");
      return;
    }

    if (!selectedLayerAnimationSteps.some((step) => step.id === selectedAnimationStepId)) {
      setSelectedAnimationStepId(selectedLayerAnimationSteps[0].id);
    }
  }, [selectedAnimationStepId, selectedLayerAnimationSteps]);

  const updateActivity = (updater: (current: DesignedActivity) => DesignedActivity) => {
    setActivity((current) => updater(current));
  };

  /** 安全路线：把新的 safeRoute 同步到所有页面 */
  const syncSafeRouteToAllPages = (newSafeRoute: SafeRouteRuleConfig) => {
    setActivity((current) => ({ ...current, rule: { ...current.rule, safeRoute: newSafeRoute } }));
    setPages((current) => current.map((p) => ({ ...p, rule: { ...p.rule, safeRoute: newSafeRoute } })));
  };

  /** 安全路线：新增一个关卡，同时新增对应页面，并跳转到新页 */
  const addSafeRouteTaskPage = (newSafeRoute: SafeRouteRuleConfig) => {
    const newTask = newSafeRoute.tasks[newSafeRoute.tasks.length - 1];
    const newPage = createActivity("safe_route");
    newPage.title = `${newTask.sceneTitle} — ${newTask.characterName}`;
    newPage.canvas.backgroundColor = "#f0fdf4";
    newPage.rule = { ...newPage.rule, safeRoute: newSafeRoute };
    setActivity((current) => ({ ...current, rule: { ...current.rule, safeRoute: newSafeRoute } }));
    setPages((current) => {
      const synced = current.map((p, i) =>
        i === activePageIndex
          ? { ...cloneActivity(activity), rule: { ...activity.rule, safeRoute: newSafeRoute } }
          : { ...p, rule: { ...p.rule, safeRoute: newSafeRoute } }
      );
      return [...synced, cloneActivity(newPage)];
    });
    setActivePageIndex(newSafeRoute.tasks.length - 1);
  };

  /** 安全路线：删除指定关卡，同时删除对应页面 */
  const removeSafeRouteTaskPage = (taskIndex: number, newSafeRoute: SafeRouteRuleConfig) => {
    const nextPageIndex = Math.max(
      0,
      Math.min(
        activePageIndex - (taskIndex <= activePageIndex ? 1 : 0),
        newSafeRoute.tasks.length - 1
      )
    );
    setActivity((current) => ({
      ...current,
      title: newSafeRoute.tasks[nextPageIndex]
        ? `${newSafeRoute.tasks[nextPageIndex].sceneTitle} — ${newSafeRoute.tasks[nextPageIndex].characterName}`
        : current.title,
      rule: { ...current.rule, safeRoute: newSafeRoute }
    }));
    setPages((current) => {
      const synced = current.map((p) => ({ ...p, rule: { ...p.rule, safeRoute: newSafeRoute } }));
      return synced.filter((_, i) => i !== taskIndex);
    });
    setActivePageIndex(nextPageIndex);
  };

  const updateSelectedLayer = (patch: Partial<DesignerLayer>) => {
    if (!selectedLayerId) {
      return;
    }

    updateActivity((current) => ({
      ...current,
      layers: current.layers.map((layer) => (layer.id === selectedLayerId ? { ...layer, ...patch } : layer))
    }));
  };

  const updateAnimationStep = (stepId: string, patch: Partial<DesignerAnimationStep>) => {
    updateActivity((current) => ({
      ...current,
      animationSteps: (current.animationSteps ?? []).map((step) => (step.id === stepId ? { ...step, ...patch } : step))
    }));
  };

  const addAnimationStep = (phase: AnimationPhase) => {
    if (!selectedLayer) {
      return;
    }

    const nextStep = createAnimationStep(selectedLayer, phase, activity.animationSteps);
    updateActivity((current) => ({
      ...current,
      animationSteps: [...(current.animationSteps ?? []), nextStep]
    }));
    setSelectedAnimationStepId(nextStep.id);
  };

  const deleteAnimationStep = (stepId: string) => {
    updateActivity((current) => ({
      ...current,
      animationSteps: (current.animationSteps ?? []).filter((step) => step.id !== stepId)
    }));
    setSelectedAnimationStepId("");
  };

  const moveAnimationStep = (stepId: string, direction: "up" | "down") => {
    const steps = (activity.animationSteps ?? []).slice().sort(compareAnimationSteps);
    const index = steps.findIndex((step) => step.id === stepId);
    if (index < 0) {
      return;
    }

    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= steps.length) {
      return;
    }

    const currentStep = steps[index];
    const targetStep = steps[targetIndex];
    updateActivity((current) => ({
      ...current,
      animationSteps: (current.animationSteps ?? []).map((step) => {
        if (step.id === currentStep.id) {
          return { ...step, order: targetStep.order };
        }
        if (step.id === targetStep.id) {
          return { ...step, order: currentStep.order };
        }
        return step;
      })
    }));
  };

  const clearAnimationTimers = () => {
    animationTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    animationTimersRef.current = [];
    timelineRunTokenRef.current += 1;
    setTimelineRunning(false);
  };

  const triggerAnimationStep = (step: DesignerAnimationStep, persistResult: boolean) => {
    const token = Date.now() + Math.random();
    setLayerPlayback((current) => ({
      ...current,
      [step.layerId]: {
        hidden: false,
        activeStep: step,
        token
      }
    }));

    const timer = window.setTimeout(() => {
      setLayerPlayback((current) => {
        const runtime = current[step.layerId];
        if (!runtime || runtime.token !== token) {
          return current;
        }

        return {
          ...current,
          [step.layerId]: {
            hidden: persistResult ? step.phase === "exit" : runtime.hidden,
            activeStep: null,
            token
          }
        };
      });
    }, step.delayMs + step.durationMs + 60);

    animationTimersRef.current.push(timer);
  };

  const runAnimationBatches = (batches: AnimationBatch[], persistResult: boolean) => {
    if (!batches.length) {
      return;
    }

    clearAnimationTimers();
    const runToken = timelineRunTokenRef.current;
    let elapsed = 0;
    setTimelineRunning(true);

    batches.forEach((batch) => {
      const startAt = elapsed;
      const timer = window.setTimeout(() => {
        if (timelineRunTokenRef.current !== runToken) {
          return;
        }
        batch.forEach((step) => triggerAnimationStep(step, persistResult));
      }, startAt);
      animationTimersRef.current.push(timer);
      elapsed += Math.max(...batch.map((step) => step.delayMs + step.durationMs), 0) + 80;
    });

    const doneTimer = window.setTimeout(() => {
      if (timelineRunTokenRef.current === runToken) {
        setTimelineRunning(false);
      }
    }, elapsed);
    animationTimersRef.current.push(doneTimer);
  };

  const restartPresentation = () => {
    clearAnimationTimers();
    setAnimationPreview(null);
    const initialPlayback = createInitialPlaybackState(activity);
    setLayerPlayback(initialPlayback);
    const plan = buildAnimationPlan(activity.animationSteps ?? []);
    timelineSegmentsRef.current = plan.interactiveSegments;
    setRemainingTimelineSegments(plan.interactiveSegments.length);
    if (plan.pageBatches.length) {
      runAnimationBatches(plan.pageBatches, true);
    }
  };

  const playNextAnimationSegment = () => {
    if (timelineRunning) {
      return;
    }

    const nextSegment = timelineSegmentsRef.current.shift();
    setRemainingTimelineSegments(timelineSegmentsRef.current.length);
    if (!nextSegment) {
      return;
    }

    runAnimationBatches(nextSegment, true);
  };

  const previewAnimationStep = (step: DesignerAnimationStep) => {
    const token = Date.now();
    setAnimationPreview({ layerId: step.layerId, step, token });
    window.setTimeout(() => {
      setAnimationPreview((current) => (current?.token === token ? null : current));
    }, step.durationMs + step.delayMs + 120);
  };

  const previewFullTimeline = () => {
    const plan = buildAnimationPlan(activity.animationSteps ?? []);
    const combinedBatches = [...plan.pageBatches, ...plan.interactiveSegments.flat()];
    if (!combinedBatches.length) {
      return;
    }
    runAnimationBatches(combinedBatches, false);
  };

  const syncCurrentPage = (nextActivity = activity) => {
    setPages((current) => current.map((page, index) => (index === activePageIndex ? cloneActivity(nextActivity) : page)));
  };

  const selectPage = (index: number) => {
    setPages((current) => {
      const next = current.map((page, pageIndex) => (pageIndex === activePageIndex ? cloneActivity(activity) : page));
      const target = next[index];
      if (target) {
        setActivity(cloneActivity(target));
        setSelectedLayerId(target.layers[0]?.id ?? "");
        setSelectedAnimationStepId("");
        setActivePageIndex(index);
      }
      return next;
    });
  };

  const addPage = () => {
    const newPage = createActivity(activity.rule.logicType);
    newPage.title = `Page ${pages.length + 1}`;
    setPages((current) => {
      const next = current.map((page, index) => (index === activePageIndex ? cloneActivity(activity) : page));
      return [...next, newPage];
    });
    setActivity(newPage);
    setSelectedLayerId(newPage.layers[0]?.id ?? "");
    setSelectedAnimationStepId("");
    setActivePageIndex(pages.length);
  };

  const duplicatePage = () => {
    const copy = cloneActivity(activity);
    copy.id = createId("activity");
    copy.title = `${activity.title} copy`;
    const layerIdMap = new Map<string, string>();
    copy.layers = copy.layers.map((layer) => {
      const nextLayerId = createId("layer");
      layerIdMap.set(layer.id, nextLayerId);
      return { ...layer, id: nextLayerId };
    });
    copy.animationSteps = (copy.animationSteps ?? []).map((step) => ({
      ...step,
      id: createId("animation"),
      layerId: layerIdMap.get(step.layerId) ?? step.layerId
    }));
    setPages((current) => {
      const next = current.map((page, index) => (index === activePageIndex ? cloneActivity(activity) : page));
      return [...next.slice(0, activePageIndex + 1), copy, ...next.slice(activePageIndex + 1)];
    });
    setActivity(copy);
    setSelectedLayerId(copy.layers[0]?.id ?? "");
    setSelectedAnimationStepId("");
    setActivePageIndex(activePageIndex + 1);
  };

  const deletePage = () => {
    if (pages.length <= 1) {
      return;
    }

    const next = pages.filter((_, index) => index !== activePageIndex);
    const nextIndex = Math.max(0, activePageIndex - 1);
    const nextActivity = cloneActivity(next[nextIndex]);
    setPages(next);
    setActivity(nextActivity);
    setSelectedLayerId(nextActivity.layers[0]?.id ?? "");
    setSelectedAnimationStepId("");
    setActivePageIndex(nextIndex);
  };

  const addTextLayer = () => {
    const layer: DesignerLayer = {
      id: createId("layer"),
      kind: "text",
      name: "文字",
      text: "双击右侧编辑文字",
      xRatio: 0.5,
      yRatio: 0.28,
      widthRatio: 0.28,
      heightRatio: 0.12,
      rotation: 0,
      zIndex: getNextZ(activity.layers),
      opacity: 1,
      visible: true,
      fontSize: 32,
      fontWeight: 800,
      color: "#172026",
      backgroundColor: "transparent",
      borderRadius: 0
    };
    updateActivity((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const addShapeLayer = (shapeType: DesignerShapeType) => {
    const layer: DesignerLayer = {
      id: createId("layer"),
      kind: "shape",
      shapeType,
      name: SHAPES.find((shape) => shape.value === shapeType)?.label ?? "形状",
      xRatio: 0.5,
      yRatio: 0.5,
      widthRatio: shapeType === "line" || shapeType === "arrow" ? 0.32 : 0.18,
      heightRatio: shapeType === "line" || shapeType === "arrow" ? 0.04 : 0.18,
      rotation: 0,
      zIndex: getNextZ(activity.layers),
      opacity: 1,
      visible: true,
      color: "#4c6ef5",
      backgroundColor: "#dbeafe",
      borderColor: "#4c6ef5",
      strokeWidth: 3,
      borderRadius: 8,
      entranceAnimation: "none",
      emphasisAnimation: "none",
      exitAnimation: "none",
      animationDurationMs: 600
    };
    updateActivity((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const addTableLayer = () => {
    const layer: DesignerLayer = {
      id: createId("layer"),
      kind: "table",
      name: "表格",
      xRatio: 0.5,
      yRatio: 0.5,
      widthRatio: 0.42,
      heightRatio: 0.28,
      rotation: 0,
      zIndex: getNextZ(activity.layers),
      opacity: 1,
      visible: true,
      rows: 3,
      columns: 3,
      cells: [
        ["名称", "数量", "分类"],
        ["苹果", "3", "水果"],
        ["胡萝卜", "2", "蔬菜"]
      ],
      color: "#172026",
      backgroundColor: "#ffffff",
      borderColor: "#8aa39a",
      strokeWidth: 1,
      entranceAnimation: "none",
      emphasisAnimation: "none",
      exitAnimation: "none",
      animationDurationMs: 600
    };
    updateActivity((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const addMindMapLayer = () => {
    const layer: DesignerLayer = {
      id: createId("layer"),
      kind: "mindmap",
      name: "思维导图",
      text: "水果",
      mindMapNodes: ["苹果", "香蕉", "梨", "西红柿"],
      xRatio: 0.5,
      yRatio: 0.5,
      widthRatio: 0.5,
      heightRatio: 0.34,
      rotation: 0,
      zIndex: getNextZ(activity.layers),
      opacity: 1,
      visible: true,
      color: "#172026",
      backgroundColor: "#e9f8f3",
      borderColor: "#0f766e",
      borderRadius: 8,
      entranceAnimation: "none",
      emphasisAnimation: "none",
      exitAnimation: "none",
      animationDurationMs: 600
    };
    updateActivity((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const addImageLayer = async (file: File, kind: "image" | "background") => {
    const src = await readFileAsDataUrl(file);
    if (kind === "background") {
      updateActivity((current) => ({
        ...current,
        canvas: {
          ...current.canvas,
          backgroundColor: current.canvas.backgroundColor
        },
        layers: [
          ...current.layers.filter((layer) => layer.kind !== "background"),
          {
            id: createId("layer"),
            kind: "background",
            name: file.name || "背景",
            src,
            xRatio: 0.5,
            yRatio: 0.5,
            widthRatio: 1,
            heightRatio: 1,
            rotation: 0,
            zIndex: getMinZ(current.layers) - 1,
            opacity: 1,
            visible: true,
            borderRadius: 0,
            locked: true
          }
        ]
      }));
      setInspectorTab("background");
      return;
    }

    const layer: DesignerLayer = {
      id: createId("layer"),
      kind,
      name: file.name || "图片",
      src,
      xRatio: 0.5,
      yRatio: 0.5,
      widthRatio: 0.22,
      heightRatio: 0.22,
      rotation: 0,
      zIndex: getNextZ(activity.layers),
      opacity: 1,
      visible: true,
      borderRadius: 8,
      entranceAnimation: "none",
      emphasisAnimation: "none",
      exitAnimation: "none",
      animationDurationMs: 600
    };
    updateActivity((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelectedLayerId(layer.id);
  };

  const duplicateSelected = () => {
    if (!selectedLayer) {
      return;
    }

    const copy: DesignerLayer = {
      ...selectedLayer,
      id: createId("layer"),
      name: `${selectedLayer.name} 副本`,
      xRatio: clampRatio(selectedLayer.xRatio + 0.04),
      yRatio: clampRatio(selectedLayer.yRatio + 0.04),
      zIndex: getNextZ(activity.layers)
    };
    const copiedSteps = getLayerAnimationSteps(activity.animationSteps, selectedLayer.id).map((step) => ({
      ...step,
      id: createId("animation"),
      layerId: copy.id
    }));
    updateActivity((current) => ({
      ...current,
      layers: [...current.layers, copy],
      animationSteps: [...(current.animationSteps ?? []), ...copiedSteps]
    }));
    setSelectedLayerId(copy.id);
  };

  const removeSelected = () => {
    if (!selectedLayer) {
      return;
    }

    updateActivity((current) => ({
      ...current,
      layers: current.layers.filter((layer) => layer.id !== selectedLayer.id),
      animationSteps: (current.animationSteps ?? []).filter((step) => step.layerId !== selectedLayer.id)
    }));
    setSelectedLayerId("");
    setSelectedAnimationStepId("");
  };

  const moveLayerZ = (direction: "front" | "back" | "up" | "down") => {
    if (!selectedLayer) {
      return;
    }

    const zValues = activity.layers.map((layer) => layer.zIndex);
    const patch =
      direction === "front"
        ? { zIndex: Math.max(...zValues) + 1 }
        : direction === "back"
          ? { zIndex: Math.min(...zValues) - 1 }
          : direction === "up"
            ? { zIndex: selectedLayer.zIndex + 1 }
            : { zIndex: selectedLayer.zIndex - 1 };
    updateSelectedLayer(patch);
  };

  const startLayerDrag = (event: React.PointerEvent<HTMLDivElement>, layer: DesignerLayer) => {
    if (presenting || layer.locked) {
      return;
    }

    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedLayerId(layer.id);
    dragRef.current = {
      layerId: layer.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startXRatio: layer.xRatio,
      startYRatio: layer.yRatio,
      stageWidth: rect.width,
      stageHeight: rect.height
    };
  };

  const moveLayerDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session) {
      return;
    }

    const dx = (event.clientX - session.startClientX) / session.stageWidth;
    const dy = (event.clientY - session.startClientY) / session.stageHeight;
    updateActivity((current) => ({
      ...current,
      layers: current.layers.map((layer) =>
        layer.id === session.layerId
          ? {
              ...layer,
              xRatio: clampRatio(session.startXRatio + dx),
              yRatio: clampRatio(session.startYRatio + dy)
            }
          : layer
      )
    }));
  };

  const stopLayerDrag = () => {
    dragRef.current = null;
  };

  // 课件库从服务端加载完成后同步进设计器列表
  useEffect(() => {
    if (activities?.length) {
      setSavedActivities(activities);
    }
  }, [activities]);

  const saveActivity = () => {
    const now = Date.now();
    const nextActivity = {
      ...activity,
      updatedAt: now,
      createdAt: activity.createdAt || now
    };
    const nextSaved = [
      nextActivity,
      ...savedActivities.filter((saved) => saved.id !== nextActivity.id)
    ];
    syncCurrentPage(nextActivity);
    setActivity(nextActivity);
    setSavedActivities(nextSaved);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSaved));
    onSaved?.(nextActivity);
    // 已正式保存为课件，清掉临时草稿，避免下次进来又恢复旧草稿
    clearDraft();
  };

  const loadActivity = (saved: DesignedActivity) => {
    clearAnimationTimers();
    setActivity(cloneActivity(saved));
    setSelectedLayerId(saved.layers[0]?.id ?? "");
    setSelectedAnimationStepId("");
    setPages([cloneActivity(saved)]);
    setActivePageIndex(0);
  };

  const createFromLogic = (logicType: ActivityType) => {
    const templatePages = buildTemplatePages(logicType);
    const firstPage = templatePages[0];
    clearAnimationTimers();
    setActivity(cloneActivity(firstPage));
    setSelectedLayerId(firstPage.layers[0]?.id ?? "");
    setSelectedAnimationStepId("");
    setPages(templatePages.map((p) => cloneActivity(p)));
    setActivePageIndex(0);
    setInspectorTab("logic");
  };

  const previewAnimation = (phase: AnimationPhase) => {
    if (!selectedLayer) {
      return;
    }

    const existingStep = selectedLayerAnimationSteps.find((step) => step.phase === phase);
    const previewStep = existingStep ?? createAnimationStep(selectedLayer, phase, activity.animationSteps);
    previewAnimationStep(previewStep);
  };

  useEffect(() => {
    if (!presenting) {
      clearAnimationTimers();
      setLayerPlayback({});
      timelineSegmentsRef.current = [];
      setRemainingTimelineSegments(0);
      return;
    }

    restartPresentation();
  }, [activity, presenting]);

  useEffect(() => () => clearAnimationTimers(), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditingText = Boolean(target?.closest("input, textarea, select"));
      if (isEditingText) {
        return;
      }

      if (presenting) {
        if (event.key === "Escape") {
          event.preventDefault();
          setPresenting(false);
          return;
        }

        if (event.key === " " || event.key === "PageDown" || event.key === "ArrowRight") {
          event.preventDefault();
          playNextAnimationSegment();
          return;
        }

        if (event.key.toLowerCase() === "r") {
          event.preventDefault();
          restartPresentation();
          return;
        }
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedLayerId) {
        event.preventDefault();
        removeSelected();
        return;
      }

      if (event.key === "Enter" && selectedLayerId) {
        event.preventDefault();
        previewAnimation("entrance");
        return;
      }

      if (event.ctrlKey && event.key.toLowerCase() === "d" && selectedLayerId) {
        event.preventDefault();
        duplicateSelected();
        return;
      }

      if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveActivity();
        return;
      }

      const step = event.shiftKey ? 0.02 : 0.005;
      if (selectedLayerId && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        const patch: Partial<DesignerLayer> = {};
        if (event.key === "ArrowLeft") {
          patch.xRatio = clampRatio((selectedLayer?.xRatio ?? 0) - step);
        }
        if (event.key === "ArrowRight") {
          patch.xRatio = clampRatio((selectedLayer?.xRatio ?? 0) + step);
        }
        if (event.key === "ArrowUp") {
          patch.yRatio = clampRatio((selectedLayer?.yRatio ?? 0) - step);
        }
        if (event.key === "ArrowDown") {
          patch.yRatio = clampRatio((selectedLayer?.yRatio ?? 0) + step);
        }
        updateSelectedLayer(patch);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playNextAnimationSegment, presenting, restartPresentation, selectedLayer, selectedLayerAnimationSteps, selectedLayerId]);

  return (
    <section className={presenting ? "designer-page whiteboard-mode whiteboard-mode--presenting" : "designer-page whiteboard-mode"}>
      <header className="whiteboard-titlebar">
        <button className="whiteboard-back" type="button" onClick={onBack}>返回</button>
        <strong>教学助手</strong>
        <span />
        <div className="designer-header__actions">
          <button type="button" onClick={saveActivity}>课件保存</button>
          <button type="button" onClick={() => setPresenting((current) => !current)}>
            {presenting ? "退出预览" : "开始授课"}
          </button>
        </div>
      </header>

      {!presenting ? (
        <nav className="whiteboard-toolbar">
          <button type="button" onClick={addTextLayer}><span>T</span><strong>文本</strong></button>
          <div className="whiteboard-tool-menu">
            <button type="button"><span>◆</span><strong>形状</strong></button>
            <div>
              {SHAPES.map((shape) => (
                <button type="button" key={shape.value} onClick={() => addShapeLayer(shape.value)}>{shape.label}</button>
              ))}
            </div>
          </div>
          <label>
            <span>▧</span><strong>多媒体</strong>
            <input
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void addImageLayer(file, "image");
                }
                event.currentTarget.value = "";
              }}
            />
          </label>
          <button type="button" onClick={addTableLayer}><span>▦</span><strong>表格</strong></button>
          <button type="button" onClick={addMindMapLayer}><span>●</span><strong>思维导图</strong></button>
          <button type="button" onClick={() => setInspectorTab("logic")}><span>★</span><strong>活动</strong></button>
          <button type="button" onClick={() => setInspectorTab("background")}><span>▣</span><strong>背景</strong></button>
          <button type="button" onClick={() => setInspectorTab("animation")}><span>✦</span><strong>动画</strong></button>
        </nav>
      ) : null}

      <header className="designer-header designer-header--compact">
        <div>
          <p className="eyebrow">教师备课</p>
          <h1>活动设计器</h1>
        </div>
        <div className="designer-header__actions">
          <button type="button" onClick={saveActivity}>保存游戏</button>
          <button type="button" onClick={onBack}>返回课堂</button>
        </div>
      </header>

      <div className={`designer-layout${leftCollapsed ? " designer-layout--left-collapsed" : ""}${rightCollapsed ? " designer-layout--right-collapsed" : ""}`}>
        <aside className={leftCollapsed ? "designer-sidebar designer-sidebar--collapsed" : "designer-sidebar"}>
          <button
            type="button"
            className="sidebar-collapse-btn sidebar-collapse-btn--left"
            title={leftCollapsed ? "展开左栏" : "折叠左栏"}
            onClick={() => setLeftCollapsed((v) => !v)}
          >
            {leftCollapsed ? "›" : "‹"}
          </button>
          <CollapsibleSection
            title="页面"
            className="whiteboard-pages"
            headerExtra={
              <button className="whiteboard-new-page" type="button" onClick={addPage}>＋</button>
            }
            defaultOpen={true}
          >
            <div className="whiteboard-page-list">
              {pages.map((page, index) => (
                <button
                  className={index === activePageIndex ? "whiteboard-page-thumb whiteboard-page-thumb--active" : "whiteboard-page-thumb"}
                  type="button"
                  key={`${page.id}-${index}`}
                  onClick={() => selectPage(index)}
                >
                  <span>{index + 1}</span>
                  <MiniPage activity={index === activePageIndex ? activity : page} />
                </button>
              ))}
            </div>
            <div className="whiteboard-page-actions">
              <button type="button" onClick={duplicatePage}>复制页</button>
              <button type="button" onClick={deletePage} disabled={pages.length <= 1}>删除页</button>
            </div>
          </CollapsibleSection>

          <CollapsibleSection title="内置逻辑" defaultOpen={false}>
            <div className="logic-list">
              {BUILTIN_ACTIVITY_LOGICS.map((logic) => (
                <button
                  className={activity.rule.logicType === logic.type ? "logic-card logic-card--active" : "logic-card"}
                  type="button"
                  key={logic.type}
                  onClick={() => createFromLogic(logic.type)}
                >
                  <strong>{logic.name}</strong>
                  <span>{logic.description}</span>
                </button>
              ))}
            </div>
          </CollapsibleSection>

          <CollapsibleSection title="内置模板" defaultOpen={false}>
            <div className="saved-list">
              <button
                type="button"
                onClick={() => createFromLogic("safe_route")}
                className="builtin-template-card"
              >
                <strong>🗺️ {DEFAULT_SAFE_ROUTE_ACTIVITY.title}</strong>
                <span>{DEFAULT_SAFE_ROUTE_ACTIVITY.description}</span>
              </button>
              <button
                type="button"
                onClick={() => createFromLogic("classify")}
                className="builtin-template-card"
              >
                <strong>🍎 水果蔬菜分类</strong>
                <span>把图片或文字拖到一级分类或二级分类目标框。</span>
              </button>
            </div>
          </CollapsibleSection>

          <CollapsibleSection title="已保存" defaultOpen={false}>
            <div className="saved-list">
              {savedActivities.length === 0 ? <p>还没有保存的游戏。</p> : null}
              {savedActivities.map((saved) => (
                <button type="button" key={saved.id} onClick={() => loadActivity(saved)}>
                  <strong>{saved.title}</strong>
                  <span>{new Date(saved.updatedAt).toLocaleString()}</span>
                </button>
              ))}
            </div>
          </CollapsibleSection>
        </aside>

        <div className="designer-main">
          <div className="designer-toolbar">
            <label className="designer-tool-button">
              上传背景
              <input
                type="file"
                accept="image/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    void addImageLayer(file, "background");
                  }
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <label className="designer-tool-button">
              上传图片
              <input
                type="file"
                accept="image/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    void addImageLayer(file, "image");
                  }
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <button type="button" onClick={addTextLayer}>添加文字</button>
            <button type="button" onClick={duplicateSelected} disabled={!selectedLayer}>复制</button>
            <button type="button" onClick={() => moveLayerZ("front")} disabled={!selectedLayer}>置顶</button>
            <button type="button" onClick={() => moveLayerZ("back")} disabled={!selectedLayer}>置底</button>
            <button type="button" onClick={() => moveLayerZ("up")} disabled={!selectedLayer}>上移</button>
            <button type="button" onClick={() => moveLayerZ("down")} disabled={!selectedLayer}>下移</button>
            <button type="button" onClick={removeSelected} disabled={!selectedLayer}>删除</button>
          </div>

          <div className="designer-stage-wrap">
            {/* 当选择了游戏逻辑类型时，中间画布直接显示真实游戏预览 */}
            {/* 安全路线游戏：中间画布只显示当前页对应的关卡 */}
            {activity.rule.logicType === "safe_route" && activity.rule.safeRoute ? (() => {
              const task = activity.rule.safeRoute.tasks[activePageIndex];
              if (!task) return null;
              return (
                <div className="designer-stage designer-stage--game-preview">
                  <div className="game-canvas-label">
                    🎮 关卡 {activePageIndex + 1} / {activity.rule.safeRoute.tasks.length}：{task.sceneTitle} — {task.characterName}
                  </div>
                  <div className="game-canvas-body">
                    <SafeRouteGameRenderer
                      config={{
                        activityId: "preview",
                        type: "safe_route",
                        title: task.sceneTitle,
                        tasks: [task]
                      }}
                      variant="teacher"
                      interactive={false}
                    />
                  </div>
                </div>
              );
            })() : activity.rule.logicType === "classify" && activity.rule.classify ? (() => {
              const classify = activity.rule.classify;
              const items = classify.items ?? [];
              const previewConfig = {
                activityId: "preview",
                type: "classify" as const,
                title: activity.title || "分类游戏",
                targets: classify.level1Targets.map((name, i) => ({
                  id: `target_${i}`,
                  name,
                  color: ["#4caf50", "#2196f3", "#ff9800", "#e91e63"][i % 4]
                })),
                items: items.length > 0
                  ? items.map((it, i) => {
                      const targetIdx = classify.level1Targets.indexOf(it.targetName);
                      return {
                        id: it.id,
                        name: it.name,
                        image: it.imageSrc,
                        visual: "generic" as const,
                        correctTargetId: `target_${targetIdx >= 0 ? targetIdx : 0}`,
                        initialXRatio: 0.1 + (i % 4) * 0.22,
                        initialYRatio: 0.08 + Math.floor(i / 4) * 0.12
                      };
                    })
                  : classify.level1Targets.flatMap((name, ti) =>
                      [name + "示例1", name + "示例2"].map((label, li) => ({
                        id: `auto_${ti}_${li}`,
                        name: label,
                        visual: "generic" as const,
                        correctTargetId: `target_${ti}`,
                        initialXRatio: 0.1 + ((ti * 2 + li) % 4) * 0.22,
                        initialYRatio: 0.08
                      }))
                    ),
                backgroundImageSrc: classify.backgroundImageSrc
              };
              return (
                <div className="designer-stage designer-stage--game-preview">
                  <div className="game-canvas-label">🎮 分类游戏 · 游戏预览（实时）</div>
                  <div className="game-canvas-classify">
                    <ClassifyGameRenderer
                      config={previewConfig as any}
                      variant="teacher"
                      interactive={false}
                    />
                  </div>
                </div>
              );
            })() : (
            <div
              ref={stageRef}
              className="designer-stage"
              style={{ backgroundColor: activity.canvas.backgroundColor }}
              onClick={() => {
                if (presenting) {
                  playNextAnimationSegment();
                }
              }}
            >
              {sortedLayers.map((layer) => (
                <div
                  className={layer.id === selectedLayerId && !presenting ? "designer-layer designer-layer--selected" : "designer-layer"}
                  key={layer.id}
                  style={layerRenderStyle(layer, presenting, layerPlayback)}
                  onPointerDown={(event) => startLayerDrag(event, layer)}
                  onPointerMove={moveLayerDrag}
                  onPointerUp={stopLayerDrag}
                  onPointerCancel={stopLayerDrag}
                >
                  <div
                    className={getAnimationPreviewClass(layer, animationPreview, layerPlayback)}
                    style={animationStyle(layer, animationPreview, layerPlayback)}
                  >
                    {renderLayer(layer)}
                  </div>
                </div>
              ))}
            </div>
            )}
            {presenting ? (
              <div className="presentation-controls">
                <button type="button" onClick={restartPresentation} disabled={timelineRunning}>重播本页</button>
                <button type="button" onClick={playNextAnimationSegment} disabled={timelineRunning || remainingTimelineSegments === 0}>
                  下一动画
                </button>
                <span>剩余 {remainingTimelineSegments} 组</span>
              </div>
            ) : null}
          </div>
        </div>

        <aside className={rightCollapsed ? "designer-inspector designer-inspector--collapsed" : "designer-inspector"}>
          <button
            type="button"
            className="sidebar-collapse-btn sidebar-collapse-btn--right"
            title={rightCollapsed ? "展开右栏" : "折叠右栏"}
            onClick={() => setRightCollapsed((v) => !v)}
          >
            {rightCollapsed ? "‹" : "›"}
          </button>
          <div className="inspector-content-area">
          <div className="whiteboard-inspector-tabs">
            <button className={inspectorTab === "properties" ? "active" : ""} type="button" onClick={() => setInspectorTab("properties")}>属性</button>
            <button className={inspectorTab === "animation" ? "active" : ""} type="button" onClick={() => setInspectorTab("animation")}>动画</button>
            <button className={inspectorTab === "background" ? "active" : ""} type="button" onClick={() => setInspectorTab("background")}>背景</button>
            <button className={inspectorTab === "order" ? "active" : ""} type="button" onClick={() => setInspectorTab("order")}>顺序</button>
            <button className={inspectorTab === "logic" ? "active" : ""} type="button" onClick={() => setInspectorTab("logic")}>活动</button>
          </div>

          {inspectorTab === "properties" ? (
          <CollapsibleSection title="游戏信息" defaultOpen={true}>
            <label>
              名称
              <input
                value={activity.title}
                onChange={(event) => updateActivity((current) => ({ ...current, title: event.target.value }))}
              />
            </label>
            <label>
              说明
              <textarea
                value={activity.description}
                onChange={(event) => updateActivity((current) => ({ ...current, description: event.target.value }))}
              />
            </label>
            <label>
              画布底色
              <input
                type="color"
                value={activity.canvas.backgroundColor}
                onChange={(event) =>
                  updateActivity((current) => ({
                    ...current,
                    canvas: { ...current.canvas, backgroundColor: event.target.value }
                  }))
                }
              />
            </label>
          </CollapsibleSection>
          ) : null}

          {inspectorTab === "properties" ? <LayerInspector layer={selectedLayer} onChange={updateSelectedLayer} onDelete={removeSelected} /> : null}
          {inspectorTab === "animation" ? (
            <AnimationInspector
              layer={selectedLayer}
              steps={selectedLayerAnimationSteps}
              selectedStep={selectedAnimationStep}
              presenting={presenting}
              timelineRunning={timelineRunning}
              remainingTimelineSegments={remainingTimelineSegments}
              onAddStep={addAnimationStep}
              onDeleteStep={deleteAnimationStep}
              onMoveStep={moveAnimationStep}
              onPreview={previewAnimation}
              onPreviewStep={previewAnimationStep}
              onPreviewTimeline={previewFullTimeline}
              onRestartTimeline={restartPresentation}
              onSelectStep={setSelectedAnimationStepId}
              onStepChange={updateAnimationStep}
              onTriggerNext={playNextAnimationSegment}
            />
          ) : null}
          {inspectorTab === "background" ? (
            <BackgroundInspector
              activity={activity}
              onChange={setActivity}
              onUpload={(file) => addImageLayer(file, "background")}
            />
          ) : null}
          {inspectorTab === "order" ? (
            <OrderInspector
              layers={activity.layers}
              selectedLayerId={selectedLayerId}
              onSelect={setSelectedLayerId}
              onMove={moveLayerZ}
              onChange={updateSelectedLayer}
              onDelete={removeSelected}
            />
          ) : null}
          {inspectorTab === "logic" ? <LogicInspector
            activity={activity}
            onChange={setActivity}
            activePageIndex={activePageIndex}
            onSafeRouteChange={syncSafeRouteToAllPages}
            onAddSafeRoutePage={addSafeRouteTaskPage}
            onRemoveSafeRoutePage={removeSafeRouteTaskPage}
          /> : null}
          {inspectorTab === "logic" ? <FeedbackInspector
            title="成功反馈"
            feedback={activity.successFeedback}
            onChange={(feedback) => updateActivity((current) => ({ ...current, successFeedback: feedback }))}
          /> : null}
          {inspectorTab === "logic" ? <FeedbackInspector
            title="错误反馈"
            feedback={activity.failureFeedback}
            onChange={(feedback) => updateActivity((current) => ({ ...current, failureFeedback: feedback }))}
          /> : null}
          </div>{/* inspector-content-area */}
        </aside>
      </div>
    </section>
  );
}

/** 通用手风琴折叠区块 */
function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
  headerExtra,
  className
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  headerExtra?: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={className}>
      <div
        className={open ? "collapsible-header collapsible-header--open" : "collapsible-header"}
        onClick={() => setOpen((v) => !v)}
      >
        <h2>{title}</h2>
        {headerExtra ? (
          <div className="collapsible-header-extra" onClick={(e) => e.stopPropagation()}>
            {headerExtra}
          </div>
        ) : null}
        <span className="collapsible-arrow">{open ? "▾" : "▸"}</span>
      </div>
      {open ? <div className="collapsible-body">{children}</div> : null}
    </section>
  );
}

function MiniPage({ activity }: { activity: DesignedActivity }) {
  const logicType = activity.rule.logicType;

  // 安全路线：用关卡标题 + 小游戏徽章表示
  if (logicType === "safe_route") {
    return (
      <div className="mini-page mini-page--game" style={{ backgroundColor: activity.canvas.backgroundColor || "#fdf6ec" }}>
        <span className="mini-page-game-icon">🎮</span>
        <span className="mini-page-game-title">{activity.title || "安全路线"}</span>
      </div>
    );
  }

  // 分类游戏
  if (logicType === "classify") {
    return (
      <div className="mini-page mini-page--game" style={{ backgroundColor: activity.canvas.backgroundColor || "#f0fdf4" }}>
        <span className="mini-page-game-icon">🃏</span>
        <span className="mini-page-game-title">{activity.title || "分类游戏"}</span>
      </div>
    );
  }

  // 普通幻灯片：显示图层色块
  const previewLayers = activity.layers.filter((layer) => layer.visible).slice(0, 5);
  return (
    <div className="mini-page" style={{ backgroundColor: activity.canvas.backgroundColor }}>
      {previewLayers.map((layer) => (
        <i
          key={layer.id}
          style={{
            left: `${layer.xRatio * 100}%`,
            top: `${layer.yRatio * 100}%`,
            width: `${Math.max(4, layer.widthRatio * 100)}%`,
            height: `${Math.max(4, layer.heightRatio * 100)}%`,
            background: layer.kind === "text" ? "#172026" : layer.backgroundColor ?? "#8aa39a"
          }}
        />
      ))}
    </div>
  );
}

function AnimationInspector({
  layer,
  steps,
  selectedStep,
  presenting,
  timelineRunning,
  remainingTimelineSegments,
  onAddStep,
  onDeleteStep,
  onMoveStep,
  onPreview,
  onPreviewStep,
  onPreviewTimeline,
  onRestartTimeline,
  onSelectStep,
  onStepChange,
  onTriggerNext
}: {
  layer: DesignerLayer | null;
  steps: DesignerAnimationStep[];
  selectedStep: DesignerAnimationStep | null;
  presenting: boolean;
  timelineRunning: boolean;
  remainingTimelineSegments: number;
  onAddStep: (phase: AnimationPhase) => void;
  onDeleteStep: (stepId: string) => void;
  onMoveStep: (stepId: string, direction: "up" | "down") => void;
  onPreview: (phase: AnimationPhase) => void;
  onPreviewStep: (step: DesignerAnimationStep) => void;
  onPreviewTimeline: () => void;
  onRestartTimeline: () => void;
  onSelectStep: (stepId: string) => void;
  onStepChange: (stepId: string, patch: Partial<DesignerAnimationStep>) => void;
  onTriggerNext: () => void;
}) {
  if (!layer) {
    return (
      <CollapsibleSection title="动画" defaultOpen={true}>
        <p>选择一个元素后设置出现、动作和消失动画。</p>
      </CollapsibleSection>
    );
  }

  return (
    <CollapsibleSection title="动画" defaultOpen={true}>
      <div className="animation-toolbar">
        {(["entrance", "emphasis", "exit"] as AnimationPhase[]).map((phase) => (
          <button
            type="button"
            key={phase}
            disabled={steps.some((step) => step.phase === phase)}
            onClick={() => onAddStep(phase)}
          >
            添加 {animationPhaseLabel(phase)}
          </button>
        ))}
      </div>
      <div className="animation-step-list">
        {steps.length === 0 ? <p>当前元素还没有动画步骤。</p> : null}
        {steps.map((step) => (
          <div
            className={selectedStep?.id === step.id ? "animation-step-card animation-step-card--active" : "animation-step-card"}
            key={step.id}
          >
            <button type="button" className="animation-step-main" onClick={() => onSelectStep(step.id)}>
              <strong>{layer.name} {animationPhaseLabel(step.phase)}</strong>
              <span>{animationTypeLabel(step.type)} · {triggerLabel(step.trigger)}</span>
            </button>
            <div className="animation-step-actions">
              <button type="button" onClick={() => onMoveStep(step.id, "up")}>上移</button>
              <button type="button" onClick={() => onMoveStep(step.id, "down")}>下移</button>
              <button type="button" onClick={() => onPreviewStep(step)}>预览</button>
              <button type="button" className="danger-button" onClick={() => onDeleteStep(step.id)}>删除</button>
            </div>
          </div>
        ))}
      </div>
      {selectedStep ? (
        <div className="animation-step-editor">
          <AnimationSelect label="动画" value={selectedStep.type} onChange={(value) => onStepChange(selectedStep.id, { type: value })} />
          <DirectionSelect value={selectedStep.direction} onChange={(value) => onStepChange(selectedStep.id, { direction: value })} />
          <TriggerSelect value={selectedStep.trigger} onChange={(value) => onStepChange(selectedStep.id, { trigger: value })} />
          <NumberField label="时长 ms" value={selectedStep.durationMs} onChange={(value) => onStepChange(selectedStep.id, { durationMs: Math.max(100, value) })} />
          <NumberField label="延迟 ms" value={selectedStep.delayMs} onChange={(value) => onStepChange(selectedStep.id, { delayMs: Math.max(0, value) })} />
          <NumberField label="顺序" value={selectedStep.order} onChange={(value) => onStepChange(selectedStep.id, { order: Math.max(1, value) })} />
        </div>
      ) : (
        <p>先给当前元素添加一个出现、动作或消失步骤。</p>
      )}
      <div className="animation-preview-actions">
        <button type="button" onClick={() => onPreview("entrance")}>预览出现</button>
        <button type="button" onClick={() => onPreview("emphasis")}>预览动作</button>
        <button type="button" onClick={() => onPreview("exit")}>预览消失</button>
        <button type="button" onClick={onPreviewTimeline}>预览整页动画</button>
        {presenting ? (
          <>
            <button type="button" onClick={onRestartTimeline} disabled={timelineRunning}>重播本页</button>
            <button type="button" onClick={onTriggerNext} disabled={timelineRunning || remainingTimelineSegments === 0}>
              下一动画
            </button>
          </>
        ) : null}
      </div>
      {presenting ? <p className="logic-note">空格、PageDown 和右方向键都可以触发下一组动画，Esc 退出授课。</p> : null}
    </CollapsibleSection>
  );
}
function AnimationSelect({
  label,
  value,
  onChange
}: {
  label: string;
  value: DesignerAnimationType;
  onChange: (value: DesignerAnimationType) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as DesignerAnimationType)}>
        {ANIMATIONS.map((animation) => (
          <option value={animation.value} key={animation.value}>{animation.label}</option>
        ))}
      </select>
    </label>
  );
}

function DirectionSelect({
  value,
  onChange
}: {
  value: DesignerAnimationDirection;
  onChange: (value: DesignerAnimationDirection) => void;
}) {
  return (
    <label>
      方向
      <select value={value} onChange={(event) => onChange(event.target.value as DesignerAnimationDirection)}>
        {ANIMATION_DIRECTIONS.map((direction) => (
          <option value={direction.value} key={direction.value}>{direction.label}</option>
        ))}
      </select>
    </label>
  );
}

function TriggerSelect({
  value,
  onChange
}: {
  value: DesignerAnimationTrigger;
  onChange: (value: DesignerAnimationTrigger) => void;
}) {
  return (
    <label>
      触发
      <select value={value} onChange={(event) => onChange(event.target.value as DesignerAnimationTrigger)}>
        {ANIMATION_TRIGGERS.map((trigger) => (
          <option value={trigger.value} key={trigger.value}>{trigger.label}</option>
        ))}
      </select>
    </label>
  );
}

function BackgroundInspector({
  activity,
  onChange,
  onUpload
}: {
  activity: DesignedActivity;
  onChange: (activity: DesignedActivity) => void;
  onUpload: (file: File) => void;
}) {
  return (
    <CollapsibleSection title="背景" defaultOpen={true}>
      <label>
        背景色
        <input
          type="color"
          value={activity.canvas.backgroundColor}
          onChange={(event) => onChange({ ...activity, canvas: { ...activity.canvas, backgroundColor: event.target.value } })}
        />
      </label>
      <label className="designer-tool-button designer-tool-button--wide">
        本地图片
        <input
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void onUpload(file);
            }
            event.currentTarget.value = "";
          }}
        />
      </label>
      <div className="background-theme-grid">
        {BACKGROUND_THEMES.map((theme) => (
          <button
            type="button"
            key={theme.name}
            onClick={() => onChange({ ...activity, canvas: { ...activity.canvas, backgroundColor: theme.color } })}
          >
            <i style={{ backgroundColor: theme.color }} />
            {theme.name}
          </button>
        ))}
      </div>
    </CollapsibleSection>
  );
}

function OrderInspector({
  layers,
  selectedLayerId,
  onSelect,
  onMove,
  onChange,
  onDelete
}: {
  layers: DesignerLayer[];
  selectedLayerId: string;
  onSelect: (id: string) => void;
  onMove: (direction: "front" | "back" | "up" | "down") => void;
  onChange: (patch: Partial<DesignerLayer>) => void;
  onDelete: () => void;
}) {
  return (
    <CollapsibleSection title="顺序" defaultOpen={true}>
      <div className="layer-order-buttons">
        <button type="button" onClick={() => onMove("front")}>置顶</button>
        <button type="button" onClick={() => onMove("back")}>置底</button>
        <button type="button" onClick={() => onMove("up")}>上移</button>
        <button type="button" onClick={() => onMove("down")}>下移</button>
        <button type="button" className="danger-button" disabled={!selectedLayerId} onClick={onDelete}>删除元素</button>
      </div>
      <div className="layer-list">
        {layers.slice().sort((a, b) => b.zIndex - a.zIndex).map((layer) => (
          <button
            className={layer.id === selectedLayerId ? "layer-list-item layer-list-item--active" : "layer-list-item"}
            type="button"
            key={layer.id}
            onClick={() => onSelect(layer.id)}
          >
            <strong>{layer.name}</strong>
            <span>{layer.kind} · z {layer.zIndex}</span>
          </button>
        ))}
      </div>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={Boolean(layers.find((layer) => layer.id === selectedLayerId)?.visible ?? true)}
          onChange={(event) => onChange({ visible: event.target.checked })}
        />
        显示当前元素
      </label>
    </CollapsibleSection>
  );
}

function LayerInspector({
  layer,
  onChange,
  onDelete
}: {
  layer: DesignerLayer | null;
  onChange: (patch: Partial<DesignerLayer>) => void;
  onDelete: () => void;
}) {
  if (!layer) {
    return (
      <CollapsibleSection title="图层" defaultOpen={true}>
        <p>选择画布中的图片、背景或文字后编辑。</p>
      </CollapsibleSection>
    );
  }

  return (
    <CollapsibleSection title="图层" defaultOpen={true}>
      <label>
        名称
        <input value={layer.name} onChange={(event) => onChange({ name: event.target.value })} />
      </label>
      {layer.kind === "text" || layer.kind === "mindmap" ? (
        <label>
          文字
          <textarea value={layer.text ?? ""} onChange={(event) => onChange({ text: event.target.value })} />
        </label>
      ) : null}
      {layer.kind === "shape" ? (
        <label>
          形状
          <select value={layer.shapeType ?? "rectangle"} onChange={(event) => onChange({ shapeType: event.target.value as DesignerShapeType })}>
            {SHAPES.map((shape) => (
              <option value={shape.value} key={shape.value}>{shape.label}</option>
            ))}
          </select>
        </label>
      ) : null}
      {layer.kind === "table" ? (
        <label>
          单元格
          <textarea
            value={(layer.cells ?? []).map((row) => row.join(",")).join("\n")}
            onChange={(event) => onChange({ cells: textToTable(event.target.value) })}
          />
        </label>
      ) : null}
      {layer.kind === "mindmap" ? (
        <label>
          分支
          <textarea
            value={(layer.mindMapNodes ?? []).join("\n")}
            onChange={(event) => onChange({ mindMapNodes: linesToList(event.target.value) })}
          />
        </label>
      ) : null}
      <div className="field-grid">
        <NumberField label="横向" value={layer.xRatio * 100} onChange={(value) => onChange({ xRatio: clampRatio(value / 100) })} />
        <NumberField label="纵向" value={layer.yRatio * 100} onChange={(value) => onChange({ yRatio: clampRatio(value / 100) })} />
        <NumberField label="宽度" value={layer.widthRatio * 100} onChange={(value) => onChange({ widthRatio: clampRatio(value / 100) })} />
        <NumberField label="高度" value={layer.heightRatio * 100} onChange={(value) => onChange({ heightRatio: clampRatio(value / 100) })} />
        <NumberField label="旋转" value={layer.rotation} onChange={(value) => onChange({ rotation: value })} />
        <NumberField label="透明" value={Math.round(layer.opacity * 100)} onChange={(value) => onChange({ opacity: clampRatio(value / 100) })} />
      </div>
      {layer.kind === "text" || layer.kind === "shape" || layer.kind === "table" || layer.kind === "mindmap" ? (
        <div className="field-grid">
          <NumberField label="字号" value={layer.fontSize ?? 32} onChange={(value) => onChange({ fontSize: value })} />
          <NumberField label="线宽" value={layer.strokeWidth ?? 2} onChange={(value) => onChange({ strokeWidth: value })} />
          <label>
            字色
            <input type="color" value={layer.color ?? "#172026"} onChange={(event) => onChange({ color: event.target.value })} />
          </label>
          <label>
            背景
            <input
              type="color"
              value={normalizeColor(layer.backgroundColor)}
              onChange={(event) => onChange({ backgroundColor: event.target.value })}
            />
          </label>
          <label>
            边框
            <input type="color" value={normalizeColor(layer.borderColor)} onChange={(event) => onChange({ borderColor: event.target.value })} />
          </label>
        </div>
      ) : null}
      <label className="checkbox-field">
        <input type="checkbox" checked={layer.locked ?? false} onChange={(event) => onChange({ locked: event.target.checked })} />
        锁定图层
      </label>
      <button className="danger-button" type="button" onClick={onDelete}>删除当前元素</button>
    </CollapsibleSection>
  );
}

function LogicInspector({
  activity,
  onChange,
  activePageIndex,
  onSafeRouteChange,
  onAddSafeRoutePage,
  onRemoveSafeRoutePage
}: {
  activity: DesignedActivity;
  onChange: (activity: DesignedActivity) => void;
  activePageIndex: number;
  onSafeRouteChange: (safeRoute: SafeRouteRuleConfig) => void;
  onAddSafeRoutePage: (newSafeRoute: SafeRouteRuleConfig) => void;
  onRemoveSafeRoutePage: (taskIndex: number, newSafeRoute: SafeRouteRuleConfig) => void;
}) {
  const rule = activity.rule;
  const classify = rule.classify ?? defaultClassifyRule();
  const arithmetic10 = rule.arithmetic10 ?? defaultArithmeticRule();
  const safeRoute = rule.safeRoute ?? defaultSafeRouteRule();

  const updateRule = (patch: Partial<DesignedActivity["rule"]>) => {
    onChange({
      ...activity,
      rule: {
        ...activity.rule,
        ...patch
      }
    });
  };

  return (
    <CollapsibleSection title="游戏逻辑" defaultOpen={true}>
      <label>
        逻辑类型
        <select
          value={rule.logicType}
          onChange={(event) => updateRule({ logicType: event.target.value as ActivityType })}
        >
          {BUILTIN_ACTIVITY_LOGICS.map((logic) => (
            <option key={logic.type} value={logic.type}>
              {logic.name}
            </option>
          ))}
        </select>
      </label>

      {rule.logicType === "classify" ? (
        <ClassifyRuleEditor classify={classify} onChange={(next) => updateRule({ classify: next })} />
      ) : null}

      {rule.logicType === "arithmetic_10" ? (
        <ArithmeticRuleEditor arithmetic10={arithmetic10} onChange={(next) => updateRule({ arithmetic10: next })} />
      ) : null}

      {rule.logicType === "safe_route" ? (
        <SafeRouteRuleEditor
          safeRoute={safeRoute}
          activeTaskIndex={activePageIndex}
          onChange={(next) => onSafeRouteChange(next)}
          onAddPage={(next) => onAddSafeRoutePage(next)}
          onRemovePage={(taskIndex, next) => onRemoveSafeRoutePage(taskIndex, next)}
        />
      ) : null}

      {rule.logicType === "sort" ? (
        <SortRuleEditor sortRule={rule.sort ?? defaultSortRule()} onChange={(next) => updateRule({ sort: next })} />
      ) : null}

      {!["classify", "arithmetic_10", "safe_route", "sort"].includes(rule.logicType) ? (
        <p className="logic-note">该逻辑已作为模板类型内置，下一步会接入具体评分器和学生端操作。</p>
      ) : null}
    </CollapsibleSection>
  );
}

function ClassifyRuleEditor({
  classify,
  onChange
}: {
  classify: ClassifyRuleConfig;
  onChange: (classify: ClassifyRuleConfig) => void;
}) {
  const items = classify.items ?? [];

  const addItem = () => {
    const newItem: ClassifyGameItemDef = {
      id: `item_${Date.now()}`,
      name: "新道具",
      targetName: classify.level1Targets[0] ?? "",
      imageSrc: undefined
    };
    onChange({ ...classify, items: [...items, newItem] });
  };

  const updateItem = (index: number, patch: Partial<ClassifyGameItemDef>) => {
    const next = items.map((it, i) => i === index ? { ...it, ...patch } : it);
    onChange({ ...classify, items: next });
  };

  const removeItem = (index: number) => {
    onChange({ ...classify, items: items.filter((_, i) => i !== index) });
  };

  // 构建 ClassifyActivityConfig 用于预览
  const previewConfig = {
    activityId: "preview",
    type: "classify" as const,
    title: "分类游戏预览",
    targets: classify.level1Targets.map((name, i) => ({
      id: `target_${i}`,
      name,
      color: ["#4caf50", "#2196f3", "#ff9800", "#e91e63"][i % 4]
    })),
    items: items.length > 0
      ? items.map((it, i) => {
          const targetIdx = classify.level1Targets.indexOf(it.targetName);
          return {
            id: it.id,
            name: it.name,
            image: it.imageSrc,
            visual: "generic" as const,
            correctTargetId: `target_${targetIdx >= 0 ? targetIdx : 0}`,
            initialXRatio: 0.1 + (i % 4) * 0.22,
            initialYRatio: 0.08 + Math.floor(i / 4) * 0.12
          };
        })
      : classify.level1Targets.flatMap((name, ti) =>
          [name + "示例1", name + "示例2"].map((label, li) => ({
            id: `auto_${ti}_${li}`,
            name: label,
            visual: "generic" as const,
            correctTargetId: `target_${ti}`,
            initialXRatio: 0.1 + ((ti * 2 + li) % 4) * 0.22,
            initialYRatio: 0.08
          }))
        ),
    backgroundImageSrc: classify.backgroundImageSrc
  };

  return (
    <div className="logic-editor">
      <label>
        一级分类
        <textarea
          value={classify.level1Targets.join("\n")}
          onChange={(event) => onChange({ ...classify, level1Targets: linesToList(event.target.value) })}
        />
      </label>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={classify.allowSecondLevel}
          onChange={(event) => onChange({ ...classify, allowSecondLevel: event.target.checked })}
        />
        启用二级分类
      </label>
      {classify.allowSecondLevel ? (
        <label>
          二级分类
          <textarea
            value={level2ToText(classify.level2Targets)}
            onChange={(event) => onChange({ ...classify, level2Targets: textToLevel2(event.target.value) })}
            placeholder="水果: 红色水果, 黄色水果"
          />
        </label>
      ) : null}

      {/* ===== 游戏背景图 ===== */}
      <div className="asset-upload-item" style={{ marginTop: 12 }}>
        <span className="asset-label">游戏背景图</span>
        {classify.backgroundImageSrc ? (
          <img src={classify.backgroundImageSrc} alt="背景" className="asset-thumb" />
        ) : (
          <span className="asset-placeholder">未设置（默认蓝色背景）</span>
        )}
        <label className="designer-tool-button designer-tool-button--sm">
          {classify.backgroundImageSrc ? "重新上传" : "上传背景"}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => onChange({ ...classify, backgroundImageSrc: reader.result as string });
              reader.readAsDataURL(file);
              e.currentTarget.value = "";
            }}
          />
        </label>
        {classify.backgroundImageSrc ? (
          <button type="button" className="asset-clear-btn" onClick={() => onChange({ ...classify, backgroundImageSrc: undefined })}>✕ 清除</button>
        ) : null}
      </div>

      {/* ===== 道具列表 ===== */}
      <div className="classify-items-section">
        <div className="classify-items-header">
          <strong>道具列表</strong>
          <span className="classify-items-hint">（为每个道具设置图片和所属分类）</span>
        </div>
        {items.map((item, index) => (
          <div key={item.id} className="classify-item-row">
            <div className="classify-item-img-col">
              {item.imageSrc ? (
                <img src={item.imageSrc} alt={item.name} className="asset-thumb" />
              ) : (
                <div className="asset-placeholder-sq">无图</div>
              )}
              <label className="designer-tool-button designer-tool-button--sm">
                {item.imageSrc ? "换图" : "上传图"}
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => updateItem(index, { imageSrc: reader.result as string });
                    reader.readAsDataURL(file);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              {item.imageSrc ? (
                <button type="button" className="asset-clear-btn" onClick={() => updateItem(index, { imageSrc: undefined })}>✕</button>
              ) : null}
            </div>
            <div className="classify-item-fields-col">
              <input
                type="text"
                placeholder="道具名称"
                value={item.name}
                onChange={(e) => updateItem(index, { name: e.target.value })}
              />
              <select
                value={item.targetName}
                onChange={(e) => updateItem(index, { targetName: e.target.value })}
              >
                {classify.level1Targets.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <button type="button" className="asset-clear-btn" onClick={() => removeItem(index)}>🗑</button>
          </div>
        ))}
        <button type="button" className="add-task-btn" onClick={addItem}>
          ＋ 添加道具
        </button>
      </div>

      {/* ===== 游戏预览 ===== */}
      {/* 预览已移至中间画布区域，此处仅保留配置参数 */}
    </div>
  );
}

function defaultSortRule(): SortRuleConfig {
  return { prompt: "从小到大排一排", cards: ["1", "2", "3", "4"] };
}

function SortRuleEditor({
  sortRule,
  onChange
}: {
  sortRule: SortRuleConfig;
  onChange: (next: SortRuleConfig) => void;
}) {
  const updateCard = (index: number, value: string) => {
    const cards = sortRule.cards.slice();
    cards[index] = value;
    onChange({ ...sortRule, cards });
  };

  return (
    <div className="sort-rule-editor">
      <label>
        题目提示
        <input
          value={sortRule.prompt ?? ""}
          onChange={(event) => onChange({ ...sortRule, prompt: event.target.value })}
        />
      </label>
      <p className="logic-note">
        按<strong>正确顺序</strong>从上往下填，学生看到的是打乱后的卡片，自己点两张交换位置。
      </p>
      {sortRule.cards.map((card, index) => (
        <div className="sort-card-row" key={index}>
          <span className="sort-card-row__index">{index + 1}</span>
          <input
            value={card}
            placeholder="卡片文字，例如 1"
            onChange={(event) => updateCard(index, event.target.value)}
          />
          <button
            type="button"
            className="sort-card-row__remove"
            onClick={() =>
              onChange({ ...sortRule, cards: sortRule.cards.filter((_, position) => position !== index) })
            }
          >
            删
          </button>
        </div>
      ))}
      <button
        type="button"
        className="sort-card-row__add"
        onClick={() => onChange({ ...sortRule, cards: [...sortRule.cards, ""] })}
      >
        ＋ 加一张卡片
      </button>
    </div>
  );
}

function ArithmeticRuleEditor({
  arithmetic10,
  onChange
}: {
  arithmetic10: Arithmetic10RuleConfig;
  onChange: (arithmetic10: Arithmetic10RuleConfig) => void;
}) {
  const setOperation = (operation: "add" | "subtract", enabled: boolean) => {
    const operations = enabled
      ? Array.from(new Set([...arithmetic10.operations, operation]))
      : arithmetic10.operations.filter((item) => item !== operation);
    onChange({ ...arithmetic10, operations: operations.length > 0 ? operations : ["add"] });
  };

  return (
    <div className="logic-editor">
      <div className="field-grid">
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={arithmetic10.operations.includes("add")}
            onChange={(event) => setOperation("add", event.target.checked)}
          />
          加法
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={arithmetic10.operations.includes("subtract")}
            onChange={(event) => setOperation("subtract", event.target.checked)}
          />
          减法
        </label>
        <NumberField label="最大数" value={arithmetic10.maxNumber} onChange={(value) => onChange({ ...arithmetic10, maxNumber: value })} />
        <NumberField label="题目数" value={arithmetic10.questionCount} onChange={(value) => onChange({ ...arithmetic10, questionCount: value })} />
      </div>
      <label>
        作答方式
        <select
          value={arithmetic10.answerMode}
          onChange={(event) => onChange({ ...arithmetic10, answerMode: event.target.value as "click" | "drag" })}
        >
          <option value="click">点击答案</option>
          <option value="drag">拖动答案</option>
        </select>
      </label>
    </div>
  );
}

function FeedbackInspector({
  title,
  feedback,
  onChange
}: {
  title: string;
  feedback: FeedbackConfig;
  onChange: (feedback: FeedbackConfig) => void;
}) {
  return (
    <CollapsibleSection title={title} defaultOpen={false}>
      <label>
        样式
        <select value={feedback.style} onChange={(event) => onChange({ ...feedback, style: event.target.value as FeedbackStyle })}>
          {FEEDBACK_STYLES.map((style) => (
            <option key={style.value} value={style.value}>
              {style.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        提示文字
        <input value={feedback.message} onChange={(event) => onChange({ ...feedback, message: event.target.value })} />
      </label>
      <label className="designer-tool-button designer-tool-button--wide">
        上传提示音 MP3
        <input
          type="file"
          accept="audio/mpeg,audio/mp3,audio/*"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file) {
              onChange({ ...feedback, audioSrc: await readFileAsDataUrl(file), audioName: file.name });
            }
            event.currentTarget.value = "";
          }}
        />
      </label>
      <label className="designer-tool-button designer-tool-button--wide">
        上传反馈图片
        <input
          type="file"
          accept="image/*"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file) {
              onChange({ ...feedback, imageSrc: await readFileAsDataUrl(file), style: "custom" });
            }
            event.currentTarget.value = "";
          }}
        />
      </label>
      <div className="feedback-preview">
        <FeedbackBadge feedback={feedback} />
        {feedback.audioSrc ? <audio src={feedback.audioSrc} controls /> : <span>{feedback.audioName ?? "未上传声音"}</span>}
      </div>
    </CollapsibleSection>
  );
}

function FeedbackBadge({ feedback }: { feedback: FeedbackConfig }) {
  if (feedback.style === "custom" && feedback.imageSrc) {
    return <img src={feedback.imageSrc} alt={feedback.message} />;
  }

  const labels: Record<FeedbackStyle, string> = {
    thumbs_up: "真棒",
    star: "星星",
    smile: "笑脸",
    flower: "小花",
    custom: "自定义"
  };

  return <strong className={`feedback-badge feedback-badge--${feedback.style}`}>{labels[feedback.style]}</strong>;
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label>
      {label}
      <input type="number" value={Math.round(value)} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

function renderLayer(layer: DesignerLayer) {
  if ((layer.kind === "image" || layer.kind === "background" || layer.kind === "feedback") && layer.src) {
    return <img src={layer.src} alt={layer.name} draggable={false} />;
  }

  if (layer.kind === "shape") {
    return <ShapeLayer layer={layer} />;
  }

  if (layer.kind === "table") {
    return <TableLayer layer={layer} />;
  }

  if (layer.kind === "mindmap") {
    return <MindMapLayer layer={layer} />;
  }

  return (
    <div
      className="designer-text-layer"
      style={{
        color: layer.color,
        backgroundColor: layer.backgroundColor,
        borderColor: layer.borderColor,
        borderRadius: layer.borderRadius,
        fontSize: layer.fontSize,
        fontWeight: layer.fontWeight
      }}
    >
      {layer.text ?? layer.name}
    </div>
  );
}

function ShapeLayer({ layer }: { layer: DesignerLayer }) {
  const fill = layer.backgroundColor ?? "#dbeafe";
  const stroke = layer.borderColor ?? layer.color ?? "#4c6ef5";
  const strokeWidth = layer.strokeWidth ?? 3;
  const shape = layer.shapeType ?? "rectangle";

  if (shape === "circle") {
    return <svg viewBox="0 0 100 100"><ellipse cx="50" cy="50" rx="44" ry="44" fill={fill} stroke={stroke} strokeWidth={strokeWidth} /></svg>;
  }

  if (shape === "triangle") {
    return <svg viewBox="0 0 100 100"><path d="M50 8 L94 92 L6 92 Z" fill={fill} stroke={stroke} strokeWidth={strokeWidth} /></svg>;
  }

  if (shape === "line" || shape === "arrow") {
    return (
      <svg viewBox="0 0 100 20">
        {shape === "arrow" ? (
          <defs>
            <marker id={`arrow-${layer.id}`} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0 0 L8 4 L0 8 Z" fill={stroke} />
            </marker>
          </defs>
        ) : null}
        <line x1="4" y1="10" x2="96" y2="10" stroke={stroke} strokeWidth={strokeWidth} markerEnd={shape === "arrow" ? `url(#arrow-${layer.id})` : undefined} />
      </svg>
    );
  }

  if (shape === "star") {
    return <svg viewBox="0 0 100 100"><path d="M50 6 L61 37 L94 38 L68 58 L78 90 L50 71 L22 90 L32 58 L6 38 L39 37 Z" fill={fill} stroke={stroke} strokeWidth={strokeWidth} /></svg>;
  }

  return <div className="designer-shape-rect" style={{ backgroundColor: fill, borderColor: stroke, borderWidth: strokeWidth, borderRadius: layer.borderRadius ?? 8 }} />;
}

function TableLayer({ layer }: { layer: DesignerLayer }) {
  const rows = layer.cells ?? [];
  return (
    <table className="designer-table-layer" style={{ color: layer.color, borderColor: layer.borderColor }}>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, cellIndex) => (
              <td key={`${rowIndex}-${cellIndex}`}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MindMapLayer({ layer }: { layer: DesignerLayer }) {
  const nodes = layer.mindMapNodes ?? [];
  return (
    <div className="designer-mindmap-layer">
      <strong>{layer.text ?? "中心主题"}</strong>
      <div>
        {nodes.map((node, index) => <span key={`${node}-${index}`}>{node}</span>)}
      </div>
    </div>
  );
}

function layerStyle(layer: DesignerLayer): CSSProperties {
  return {
    left: `${layer.xRatio * 100}%`,
    top: `${layer.yRatio * 100}%`,
    width: `${layer.widthRatio * 100}%`,
    height: `${layer.heightRatio * 100}%`,
    opacity: layer.opacity,
    transform: `translate(-50%, -50%) rotate(${layer.rotation}deg)`,
    zIndex: layer.zIndex
  };
}

function layerRenderStyle(
  layer: DesignerLayer,
  presenting: boolean,
  playback: Record<string, LayerPlaybackState>
): CSSProperties {
  const runtime = playback[layer.id];
  const base = layerStyle(layer);
  const hidden = presenting && Boolean(runtime?.hidden) && !runtime?.activeStep;
  return {
    ...base,
    pointerEvents: presenting ? "none" : undefined,
    visibility: hidden ? "hidden" : "visible"
  };
}

function animationStyle(
  layer: DesignerLayer,
  preview: AnimationPreviewState | null,
  playback: Record<string, LayerPlaybackState>
): CSSProperties {
  const step = getResolvedAnimationStep(layer, preview, playback);
  const offset = animationOffset(step?.direction ?? layer.animationDirection ?? "none");
  return {
    "--wb-animation-duration": `${step?.durationMs ?? layer.animationDurationMs ?? 600}ms`,
    "--wb-animation-delay": `${step?.delayMs ?? layer.animationDelayMs ?? 0}ms`,
    "--wb-animation-x": offset.x,
    "--wb-animation-y": offset.y
  } as CSSProperties;
}

function getAnimationPreviewClass(
  layer: DesignerLayer,
  preview: AnimationPreviewState | null,
  playback: Record<string, LayerPlaybackState>
) {
  const base = "designer-layer__content";
  const step = getResolvedAnimationStep(layer, preview, playback);
  if (!step) {
    return base;
  }

  if (!step.type || step.type === "none") {
    return `${base} wb-anim-preview wb-anim-pulse`;
  }

  return `${base} wb-anim-preview wb-anim-${step.type}`;
}

function getResolvedAnimationStep(
  layer: DesignerLayer,
  preview: AnimationPreviewState | null,
  playback: Record<string, LayerPlaybackState>
) {
  const runtime = playback[layer.id]?.activeStep;
  if (runtime) {
    return runtime;
  }

  if (preview?.layerId === layer.id) {
    return preview.step;
  }

  return null;
}

function animationOffset(direction: DesignerAnimationDirection) {
  const offsets: Record<DesignerAnimationDirection, { x: string; y: string }> = {
    none: { x: "0px", y: "0px" },
    left: { x: "-140px", y: "0px" },
    right: { x: "140px", y: "0px" },
    top: { x: "0px", y: "-100px" },
    bottom: { x: "0px", y: "100px" },
    top_left: { x: "-140px", y: "-100px" },
    top_right: { x: "140px", y: "-100px" },
    bottom_left: { x: "-140px", y: "100px" },
    bottom_right: { x: "140px", y: "100px" }
  };
  return offsets[direction];
}

function animationPhaseLabel(phase: AnimationPhase) {
  const labels: Record<AnimationPhase, string> = {
    entrance: "出现",
    emphasis: "动作",
    exit: "消失"
  };
  return labels[phase];
}

function animationTypeLabel(type: DesignerAnimationType) {
  return ANIMATIONS.find((animation) => animation.value === type)?.label ?? type;
}

function triggerLabel(trigger: DesignerAnimationTrigger) {
  return ANIMATION_TRIGGERS.find((item) => item.value === trigger)?.label ?? trigger;
}

function compareAnimationSteps(a: DesignerAnimationStep, b: DesignerAnimationStep) {
  const phaseRank: Record<AnimationPhase, number> = { entrance: 0, emphasis: 1, exit: 2 };
  return a.order - b.order || phaseRank[a.phase] - phaseRank[b.phase] || a.id.localeCompare(b.id);
}

function getLayerAnimationSteps(steps: DesignedActivity["animationSteps"], layerId: string) {
  return (steps ?? []).filter((step) => step.layerId === layerId).slice().sort(compareAnimationSteps);
}

function createAnimationStep(
  layer: DesignerLayer,
  phase: AnimationPhase,
  steps: DesignedActivity["animationSteps"]
): DesignerAnimationStep {
  const maxOrder = Math.max(0, ...(steps ?? []).map((step) => step.order));
  const fallbackType: Record<AnimationPhase, DesignerAnimationType> = {
    entrance: "fade_in",
    emphasis: "pulse",
    exit: "fade_out"
  };
  const type =
    phase === "entrance"
      ? layer.entranceAnimation
      : phase === "emphasis"
        ? layer.emphasisAnimation
        : layer.exitAnimation;

  return {
    id: createId("animation"),
    layerId: layer.id,
    phase,
    type: type && type !== "none" ? type : fallbackType[phase],
    direction: layer.animationDirection ?? "none",
    trigger: phase === "entrance" ? "on_click" : layer.animationTrigger ?? "after_previous",
    durationMs: layer.animationDurationMs ?? 600,
    delayMs: layer.animationDelayMs ?? 0,
    order: maxOrder + 1
  };
}

function createInitialPlaybackState(activity: DesignedActivity) {
  const entranceLayerIds = new Set(
    (activity.animationSteps ?? [])
      .filter((step) => step.phase === "entrance" && step.type !== "none")
      .map((step) => step.layerId)
  );

  return Object.fromEntries(
    activity.layers.map((layer) => [
      layer.id,
      {
        hidden: entranceLayerIds.has(layer.id),
        activeStep: null,
        token: 0
      }
    ])
  ) as Record<string, LayerPlaybackState>;
}

function buildAnimationPlan(steps: DesignedActivity["animationSteps"]) {
  const allSteps = (steps ?? []).filter((step) => step.type !== "none").slice().sort(compareAnimationSteps);
  const pageBatches = buildSequentialBatches(allSteps.filter((step) => step.trigger === "on_page"));
  const interactiveSegments = buildInteractiveSegments(allSteps.filter((step) => step.trigger !== "on_page"));
  return { pageBatches, interactiveSegments };
}

function buildSequentialBatches(steps: DesignerAnimationStep[]) {
  const batches: AnimationBatch[] = [];
  let currentBatch: AnimationBatch = [];

  steps.forEach((step, index) => {
    const normalizedTrigger = index === 0 && step.trigger !== "on_click" && step.trigger !== "on_page" ? "on_click" : step.trigger;
    if (!currentBatch.length) {
      currentBatch = [{ ...step, trigger: normalizedTrigger }];
      return;
    }

    if (normalizedTrigger === "with_previous") {
      currentBatch.push({ ...step, trigger: normalizedTrigger });
      return;
    }

    batches.push(currentBatch);
    currentBatch = [{ ...step, trigger: normalizedTrigger }];
  });

  if (currentBatch.length) {
    batches.push(currentBatch);
  }

  return batches;
}

function buildInteractiveSegments(steps: DesignerAnimationStep[]) {
  const batches = buildSequentialBatches(steps);
  const segments: AnimationSegment[] = [];
  let currentSegment: AnimationSegment = [];

  batches.forEach((batch) => {
    const trigger = batch[0]?.trigger ?? "on_click";
    if (!currentSegment.length) {
      currentSegment = [batch];
      return;
    }

    if (trigger === "after_previous") {
      currentSegment.push(batch);
      return;
    }

    segments.push(currentSegment);
    currentSegment = [batch];
  });

  if (currentSegment.length) {
    segments.push(currentSegment);
  }

  return segments;
}
// 每种逻辑类型的模板页面工厂——生成有实际画面内容的多页 pages
function buildTemplatePages(logicType: ActivityType): DesignedActivity[] {
  if (logicType === "safe_route") {
    // 安全路线：每个 task 一页，配对应场景的视觉内容
    const sceneColors: Record<string, { bg: string; accent: string }> = {
      hotel: { bg: "#fdf6ec", accent: "#b45309" },
      mall:  { bg: "#eff6ff", accent: "#1d4ed8" }
    };
    return DEFAULT_SAFE_ROUTE_ACTIVITY.tasks.map((task, i) => {
      const colors = sceneColors[task.sceneId] ?? { bg: "#f0fdf4", accent: "#166534" };
      const base = createActivity("safe_route");
      base.id = createId("activity");
      base.title = `${task.sceneTitle} — ${task.characterName}`;
      base.canvas.backgroundColor = colors.bg;
      base.layers = [
        {
          id: createId("layer"), kind: "text", name: "场景标题",
          text: `🏠 ${task.sceneTitle}`,
          xRatio: 0.5, yRatio: 0.08, widthRatio: 0.6, heightRatio: 0.1,
          rotation: 0, zIndex: 10, opacity: 1, visible: true,
          fontSize: 40, fontWeight: 800, color: colors.accent
        },
        {
          id: createId("layer"), kind: "text", name: "任务提示",
          text: task.prompt,
          xRatio: 0.5, yRatio: 0.22, widthRatio: 0.8, heightRatio: 0.14,
          rotation: 0, zIndex: 10, opacity: 1, visible: true,
          fontSize: 22, fontWeight: 400, color: "#172026",
          backgroundColor: "#ffffff", borderColor: colors.accent, borderRadius: 10
        },
        {
          id: createId("layer"), kind: "text", name: "角色标签",
          text: `👤 角色：${task.characterName}　起始：${task.startLabel}`,
          xRatio: 0.5, yRatio: 0.4, widthRatio: 0.5, heightRatio: 0.09,
          rotation: 0, zIndex: 10, opacity: 1, visible: true,
          fontSize: 20, fontWeight: 600, color: "#374151",
          backgroundColor: "#f9fafb", borderColor: "#d1d5db", borderRadius: 8
        },
        {
          id: createId("layer"), kind: "text", name: "出口列表",
          text: task.exits.map((e) => `🚪 ${e.label}`).join("　"),
          xRatio: 0.5, yRatio: 0.53, widthRatio: 0.5, heightRatio: 0.08,
          rotation: 0, zIndex: 10, opacity: 1, visible: true,
          fontSize: 18, fontWeight: 400, color: "#4b5563"
        },
        {
          id: createId("layer"), kind: "shape", name: "地图区域占位",
          shapeType: "rectangle",
          xRatio: 0.5, yRatio: 0.74, widthRatio: 0.5, heightRatio: 0.4,
          rotation: 0, zIndex: 1, opacity: 0.18, visible: true,
          backgroundColor: colors.accent, borderRadius: 12
        },
        {
          id: createId("layer"), kind: "text", name: "地图说明",
          text: `地图 ${i + 1}/${DEFAULT_SAFE_ROUTE_ACTIVITY.tasks.length}　（游戏时自动渲染）`,
          xRatio: 0.5, yRatio: 0.74, widthRatio: 0.5, heightRatio: 0.08,
          rotation: 0, zIndex: 11, opacity: 1, visible: true,
          fontSize: 15, fontWeight: 400, color: "#6b7280"
        }
      ];
      return base;
    });
  }

  if (logicType === "classify") {
    // 分类活动：3 页——导入页 + 水果页 + 蔬菜页
    const pages: DesignedActivity[] = [
      (() => {
        const a = createActivity("classify");
        a.title = "分类活动 — 导入";
        a.canvas.backgroundColor = "#f0fdf4";
        a.layers = [
          { id: createId("layer"), kind: "text", name: "主标题",
            text: "把水果和蔬菜分开！",
            xRatio: 0.5, yRatio: 0.2, widthRatio: 0.65, heightRatio: 0.14,
            rotation: 0, zIndex: 10, opacity: 1, visible: true,
            fontSize: 52, fontWeight: 800, color: "#166534" },
          { id: createId("layer"), kind: "text", name: "副标题",
            text: "仔细观察每一样物品，拖到正确的分类框里。",
            xRatio: 0.5, yRatio: 0.4, widthRatio: 0.7, heightRatio: 0.1,
            rotation: 0, zIndex: 10, opacity: 1, visible: true,
            fontSize: 24, fontWeight: 400, color: "#374151" },
          { id: createId("layer"), kind: "text", name: "水果区",
            text: "🍎 水果",
            xRatio: 0.28, yRatio: 0.68, widthRatio: 0.38, heightRatio: 0.22,
            rotation: 0, zIndex: 2, opacity: 1, visible: true,
            fontSize: 36, fontWeight: 700, color: "#166534",
            backgroundColor: "#dcfce7", borderColor: "#16a34a", borderRadius: 12 },
          { id: createId("layer"), kind: "text", name: "蔬菜区",
            text: "🥦 蔬菜",
            xRatio: 0.72, yRatio: 0.68, widthRatio: 0.38, heightRatio: 0.22,
            rotation: 0, zIndex: 2, opacity: 1, visible: true,
            fontSize: 36, fontWeight: 700, color: "#92400e",
            backgroundColor: "#fef3c7", borderColor: "#d97706", borderRadius: 12 }
        ];
        return a;
      })(),
      (() => {
        const a = createActivity("classify");
        a.title = "分类活动 — 游戏";
        a.canvas.backgroundColor = "#fffbeb";
        a.layers = [
          { id: createId("layer"), kind: "text", name: "游戏说明",
            text: "拖动下面的物品到对应分类框 👇",
            xRatio: 0.5, yRatio: 0.12, widthRatio: 0.7, heightRatio: 0.1,
            rotation: 0, zIndex: 10, opacity: 1, visible: true,
            fontSize: 28, fontWeight: 700, color: "#92400e" },
          { id: createId("layer"), kind: "text", name: "提示",
            text: "（游戏元素由游戏引擎渲染，此处可补充背景图或说明文字）",
            xRatio: 0.5, yRatio: 0.55, widthRatio: 0.7, heightRatio: 0.08,
            rotation: 0, zIndex: 10, opacity: 1, visible: true,
            fontSize: 15, fontWeight: 400, color: "#9ca3af" }
        ];
        return a;
      })()
    ];
    return pages;
  }

  if (logicType === "sort") {
    const a = createActivity("sort");
    const preview = (a.rule.sort?.cards ?? []).join(" → ");
    a.canvas.backgroundColor = "#f8fafc";
    a.layers = [
      createTextLayer("标题", "排一排顺序", 0.5, 0.22, 0.6, 0.14, 44),
      createTextLayer("正确顺序预览", preview, 0.5, 0.55, 0.78, 0.12, 30)
    ];
    return [a];
  }

  if (logicType === "arithmetic_10") {
    const a = createActivity("arithmetic_10");
    return [a];
  }

  // 其他逻辑类型：1 页干净画面 + 标题文字
  const logicNames: Partial<Record<ActivityType, string>> = {
    image_text_match: "图片文字配对",
    sequence: "顺序排列",
    sort: "高矮大小排序",
    counting: "数一数",
    line_match: "连线配对",
    puzzle: "简单拼图"
  };
  const a = createActivity(logicType);
  a.canvas.backgroundColor = "#f8fafc";
  a.layers = [
    { id: createId("layer"), kind: "text", name: "标题",
      text: logicNames[logicType] ?? a.title,
      xRatio: 0.5, yRatio: 0.22, widthRatio: 0.6, heightRatio: 0.14,
      rotation: 0, zIndex: 10, opacity: 1, visible: true,
      fontSize: 48, fontWeight: 800, color: "#1e293b" },
    { id: createId("layer"), kind: "text", name: "说明",
      text: "在此处添加背景图、说明文字或教学内容",
      xRatio: 0.5, yRatio: 0.48, widthRatio: 0.65, heightRatio: 0.1,
      rotation: 0, zIndex: 10, opacity: 1, visible: true,
      fontSize: 20, fontWeight: 400, color: "#64748b" }
  ];
  return [a];
}

function createActivity(logicType: ActivityType): DesignedActivity {
  const now = Date.now();
  const base = cloneActivity(DEFAULT_DESIGNED_ACTIVITY);
  const titleByLogic: Record<ActivityType, string> = {
    safe_route: "安全路线",
    classify: "水果蔬菜分类",
    arithmetic_10: "10以内加减法",
    image_text_match: "图片文字配对",
    sequence: "故事顺序排列",
    sort: "高矮大小排序",
    counting: "数一数",
    line_match: "连线配对",
    puzzle: "简单拼图"
  };

  const activity: DesignedActivity = {
    ...base,
    id: createId("activity"),
    title: titleByLogic[logicType],
    // 非 classify 类型清空继承来的水果/蔬菜层，从干净画面起步
    layers: logicType === "classify" ? base.layers : [],
    rule: {
      logicType,
      classify: logicType === "classify" ? defaultClassifyRule() : base.rule.classify,
      arithmetic10: logicType === "arithmetic_10" ? defaultArithmeticRule() : base.rule.arithmetic10,
      safeRoute: logicType === "safe_route" ? defaultSafeRouteRule() : base.rule.safeRoute,
      sort: logicType === "sort" ? defaultSortRule() : base.rule.sort
    },
    createdAt: now,
    updatedAt: now
  };

  if (logicType === "arithmetic_10") {
    return {
      ...activity,
      description: "生成10以内加减法题目，孩子点击或拖动正确答案。",
      layers: [
        createTextLayer("题目", "3 + 4 = ?", 0.5, 0.28, 0.34, 0.14, 44),
        createTextLayer("答案 7", "7", 0.28, 0.66, 0.14, 0.16, 44),
        createTextLayer("答案 6", "6", 0.5, 0.66, 0.14, 0.16, 44),
        createTextLayer("答案 8", "8", 0.72, 0.66, 0.14, 0.16, 44)
      ]
    };
  }

  if (logicType === "safe_route") {
    return {
      ...activity,
      title: DEFAULT_SAFE_ROUTE_ACTIVITY.title,
      description: DEFAULT_SAFE_ROUTE_ACTIVITY.description ?? "观察平面图，为角色设计到安全出口的最短路线。"
    };
  }

  return activity;
}

function createTextLayer(
  name: string,
  text: string,
  xRatio: number,
  yRatio: number,
  widthRatio: number,
  heightRatio: number,
  fontSize: number
): DesignerLayer {
  return {
    id: createId("layer"),
    kind: "text",
    name,
    text,
    xRatio,
    yRatio,
    widthRatio,
    heightRatio,
    rotation: 0,
    zIndex: 10,
    opacity: 1,
    visible: true,
    fontSize,
    fontWeight: 800,
    color: "#172026",
    backgroundColor: "#ffffff",
    borderColor: "#c9d7d0",
    borderRadius: 8
  };
}

function defaultClassifyRule(): ClassifyRuleConfig {
  return {
    level1Targets: ["水果", "蔬菜"],
    level2Targets: {
      水果: ["红色水果", "黄色水果"],
      蔬菜: ["根茎类", "果实类"]
    },
    allowSecondLevel: true,
    successStyle: "thumbs_up",
    failureStyle: "smile"
  };
}

function defaultArithmeticRule(): Arithmetic10RuleConfig {
  return {
    operations: ["add"],
    maxNumber: 10,
    questionCount: 5,
    answerMode: "click"
  };
}

function defaultSafeRouteRule(): SafeRouteRuleConfig {
  return {
    tasks: DEFAULT_SAFE_ROUTE_ACTIVITY.tasks.map((t) => ({ ...t }))
  };
}

function SafeRouteRuleEditor({
  safeRoute,
  activeTaskIndex,
  onChange,
  onAddPage,
  onRemovePage
}: {
  safeRoute: SafeRouteRuleConfig;
  activeTaskIndex: number;
  onChange: (safeRoute: SafeRouteRuleConfig) => void;
  onAddPage: (newSafeRoute: SafeRouteRuleConfig) => void;
  onRemovePage: (taskIndex: number, newSafeRoute: SafeRouteRuleConfig) => void;
}) {
  // 只操作当前页对应的关卡
  const task = safeRoute.tasks[activeTaskIndex];
  if (!task) {
    return <p className="logic-note">暂无关卡，请点击「＋ 添加关卡」</p>;
  }

  const updateTask = (patch: Partial<SafeRouteTask>) => {
    onChange({
      ...safeRoute,
      tasks: safeRoute.tasks.map((t, i) => (i === activeTaskIndex ? { ...t, ...patch } : t))
    });
  };

  const addTask = () => {
    const newTask: SafeRouteTask = {
      id: `task_${Date.now()}`,
      sceneId: "custom",
      sceneTitle: "新场景",
      prompt: "帮角色找到到安全出口的最短路线。",
      characterName: "派派",
      startLabel: "起点",
      layout: ["#####", "#...#", "#...#", "#...#", "#####"],
      start: { row: 1, col: 1 },
      exits: [{ id: `exit_${Date.now()}`, label: "安全出口", row: 3, col: 3 }],
      shortestPath: ["down", "down", "right", "right"]
    };
    const newSafeRoute = { ...safeRoute, tasks: [...safeRoute.tasks, newTask] };
    onAddPage(newSafeRoute);
  };

  const removeTask = () => {
    if (safeRoute.tasks.length <= 1) return;
    const newSafeRoute = { ...safeRoute, tasks: safeRoute.tasks.filter((_, i) => i !== activeTaskIndex) };
    onRemovePage(activeTaskIndex, newSafeRoute);
  };

  return (
    <div className="logic-editor">
      <div className="safe-route-task-fields">
        <label>
          场景名称
          <input
            type="text"
            value={task.sceneTitle}
            onChange={(e) => updateTask({ sceneTitle: e.target.value })}
          />
        </label>
        <label>
          角色名称
          <input
            type="text"
            value={task.characterName}
            onChange={(e) => updateTask({ characterName: e.target.value })}
          />
        </label>
        <label>
          起始位置标签（如：326房间、玩具区）
          <input
            type="text"
            value={task.startLabel}
            onChange={(e) => updateTask({ startLabel: e.target.value })}
          />
        </label>
        <label>
          任务提示语
          <textarea
            value={task.prompt}
            rows={2}
            onChange={(e) => updateTask({ prompt: e.target.value })}
          />
        </label>
        <label>
          地图布局（每行一条，# = 墙壁，. = 可走路径）
          <textarea
            className="safe-route-layout"
            value={task.layout.join("\n")}
            rows={task.layout.length + 1}
            spellCheck={false}
            onChange={(e) =>
              updateTask({ layout: e.target.value.split("\n").filter((r) => r.length > 0) })
            }
          />
        </label>
        <div className="field-grid">
          <label>
            起点行（0 起）
            <input
              type="number"
              min={0}
              value={task.start.row}
              onChange={(e) =>
                updateTask({ start: { ...task.start, row: Number(e.target.value) } })
              }
            />
          </label>
          <label>
            起点列（0 起）
            <input
              type="number"
              min={0}
              value={task.start.col}
              onChange={(e) =>
                updateTask({ start: { ...task.start, col: Number(e.target.value) } })
              }
            />
          </label>
        </div>
        <label>
          出口列表（每行：标签,行,列）
          <textarea
            value={task.exits.map((ex) => `${ex.label},${ex.row},${ex.col}`).join("\n")}
            rows={task.exits.length + 1}
            placeholder={"安全出口A,5,1\n安全出口B,5,7"}
            onChange={(e) => {
              const exits = e.target.value
                .split("\n")
                .filter((l) => l.includes(","))
                .map((line, i) => {
                  const [label = "出口", rowStr = "0", colStr = "0"] = line.split(",");
                  return { id: task.exits[i]?.id ?? `exit_${Date.now()}_${i}`, label: label.trim(), row: Number(rowStr), col: Number(colStr) };
                });
              if (exits.length > 0) updateTask({ exits });
            }}
          />
        </label>
        <label>
          最短路径（逗号分隔：up/down/left/right）
          <input
            type="text"
            value={task.shortestPath.join(",")}
            placeholder="down,down,right,right"
            onChange={(e) =>
              updateTask({
                shortestPath: e.target.value
                  .split(",")
                  .map((d) => d.trim())
                  .filter((d): d is "up" | "down" | "left" | "right" =>
                    ["up", "down", "left", "right"].includes(d)
                  )
              })
            }
          />
        </label>

        {/* ===== 图片资产 ===== */}
        <div className="asset-upload-row">
          <div className="asset-upload-item">
            <span className="asset-label">角色图片</span>
            {task.characterImageSrc ? (
              <img src={task.characterImageSrc} alt="角色" className="asset-thumb" />
            ) : (
              <span className="asset-placeholder">未设置（将显示 emoji）</span>
            )}
            <label className="designer-tool-button designer-tool-button--sm">
              {task.characterImageSrc ? "重新上传" : "上传角色图"}
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => updateTask({ characterImageSrc: reader.result as string });
                  reader.readAsDataURL(file);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            {task.characterImageSrc ? (
              <button type="button" className="asset-clear-btn" onClick={() => updateTask({ characterImageSrc: undefined })}>✕ 清除</button>
            ) : null}
          </div>
          <div className="asset-upload-item">
            <span className="asset-label">地图背景图</span>
            {task.mapBackgroundSrc ? (
              <img src={task.mapBackgroundSrc} alt="地图背景" className="asset-thumb" />
            ) : (
              <span className="asset-placeholder">未设置（默认棋盘格）</span>
            )}
            <label className="designer-tool-button designer-tool-button--sm">
              {task.mapBackgroundSrc ? "重新上传" : "上传地图背景"}
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => updateTask({ mapBackgroundSrc: reader.result as string });
                  reader.readAsDataURL(file);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            {task.mapBackgroundSrc ? (
              <button type="button" className="asset-clear-btn" onClick={() => updateTask({ mapBackgroundSrc: undefined })}>✕ 清除</button>
            ) : null}
          </div>
        </div>
      </div>

      {/* 底部操作按钮 */}
      <div className="safe-route-actions">
        <button type="button" className="add-task-btn" onClick={addTask}>
          ＋ 添加关卡
        </button>
        {safeRoute.tasks.length > 1 ? (
          <button type="button" className="remove-task-btn" onClick={removeTask}>
            🗑 删除此关卡
          </button>
        ) : null}
      </div>
    </div>
  );
}

function loadSavedActivities() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as DesignedActivity[]) : [];
  } catch {
    return [];
  }
}

function cloneActivity(activity: DesignedActivity): DesignedActivity {
  return JSON.parse(JSON.stringify(activity)) as DesignedActivity;
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function createId(prefix: string) {
  return `${prefix}_${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}

function getNextZ(layers: DesignerLayer[]) {
  return layers.length ? Math.max(...layers.map((layer) => layer.zIndex)) + 1 : 1;
}

function getMinZ(layers: DesignerLayer[]) {
  return layers.length ? Math.min(...layers.map((layer) => layer.zIndex)) : 0;
}

function clampRatio(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function normalizeColor(value: string | undefined) {
  return value && value !== "transparent" ? value : "#ffffff";
}

function linesToList(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function level2ToText(value: Record<string, string[]>) {
  return Object.entries(value)
    .map(([key, children]) => `${key}: ${children.join(", ")}`)
    .join("\n");
}

function textToLevel2(value: string) {
  return Object.fromEntries(
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [key, rawChildren = ""] = line.split(":");
        return [
          key.trim(),
          rawChildren
            .split(/[,，]/)
            .map((child) => child.trim())
            .filter(Boolean)
        ];
      })
  );
}

function textToTable(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.split(/[,，]/).map((cell) => cell.trim()));
}
