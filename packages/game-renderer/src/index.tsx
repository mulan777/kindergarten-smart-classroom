import "./styles.css";
import type {
  ActivityConfig,
  ClassifyStudentGameState,
  SafeRouteStudentGameState,
  SortStudentGameState,
  StudentGameState
} from "@smart-classroom/shared-types";
import {
  ClassifyGameRenderer,
  StudentInteractiveGame as ClassifyStudentInteractiveGame,
  StudentThumbnailGame as ClassifyStudentThumbnailGame,
  StudentZoomGame as ClassifyStudentZoomGame,
  TeacherReadonlyGame as ClassifyTeacherReadonlyGame,
  type ClassifyGameRendererProps,
  type RendererVariant
} from "./ClassifyGameRenderer";
import {
  SafeRouteGameRenderer,
  SafeRouteStudentInteractiveGame,
  SafeRouteStudentThumbnailGame,
  SafeRouteStudentZoomGame,
  SafeRouteTeacherReadonlyGame,
  type SafeRouteGameRendererProps
} from "./SafeRouteGameRenderer";
import {
  SortGameRenderer,
  SortStudentInteractiveGame,
  SortStudentThumbnailGame,
  SortStudentZoomGame,
  SortTeacherReadonlyGame,
  type SortGameRendererProps
} from "./SortGame";

export type {
  ClassifyGameRendererProps,
  RendererVariant,
  SafeRouteGameRendererProps,
  SortGameRendererProps
};
export {
  ClassifyGameRenderer,
  SafeRouteGameRenderer,
  SortGameRenderer,
  SortStudentInteractiveGame,
  SortStudentThumbnailGame,
  SortStudentZoomGame,
  SortTeacherReadonlyGame,
  SafeRouteStudentInteractiveGame,
  SafeRouteStudentThumbnailGame,
  SafeRouteStudentZoomGame,
  SafeRouteTeacherReadonlyGame
};

export interface UniversalGameRendererProps {
  config: ActivityConfig;
  state?: StudentGameState | null;
  studentId?: string;
  studentName?: string;
  lessonId?: string;
  nextSeq?: () => number;
  onOperationEvent?: (event: import("@smart-classroom/shared-types").OperationEvent) => void;
  onSubmit?: (event: import("@smart-classroom/shared-types").OperationEvent) => void;
}

export function StudentInteractiveGame(props: UniversalGameRendererProps) {
  if (props.config.type === "sort") {
    return (
      <SortStudentInteractiveGame
        {...props}
        config={props.config}
        state={(props.state as SortStudentGameState | null | undefined) ?? null}
      />
    );
  }

  if (props.config.type === "safe_route") {
    return (
      <SafeRouteStudentInteractiveGame
        {...props}
        config={props.config}
        state={(props.state as SafeRouteStudentGameState | null | undefined) ?? null}
      />
    );
  }

  return (
    <ClassifyStudentInteractiveGame
      {...props}
      config={props.config}
      state={(props.state as ClassifyStudentGameState | null | undefined) ?? null}
    />
  );
}

export function TeacherReadonlyGame(props: UniversalGameRendererProps) {
  if (props.config.type === "sort") {
    return (
      <SortTeacherReadonlyGame
        {...props}
        config={props.config}
        state={(props.state as SortStudentGameState | null | undefined) ?? null}
      />
    );
  }

  if (props.config.type === "safe_route") {
    return (
      <SafeRouteTeacherReadonlyGame
        {...props}
        config={props.config}
        state={(props.state as SafeRouteStudentGameState | null | undefined) ?? null}
      />
    );
  }

  return (
    <ClassifyTeacherReadonlyGame
      {...props}
      config={props.config}
      state={(props.state as ClassifyStudentGameState | null | undefined) ?? null}
    />
  );
}

export function StudentThumbnailGame(props: UniversalGameRendererProps) {
  if (props.config.type === "sort") {
    return (
      <SortStudentThumbnailGame
        {...props}
        config={props.config}
        state={(props.state as SortStudentGameState | null | undefined) ?? null}
      />
    );
  }

  if (props.config.type === "safe_route") {
    return (
      <SafeRouteStudentThumbnailGame
        {...props}
        config={props.config}
        state={(props.state as SafeRouteStudentGameState | null | undefined) ?? null}
      />
    );
  }

  return (
    <ClassifyStudentThumbnailGame
      {...props}
      config={props.config}
      state={(props.state as ClassifyStudentGameState | null | undefined) ?? null}
    />
  );
}

export function StudentZoomGame(props: UniversalGameRendererProps) {
  if (props.config.type === "sort") {
    return (
      <SortStudentZoomGame
        {...props}
        config={props.config}
        state={(props.state as SortStudentGameState | null | undefined) ?? null}
      />
    );
  }

  if (props.config.type === "safe_route") {
    return (
      <SafeRouteStudentZoomGame
        {...props}
        config={props.config}
        state={(props.state as SafeRouteStudentGameState | null | undefined) ?? null}
      />
    );
  }

  return (
    <ClassifyStudentZoomGame
      {...props}
      config={props.config}
      state={(props.state as ClassifyStudentGameState | null | undefined) ?? null}
    />
  );
}
