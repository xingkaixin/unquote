import { parseInput } from "@unquote/core";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createEffect, createMemo, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useParser } from "../src/hooks/use-parser";
import { useRecordPipeline } from "../src/hooks/use-record-pipeline";
import { useSearchWorker } from "../src/hooks/use-search-worker";
import { I18nProvider } from "../src/i18n/context";
import { createLocalFileAccess } from "../src/lib/local-file-source";
import {
  createStreamingFileSourceRevision,
  createTextSourceRevision,
} from "../src/lib/published-source";
import { shareSourceRevision } from "../src/lib/source-revision";
import type { SearchMatch, SearchResultSet } from "../src/lib/record-search";
import { MockWorkerEvents } from "./helpers/mock-worker-events";

const options = { syntax: "text", caseSensitive: false } as const;

const match = (): SearchMatch => ({
  recordId: "record-1",
  pathText: "$.value",
  keyRanges: [],
  valueRanges: [],
  pathRanges: [],
  stringifiedPathChain: [],
});

const searchResult = (): SearchResultSet => ({
  total: 1,
  matchLineNumbers: Float64Array.from([1]),
  window: { matchIndexes: Float64Array.from([0]), matches: [match()] },
});

class ControlledWorker extends MockWorkerEvents {
  static parserWorkers: ControlledWorker[] = [];
  static searchWorkers: ControlledWorker[] = [];
  messages: Array<{ type: string; requestId: number }> = [];

  constructor(url: URL) {
    super();
    if (String(url).includes("search-worker")) {
      ControlledWorker.searchWorkers.push(this);
    } else {
      ControlledWorker.parserWorkers.push(this);
    }
  }

  terminate() {
    this.clearListeners();
  }

  postMessage(message: { type: string; requestId: number }) {
    this.messages.push(message);
  }
}

interface CommitSnapshot {
  sourceRevision: number;
  parserRevision: number;
  searchRevision: number;
  records: string;
  matches: number;
}

let commits: CommitSnapshot[] = [];

interface ProbeProps {
  sourceRevision: number;
  text: string;
  forcedFormat?: "json" | "jsonl" | undefined;
  sourceFile?: File | null | undefined;
  query?: string | undefined;
}

const RevisionProbe = (props: ProbeProps) => {
  const source = createMemo(() =>
    props.sourceFile
      ? createStreamingFileSourceRevision(
          props.sourceRevision,
          createLocalFileAccess(props.sourceFile),
          "jsonl",
        )
      : createTextSourceRevision(props.sourceRevision, props.text, props.forcedFormat ?? "json"),
  );
  const parser = useParser({
    get source() {
      return source();
    },
  });
  const search = useSearchWorker({
    get source() {
      return source();
    },
    get query() {
      return props.query ?? "needle";
    },
    options,
  });
  const aligned = createMemo(() => shareSourceRevision(props.sourceRevision, parser, search));
  const pipeline = useRecordPipeline({
    get sourceRevision() {
      return props.sourceRevision;
    },
    get result() {
      return parser.result;
    },
    get searchResult() {
      return aligned() ? search.result : null;
    },
    recordFilter: "all",
  });
  const records = createMemo(() =>
    pipeline.visibleRecords.map((record) => record.summary).join(","),
  );

  createEffect(
    () => ({
      sourceRevision: props.sourceRevision,
      parserRevision: parser.sourceRevision,
      searchRevision: search.sourceRevision,
      records: records(),
      matches: pipeline.matchCount,
    }),
    (entry) => {
      commits.push(entry);
    },
  );

  return (
    <div>
      <div data-testid="records">{records()}</div>
      <div data-testid="matches">{pipeline.matchCount}</div>
    </div>
  );
};

const renderProbe = (initialProps: ProbeProps) => {
  const [props, setProps] = createSignal(initialProps);
  const rendered = render(() => (
    <I18nProvider>
      <RevisionProbe
        sourceRevision={props().sourceRevision}
        text={props().text}
        forcedFormat={props().forcedFormat}
        sourceFile={props().sourceFile}
        query={props().query}
      />
    </I18nProvider>
  ));
  flush();
  const rerender = (nextProps: ProbeProps) => {
    setProps(nextProps);
    flush();
  };
  return { ...rendered, rerender };
};

