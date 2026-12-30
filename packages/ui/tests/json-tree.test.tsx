import { parseInput } from "@unquote/core";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonTree } from "../src/components/json-tree";
import { I18nProvider } from "../src/i18n/context";

const renderTree = (
  expandedStringifiedPaths: ReadonlySet<string> = new Set(),
  selectedPath: string | null = null,
) => {
  const record = parseInput('{"payload":"{\\"answer\\":42}","status":"ok"}').records[0]!;
  const onSelectNode = vi.fn();
  const onTogglePath = vi.fn();
  const [paths, setPaths] = createSignal(expandedStringifiedPaths);

  render(() => (
    <I18nProvider>
      <JsonTree
        record={record}
        expandedStringifiedPaths={paths()}
        searchMatches={[]}
        activeMatchPath={null}
        scrollIntent={null}
        selectedPath={selectedPath}
        actions={{
          togglePath: onTogglePath,
          copyRecord: vi.fn(),
          copyRawLine: vi.fn(),
          copyError: vi.fn(),
          selectNode: onSelectNode,
          requestFullRecord: vi.fn(),
        }}
      />
    </I18nProvider>
  ));

  return {
    onSelectNode,
    onTogglePath,
    record,
    setExpandedPaths: (nextPaths: ReadonlySet<string>) => {
      setPaths(nextPaths);
      flush();
    },
  };
};

afterEach(cleanup);

