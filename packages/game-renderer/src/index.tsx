import "./styles.css";
import type {
  ActivityConfig,
  ClassifyStudentGameState,
  SafeRouteStudentGameState,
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

export type { ClassifyGameRendererProps, RendererVariant, SafeRouteGameRendererProps };
export {
  ClassifyGameRenderer,
  SafeRouteGameRenderer,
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
