import { describe, expect, it, vi } from "vitest";
import { parseJsonlRecordLine } from "@unquote/core";
import { compareJsonNodes, formatDiffInput, parseIgnoredPaths } from "../src/lib/json-diff";

const node = (text: string) => {
  const record = parseJsonlRecordLine(text, 1);
  if (record.status !== "full") throw new Error("fixture");
  return record.node;
};

describe("structured JSON comparison", () => {
  it("ignores key order and compares inside stringified objects", async () => {
    expect(await compareJsonNodes(node('{"b":2,"a":1}'), node('{"a":1,"b":2}'))).toEqual([]);
    const changes = await compareJsonNodes(
      node(JSON.stringify({ body: JSON.stringify({ id: 1 }) })),
      node('{"body":{"id":2}}'),
    );
    expect(changes).toEqual([
      {
        path: "$.body.id",
        kind: "changed",
        before: { text: "1", truncated: false },
        after: { text: "2", truncated: false },
      },
    ]);
  });
  it("preserves numeric spelling, large integers, missing values and types", async () => {
    const changes = await compareJsonNodes(
      node('{"id":9007199254740992,"n":1.0,"gone":null}'),
      node('{"id":9007199254740993,"n":"one","added":null}'),
    );
    expect(changes.map(({ path, kind }) => [path, kind])).toEqual([
      ["$.id", "changed"],
      ["$.n", "type"],
      ["$.gone", "removed"],
      ["$.added", "added"],
    ]);
    expect(changes[0]?.after.text).toBe("9007199254740993");
    expect(changes[1]?.before.text).toBe("1.0");
  });
  it("compares arrays by position and ignores only exact path subtrees", async () => {
    expect(
      (await compareJsonNodes(node("[1,2]"), node("[0,1,2]"))).map(({ kind }) => kind),
    ).toEqual(["changed", "changed", "added"]);
    expect(
      (
        await compareJsonNodes(
          node('{"a":{"x":1},"ab":1}'),
          node('{"a":{"x":2},"ab":2}'),
          parseIgnoredPaths(".a"),
        )
      ).map(({ path }) => path),
    ).toEqual(["$.ab"]);
    expect(() => parseIgnoredPaths("timestamp")).toThrow();
  });
  it("handles unusual own keys and refuses incomplete or over-budget comparisons", async () => {
    expect(
      (
        await compareJsonNodes(node('{"__proto__":1,"a.b":1}'), node('{"__proto__":2,"a.b":2}'))
      ).map(({ path }) => path),
    ).toEqual(["$.__proto__", '$["a.b"]']);
    expect(() => formatDiffInput(node(JSON.stringify("x".repeat(600_000))))).toThrow(RangeError);
    await expect(
      compareJsonNodes({ kind: "object", preview: true, childCount: 1 }, node("{}")),
    ).rejects.toThrow(RangeError);
    const controller = new AbortController();
    controller.abort();
    await expect(compareJsonNodes(node("{}"), node("{}"), [], controller.signal)).rejects.toThrow();
  });
});

it("shows the first differing part of long scalar values instead of identical prefixes", async () => {
  const prefix = "x".repeat(1200);
  const [change] = await compareJsonNodes(
    node(JSON.stringify(prefix + "A")),
    node(JSON.stringify(prefix + "B")),
  );
  expect(change?.before.text).toContain('A"');
  expect(change?.after.text).toContain('B"');
  expect(change?.before.truncated).toBe(true);
  expect(change?.after.truncated).toBe(true);
  expect(change?.before.text.length).toBeLessThanOrEqual(1002);
});