const renderAfterMount = (props: ProbeProps) => {
  const rendered = renderProbe({ sourceRevision: 0, text: "", query: "" });
  rendered.rerender(props);
  return rendered;
};

const completeParser = (worker: ControlledWorker, requestId: number, text: string) => {
  const result = parseInput(text, { forcedFormat: "json" });
  worker.respond({
    type: "complete-result",
    requestId,
    result,
    agentSession: null,
    progress: {
      elapsedMs: 1,
      done: true,
    },
  });
};

describe("Source Revision", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    commits = [];
    ControlledWorker.parserWorkers = [];
    ControlledWorker.searchWorkers = [];
    Object.assign(globalThis, { Worker: ControlledWorker });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "Worker");
  });

  it("commits parser and search derivations only within the active revision", async () => {
    const first = '{"value":"old needle"}';
    const second = '{"value":"new needle"}';
    const third = '{"value":"latest needle"}';
    const { rerender } = renderAfterMount({ sourceRevision: 1, text: first });
    await vi.advanceTimersByTimeAsync(121);
    flush();

    const parserWorker = ControlledWorker.parserWorkers[0]!;
    const firstSearchWorker = ControlledWorker.searchWorkers[0]!;
    completeParser(parserWorker, 1, first);
    flush();
    firstSearchWorker.respond({ type: "result", requestId: 2, result: searchResult() });
    flush();
    expect(screen.getByTestId("records")).toHaveTextContent("value:old needle");
    expect(screen.getByTestId("matches")).toHaveTextContent("1");

    rerender({ sourceRevision: 2, text: second });
    await vi.advanceTimersByTimeAsync(121);
    flush();
    const secondSearchWorker = ControlledWorker.searchWorkers.at(-1)!;
    secondSearchWorker.respond({ type: "result", requestId: 3, result: searchResult() });
    flush();
    completeParser(parserWorker, 1, first);
    flush();
    expect(screen.getByTestId("records")).toHaveTextContent("");
    expect(screen.getByTestId("matches")).toHaveTextContent("0");
    completeParser(parserWorker, 2, second);
    flush();
    expect(screen.getByTestId("records")).toHaveTextContent("value:new needle");
    expect(screen.getByTestId("matches")).toHaveTextContent("1");

    rerender({ sourceRevision: 3, text: third });
    await vi.advanceTimersByTimeAsync(121);
    flush();
    const thirdSearchWorker = ControlledWorker.searchWorkers.at(-1)!;
    completeParser(parserWorker, 3, third);
    flush();
    expect(screen.getByTestId("records")).toHaveTextContent("value:latest needle");
    expect(screen.getByTestId("matches")).toHaveTextContent("0");
    thirdSearchWorker.respond({ type: "result", requestId: 4, result: searchResult() });
    flush();
    expect(screen.getByTestId("matches")).toHaveTextContent("1");

    expect(
      commits.every(
        (entry) =>
          entry.sourceRevision === entry.parserRevision &&
          entry.sourceRevision === entry.searchRevision,
      ),
    ).toBe(true);
    expect(
      commits
        .filter((entry) => entry.sourceRevision >= 2)
        .some((entry) => entry.records.includes("old needle")),
    ).toBe(false);
  });

  it("invalidates committed derivations for mode and text-to-file revisions", async () => {
    const text = '{"value":"needle"}';
    const { rerender } = renderAfterMount({ sourceRevision: 1, text });
    await vi.advanceTimersByTimeAsync(121);
    flush();
    const parserWorker = ControlledWorker.parserWorkers[0]!;
    completeParser(parserWorker, 1, text);
    flush();
    ControlledWorker.searchWorkers[0]!.respond({
      type: "result",
      requestId: 2,
      result: searchResult(),
    });
    flush();
    expect(screen.getByTestId("matches")).toHaveTextContent("1");

    rerender({ sourceRevision: 2, text, forcedFormat: "jsonl" });
    expect(screen.getByTestId("records")).toHaveTextContent("");
    expect(screen.getByTestId("matches")).toHaveTextContent("0");

    const file = new File(['{"value":"file needle"}\n'], "source.jsonl");
    rerender({ sourceRevision: 3, text: "", forcedFormat: "jsonl", sourceFile: file });
    expect(screen.getByTestId("records")).toHaveTextContent("");
    expect(screen.getByTestId("matches")).toHaveTextContent("0");
  });
});
