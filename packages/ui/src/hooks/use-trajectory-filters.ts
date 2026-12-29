import type { Accessor } from "solid-js";
import type { SourceRevision } from "../lib/source-revision";
import type { TrajectoryFilters } from "../lib/trajectory-filters";
import { useSourceRevisionState } from "./use-source-revision-state";

type TrajectoryFilterState = Pick<
  TrajectoryFilters,
  "query" | "kind" | "status" | "toolName" | "timeRange"
>;

const createInitialTrajectoryFilters = (): TrajectoryFilterState => ({
  query: "",
  kind: "all",
  status: "all",
  toolName: null,
  timeRange: null,
});

export const useTrajectoryFilters = (
  sourceRevision: Accessor<SourceRevision>,
): TrajectoryFilters => {
  const [state, updateState] = useSourceRevisionState(
    sourceRevision,
    createInitialTrajectoryFilters,
  );
  const setQuery = (query: string) =>
    updateState((current) => (current.query === query ? current : { ...current, query }));
  const setKind = (kind: TrajectoryFilters["kind"]) =>
    updateState((current) => (current.kind === kind ? current : { ...current, kind }));
  const setStatus = (status: TrajectoryFilters["status"]) =>
    updateState((current) => (current.status === status ? current : { ...current, status }));
  const setToolName = (toolName: string | null) =>
    updateState((current) => (current.toolName === toolName ? current : { ...current, toolName }));
  const setTimeRange = (timeRange: TrajectoryFilters["timeRange"]) =>
    updateState((current) =>
      current.timeRange === timeRange ? current : { ...current, timeRange },
    );

  const clear = () => {
    updateState((current) =>
      current.query === "" &&
      current.kind === "all" &&
      current.status === "all" &&
      current.toolName === null &&
      current.timeRange === null
        ? current
        : createInitialTrajectoryFilters(),
    );
  };

  return {
    get query() {
      return state().query;
    },
    get kind() {
      return state().kind;
    },
    get status() {
      return state().status;
    },
    get toolName() {
      return state().toolName;
    },
    get timeRange() {
      return state().timeRange;
    },
    setQuery,
    setKind,
    setStatus,
    setToolName,
    setTimeRange,
    clear,
  };
};