it("keeps Unicode intact in excerpts and shows differences after escaped content", async () => {
  const prefix = "😀\n".repeat(400);
  const [change] = await compareJsonNodes(
    node(JSON.stringify(prefix + "😀" + prefix)),
    node(JSON.stringify(prefix + "😁" + prefix)),
  );
  expect(change?.before.text).toContain("😀");
  expect(change?.after.text).toContain("😁");
  expect(() => encodeURI(change!.before.text)).not.toThrow();
  expect(() => encodeURI(change!.after.text)).not.toThrow();
  expect(change?.before.text.length).toBeLessThanOrEqual(1002);
});

it("marks truncated added, removed and type-changed values explicitly", async () => {
  const value = "x".repeat(1200);
  const changes = await compareJsonNodes(
    node(JSON.stringify({ removed: value, type: value })),
    node(JSON.stringify({ added: value, type: 1 })),
  );
  expect(changes.find((change) => change.kind === "added")?.after.truncated).toBe(true);
  expect(changes.find((change) => change.kind === "removed")?.before.truncated).toBe(true);
  expect(changes.find((change) => change.kind === "type")?.before.truncated).toBe(true);
  expect(changes.find((change) => change.kind === "type")?.after).toEqual({
    text: "1",
    truncated: false,
  });
});

it("handles nested ignored array paths, number lexeme spelling differences, and mid-run abort", async () => {
  const before = node('{"n":1,"z":-0,"same":1.0,"items":[{"a":1,"skip":1},{"a":2,"skip":2}]}');
  const after = node('{"n":1.0,"z":0,"same":1.0,"items":[{"a":1,"skip":9},{"a":3,"skip":9}]}');
  const ignored = parseIgnoredPaths("$.items[0].skip\n$.items[1].skip");
  const changes = await compareJsonNodes(before, after, ignored);
  expect(changes).toEqual([
    {
      path: "$.n",
      kind: "changed",
      before: { text: "1", truncated: false },
      after: { text: "1.0", truncated: false },
    },
    {
      path: "$.z",
      kind: "changed",
      before: { text: "-0", truncated: false },
      after: { text: "0", truncated: false },
    },
    {
      path: "$.items[1].a",
      kind: "changed",
      before: { text: "2", truncated: false },
      after: { text: "3", truncated: false },
    },
  ]);

  expect(await compareJsonNodes(before, after, parseIgnoredPaths("$"))).toEqual([]);

  const controller = new AbortController();
  const large = node(JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ i, v: i }))));
  const largeAfter = node(
    JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ i, v: i + 1 }))),
  );
  let ticks = 0;
  const origNow = performance.now.bind(performance);
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => {
    ticks += 1;
    if (ticks === 3) controller.abort();
    return origNow() + ticks * 20;
  });
  try {
    await expect(compareJsonNodes(large, largeAfter, [], controller.signal)).rejects.toThrow();
  } finally {
    nowSpy.mockRestore();
  }

  const boolAndNull = await compareJsonNodes(
    node('{"flag":true,"same":true,"n":null,"big":"' + "a".repeat(90_000) + '"}'),
    node('{"flag":false,"same":true,"n":null,"big":"' + "a".repeat(90_000) + '"}'),
  );
  expect(boolAndNull).toEqual([
    {
      path: "$.flag",
      kind: "changed",
      before: { text: "true", truncated: false },
      after: { text: "false", truncated: false },
    },
  ]);

  const rawlessNum = await compareJsonNodes(
    { kind: "number", value: Number.POSITIVE_INFINITY },
    { kind: "number", value: 1 },
  );
  expect(rawlessNum).toEqual([
    {
      path: "$",
      kind: "changed",
      before: { text: "null", truncated: false },
      after: { text: "1", truncated: false },
    },
  ]);

  const hugeNumBefore = `1${"0".repeat(1200)}`;
  const hugeNumAfter = `2${"0".repeat(1200)}`;
  const hugeNumDiff = await compareJsonNodes(node(hugeNumBefore), node(hugeNumAfter));
  expect(hugeNumDiff[0]?.before.truncated).toBe(true);
  expect(hugeNumDiff[0]?.after.truncated).toBe(true);
});