describe("JsonTree", () => {
  it("exposes rows as a single-tab-stop tree", () => {
    renderTree();

    expect(screen.getByRole("tree")).toBeInTheDocument();
    const items = screen.getAllByRole("treeitem");
    expect(items).toHaveLength(3);
    // The tree is its own scroll container; the benchmark targets it by name.
    expect(screen.getByRole("tree")).toHaveAttribute("data-tree-scroller");
    expect(screen.getByRole("tree")).toHaveAttribute("tabindex", "0");
    expect(items[0]).toHaveAttribute("tabindex", "-1");
    expect(items[1]).toHaveAttribute("tabindex", "-1");
    expect(items[1]).toHaveAttribute("aria-expanded", "false");
    expect(items[1]).toHaveAttribute("aria-level", "2");
  });

  it("moves focus with arrow keys and activates selection", () => {
    const { onSelectNode, record } = renderTree();
    const items = screen.getAllByRole("treeitem");

    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", items[1]!.id);

    fireEvent.keyDown(tree, { key: "Enter" });
    flush();
    expect(onSelectNode).toHaveBeenCalledWith(
      record,
      expect.objectContaining({ pathText: "$.payload" }),
    );
  });

  it("addresses rows by record id and path and marks only the selected one", () => {
    renderTree(new Set(), "$.status");

    expect(document.getElementById("record-1:$.status")).toHaveAttribute("aria-selected", "true");
    expect(document.getElementById("record-1:$.payload")).toHaveAttribute("aria-selected", "false");
  });

  it("scrolls the newly active row into view when not virtualized", () => {
    // tests/setup.ts stubs HTMLElement.prototype.scrollIntoView (jsdom has no
    // implementation); spy on that shared stub rather than Element.prototype,
    // which sits further up the chain and would never be reached.
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    renderTree();
    const items = screen.getAllByRole("treeitem");
    const tree = screen.getByRole("tree");

    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();

    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.instances[0]).toHaveAttribute("id", items[1]!.id);
  });

  it("expands the focused collapsed item with ArrowRight", () => {
    const { onTogglePath, record } = renderTree();
    const tree = screen.getByRole("tree");

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    flush();

    expect(onTogglePath).toHaveBeenNthCalledWith(1, record.id, "$.payload");
  });

  it("moves to a parent before collapsing it with ArrowLeft", () => {
    const { onTogglePath, record } = renderTree(new Set(["$.payload"]));
    const tree = screen.getByRole("tree");
    const items = screen.getAllByRole("treeitem");

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", items[1]!.id);

    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    flush();
    expect(onTogglePath).toHaveBeenCalledWith(record.id, "$.payload");
  });

  it("supports boundary navigation and Space selection", () => {
    const { onSelectNode, record } = renderTree();
    const tree = screen.getByRole("tree");
    const items = screen.getAllByRole("treeitem");

    fireEvent.keyDown(tree, { key: "End" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", items.at(-1)!.id);
    fireEvent.keyDown(tree, { key: "Home" });
    flush();
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", items[0]!.id);

    fireEvent.keyDown(tree, { key: " " });
    flush();
    expect(onSelectNode).toHaveBeenCalledWith(record, expect.objectContaining({ pathText: "$" }));
  });

  it("keeps navigation aligned after the row set changes", () => {
    const { setExpandedPaths, record } = renderTree();
    const tree = screen.getByRole("tree");

    fireEvent.keyDown(tree, { key: "End" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.status`);

    // Expanding inserts rows between the active row and the start of the list,
    // so a stale row-position lookup would land on the wrong row here.
    setExpandedPaths(new Set(["$.payload"]));
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    flush();

    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.payload.answer`);
  });

  it("falls back to a visible row when the active row disappears", () => {
    const { setExpandedPaths, record } = renderTree(new Set(["$.payload"]));
    const tree = screen.getByRole("tree");

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.payload.answer`);

    setExpandedPaths(new Set());
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$`);

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.payload`);
  });

  it("rails the unwrapped payload rather than the boundary row", () => {
    const { setExpandedPaths, record } = renderTree();
    const rail = "shadow-[inset_3px_0_0_var(--color-unquote)]";

    setExpandedPaths(new Set(["$.payload"]));

    expect(document.getElementById(`${record.id}:$.payload`)).not.toHaveClass(rail);
    expect(document.getElementById(`${record.id}:$.payload.answer`)).toHaveClass(rail);
    expect(document.getElementById(`${record.id}:$.status`)).not.toHaveClass(rail);
  });

  it("clicking the toggle affordance toggles the path instead of selecting it", () => {
    const { onTogglePath, onSelectNode, record } = renderTree();
    const items = screen.getAllByRole("treeitem");
    const toggle = items[1]!.querySelector("[data-tree-toggle]");

    expect(toggle).not.toBeNull();
    // Enlarged hit area (UQ-107): the toggle's ::before pseudo-element extends the
    // clickable region without changing the visible 15px square, but clicks on it
    // still resolve to this host span as event.target, so closest() keeps matching.
    expect(toggle).toHaveClass("before:-inset-[5px]");

    fireEvent.click(toggle!);

    expect(onTogglePath).toHaveBeenCalledWith(record.id, "$.payload");
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it("clicking elsewhere on a row still selects the node rather than toggling", () => {
    const { onTogglePath, onSelectNode, record } = renderTree();
    const items = screen.getAllByRole("treeitem");

    fireEvent.click(items[1]!);

    expect(onSelectNode).toHaveBeenCalledWith(
      record,
      expect.objectContaining({ pathText: "$.payload" }),
    );
    expect(onTogglePath).not.toHaveBeenCalled();
  });

  it("moves focus to the first child when pressing ArrowRight on an expanded container", () => {
    const { record } = renderTree(new Set(["$.payload"]));
    const tree = screen.getByRole("tree");

    fireEvent.keyDown(tree, { key: "ArrowRight" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.payload`);

    fireEvent.keyDown(tree, { key: "ArrowRight" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.payload.answer`);
  });

  it("syncs keyboard focus to a jumped path so ArrowDown continues from the jumped row", () => {
    const record = parseInput('{"first":1,"second":2,"third":3}').records[0]!;
    render(() => (
      <I18nProvider>
        <JsonTree
          record={record}
          expandedStringifiedPaths={new Set()}
          searchMatches={[]}
          activeMatchPath="$.second"
          scrollIntent={{ kind: "path", recordId: record.id, pathText: "$.second" }}
          selectedPath={null}
          actions={{
            togglePath: vi.fn(),
            copyRecord: vi.fn(),
            copyRawLine: vi.fn(),
            copyError: vi.fn(),
            selectNode: vi.fn(),
            requestFullRecord: vi.fn(),
          }}
        />
      </I18nProvider>
    ));

    const tree = screen.getByRole("tree");
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.second`);

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    flush();
    expect(tree).toHaveAttribute("aria-activedescendant", `${record.id}:$.third`);
  });

  it("highlights key, path, and value search matches across multi-level unquoted payloads", () => {
    const level2 = JSON.stringify({ leaf: "found" });
    const level1 = JSON.stringify({ inner: level2 });
    const record = parseInput(JSON.stringify({ payload: level1, other: "hit" })).records[0]!;
    const onSelectNode = vi.fn();
    render(() => (
      <I18nProvider>
        <JsonTree
          record={record}
          expandedStringifiedPaths={new Set(["$.payload", "$.payload.inner"])}
          searchMatches={[
            {
              recordId: record.id,
              pathText: "$.payload.inner.leaf",
              keyRanges: [{ start: 0, end: 4 }],
              valueRanges: [{ start: 1, end: 6 }],
              pathRanges: [],
              stringifiedPathChain: ["$.payload", "$.payload.inner"],
            },
            {
              recordId: record.id,
              pathText: "$.other",
              keyRanges: [],
              valueRanges: [],
              pathRanges: [{ start: 0, end: 7 }],
              stringifiedPathChain: [],
            },
          ]}
          activeMatchPath="$.payload.inner.leaf"
          scrollIntent={null}
          selectedPath="$.payload.inner"
          actions={{
            togglePath: vi.fn(),
            copyRecord: vi.fn(),
            copyRawLine: vi.fn(),
            copyError: vi.fn(),
            selectNode: onSelectNode,
            requestFullRecord: vi.fn(),
          }}
        />
      </I18nProvider>
    ));

    expect(screen.getByText("L1")).toBeInTheDocument();
    expect(screen.getByText("L2")).toBeInTheDocument();
    expect(screen.getAllByText("leaf").length).toBeGreaterThan(0);
    expect(screen.getAllByText("other").length).toBeGreaterThan(0);

    const closingRow = screen.getAllByRole("presentation").find((el) => el.textContent === "}");
    if (closingRow) {
      fireEvent.click(closingRow);
    }
    expect(onSelectNode).not.toHaveBeenCalled();
  });
});
