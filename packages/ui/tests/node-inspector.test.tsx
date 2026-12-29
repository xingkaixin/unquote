import { parseInput, parsePreviewJsonlRecordLine } from "@unquote/core";
import type { JsonlRecord } from "@unquote/core";
import { cleanup, render, screen, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeInspector, type NodeInspectorProps } from "../src/components/node-inspector";
import { I18nProvider } from "../src/i18n/context";
import {
  inspectorCharLimit,
  inspectorNodeLimit,
  projectSelectedNode,
} from "../src/lib/selected-node";

afterEach(cleanup);

const recordOf = (source: string): JsonlRecord => parseInput(source).records[0]!;

const selectionFor = (record: JsonlRecord, pathText: string, rawKey: string) => ({
  recordId: record.id,
  pathText,
  rawKey,
});

const projectionFor = (record: JsonlRecord, pathText: string, rawKey: string) =>
  projectSelectedNode(record, selectionFor(record, pathText, rawKey));

const renderInspector = (overrides: Partial<NodeInspectorProps> = {}) => {
  const initialProps: NodeInspectorProps = {
    projection: { kind: "empty", copy: { kind: "blocked" } },
    hasNestedJson: false,
    onCopyValue: vi.fn(),
    onCopyPath: vi.fn(),
    onExpandNested: vi.fn(),
    ...overrides,
  };
  const [props, setProps] = createSignal<NodeInspectorProps>(initialProps);
  const rendered = render(() => (
    <I18nProvider>
      <NodeInspector
        projection={props().projection}
        hasNestedJson={props().hasNestedJson}
        onCopyValue={props().onCopyValue}
        onCopyPath={props().onCopyPath}
        onExpandNested={props().onExpandNested}
      />
    </I18nProvider>
  ));
  const update = (next: Partial<NodeInspectorProps>) => {
    setProps((current) => ({ ...current, ...next }));
    flush();
  };
  return { ...rendered, props: initialProps, update };
};

const valuePanel = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".whitespace-pre-wrap");

const sampleJwt =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

describe("NodeInspector", () => {
  it("prompts for a selection until a projection is available", () => {
    const record = recordOf('{"a":1}');
    const { container, update } = renderInspector();

    expect(screen.getByText("Select a node in the tree")).toBeInTheDocument();
    expect(valuePanel(container)).toBeNull();

    update({ projection: projectionFor(record, "$.missing", "missing") });
    expect(screen.getByText("Select a node in the tree")).toBeInTheDocument();
    expect(valuePanel(container)).toBeNull();
  });

  it("shows the selected key, path, and pretty-printed value", async () => {
    const user = userEvent.setup();
    const record = recordOf('{"a":{"b":1}}');
    const { container, props } = renderInspector({
      projection: projectionFor(record, "$.a", "a"),
    });

    expect(screen.getByText("a")).toBeInTheDocument();
    expect(screen.getByText("$.a")).toBeInTheDocument();
    expect(valuePanel(container)).toHaveTextContent('{ "b": 1 }');

    await user.click(screen.getByRole("button", { name: "Copy value" }));
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(props.onCopyValue).toHaveBeenCalledOnce();
    expect(props.onCopyPath).toHaveBeenCalledOnce();
  });

  it("shows an unsafe number without rounding it", () => {
    const record = recordOf('{"large":9007199254740993}');
    const { container } = renderInspector({
      projection: projectionFor(record, "$.large", "large"),
    });

    expect(valuePanel(container)).toHaveTextContent("9007199254740993");
  });

  it("clips an oversized preview while keeping an eligible copy enabled", () => {
    const record = recordOf(JSON.stringify({ big: "x".repeat(inspectorCharLimit + 5_000) }));
    const { container } = renderInspector({
      projection: projectionFor(record, "$.big", "big"),
    });

    expect(valuePanel(container)?.textContent).toHaveLength(inspectorCharLimit);
    expect(screen.getByText("Value truncated for preview")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy value" })).toBeEnabled();
  });

  it("disables copy for a node above the traversal budget", async () => {
    const user = userEvent.setup();
    const list = Array.from({ length: inspectorNodeLimit + 1 }, (_, index) => index);
    const record = recordOf(JSON.stringify({ list }));
    const onCopyValue = vi.fn();
    renderInspector({
      projection: projectionFor(record, "$.list", "list"),
      onCopyValue,
    });

    expect(screen.getByText("This value is too large to preview")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Copy value" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onCopyValue).not.toHaveBeenCalled();
  });

  it("disables copy while a Preview Record is loading", async () => {
    const user = userEvent.setup();
    const record = parsePreviewJsonlRecordLine('{"a":1}', 1);
    const onCopyValue = vi.fn();
    renderInspector({
      projection: projectionFor(record, "$.a", "a"),
      onCopyValue,
    });

    expect(screen.getByText("Loading value…")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Copy value" });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onCopyValue).not.toHaveBeenCalled();
  });

  it("shows the copy-blocked state separately from preview truncation", () => {
    const record = recordOf('{"a":1}');
    const selection = selectionFor(record, "$.a", "a");
    renderInspector({
      projection: {
        kind: "value",
        selection,
        node: { kind: "number", value: 1, rawValue: "1" },
        text: "1",
        truncated: false,
        copy: { kind: "blocked" },
      },
    });

    expect(screen.getByText("This value is too large to copy")).toBeInTheDocument();
    expect(screen.queryByText("Value truncated for preview")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy value" })).toBeDisabled();
  });

  it("shows a decoded JWT as unverified next to the unchanged raw value", () => {
    const record = recordOf(JSON.stringify({ token: sampleJwt }));
    const { container } = renderInspector({
      projection: projectionFor(record, "$.token", "token"),
    });

    const section = screen.getByRole("region", { name: "Decoded JWT" });
    expect(within(section).getByText("Signature not verified")).toBeInTheDocument();
    expect(section).toHaveTextContent('Header{ "alg": "HS256", "typ": "JWT" }');
    expect(section).toHaveTextContent('"name": "John Doe", "iat": 1516239022');
    expect(valuePanel(container)).toHaveTextContent(`"${sampleJwt}"`);
  });

  it("shows local and UTC times for an epoch number", () => {
    const record = recordOf('{"iat":1700000000}');
    renderInspector({ projection: projectionFor(record, "$.iat", "iat") });

    const section = screen.getByRole("region", { name: "Decoded timestamp" });
    expect(within(section).getByText("Unix seconds")).toBeInTheDocument();
    expect(within(section).getByText(/^Local time \(.+\)$/)).toBeInTheDocument();
    expect(within(section).getByText("2023-11-14T22:13:20Z")).toBeInTheDocument();
  });

  it.each([
    ["an ordinary number", '{"n":42}', "$.n", "n"],
    ["an ordinary string", '{"s":"hello"}', "$.s", "s"],
    ["a numeric string", '{"id":"1700000000"}', "$.id", "id"],
    ["an object holding a timestamp", '{"o":{"iat":1700000000}}', "$.o", "o"],
  ])("shows no decoded view for %s", (_name, source, pathText, rawKey) => {
    renderInspector({ projection: projectionFor(recordOf(source), pathText, rawKey) });

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("offers to expand the record's stringified JSON", async () => {
    const user = userEvent.setup();
    const { props } = renderInspector({ hasNestedJson: true });

    expect(screen.getByText("This record contains stringified JSON")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(props.onExpandNested).toHaveBeenCalledOnce();
  });
});
