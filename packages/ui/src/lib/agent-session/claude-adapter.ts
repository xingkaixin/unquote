import { truncateAtCodePointBoundary } from "@unquote/core";
import type { AgentAdapterBuilder, AgentSessionAdapter } from "./adapter-types";
import type {
  AgentContentBlock,
  AgentConversationItem,
  AgentConversationRole,
  AgentEventCategory,
  AgentTimelineEvent,
  AgentSessionEvidence,
  AgentSessionReportedTotals,
  AgentTrajectoryStatus,
  AgentTrajectoryTokenUsage,
} from "./session-types";
import {
  formatAgentBlockValue,
  truncateBlockText,
  truncatePreview,
  truncatePreviewSegments,
} from "./agent-value-format";
import {
  attachConversationItem,
  buildSession,
  createBaseEvent,
  getBoolean,
  getString,
  isRecord,
  parseTimestamp,
  readTokenCount,
} from "./shared";

const claudeMetaTypes = new Set([
  "mode",
  "permission-mode",
  "file-history-snapshot",
  "file-history-delta",
  "attachment",
  "ai-title",
  "custom-title",
  "agent-name",
  "last-prompt",
  "queue-operation",
  "system",
  "pr-link",
  "cost-state",
  "atis-latch",
  "api-request",
  "api-request-blob",
  "api-request-shape",
  "frame-link",
  "artifact-comment-monitor",
  "artifact-autoreact-ledger",
  "worktree-state",
  "relocated",
  "dev-mods",
  "bridge-session",
]);

// Older Claude Code transcripts name the subagent tool "Task".
const claudeSubagentToolNames = new Set(["Agent", "Task"]);

const claudeNotificationStatuses = new Map<string, AgentTrajectoryStatus>([
  ["completed", "completed"],
  ["failed", "failed"],
  ["killed", "aborted"],
  ["stopped", "aborted"],
]);

type ClaudeContentBlock =
  | Extract<AgentContentBlock, { type: "text" | "thinking" }>
  | {
      type: "tool_use";
      text: string;
      sourcePaths: readonly string[];
      toolName: string;
      callId: string;
    }
  | {
      type: "tool_result";
      text: string;
      sourcePaths: readonly string[];
      status: "completed" | "failed";
      callId?: string;
    };

const claudeContentPath = (index: number, field: string) => `$.message.content[${index}].${field}`;

const claudeOptionalContentPaths = (part: Record<string, unknown>, index: number, field: string) =>
  Object.prototype.hasOwnProperty.call(part, field) ? [claudeContentPath(index, field)] : [];

/**
 * The single normalization pass for a record's message content. The label,
 * preview, category, and conversation items are all derived from this result,
 * so the raw record is never re-read per consumer.
 */
const extractClaudeContentBlocks = (record: Record<string, unknown>): ClaudeContentBlock[] => {
  if (!isRecord(record.message)) {
    return [];
  }

  const content = record.message.content;
  if (typeof content === "string") {
    return content
      ? [{ type: "text", text: truncateBlockText(content), sourcePaths: ["$.message.content"] }]
      : [];
  }
  if (!Array.isArray(content)) {
    return [];
  }

  const blocks: ClaudeContentBlock[] = [];
  content.forEach((part, index) => {
    if (!isRecord(part)) {
      return;
    }

    if (part.type === "text" && typeof part.text === "string") {
      blocks.push({
        type: "text",
        text: truncateBlockText(part.text),
        sourcePaths: [claudeContentPath(index, "text")],
      });
    } else if (part.type === "thinking" && typeof part.thinking === "string") {
      blocks.push({
        type: "thinking",
        text: truncateBlockText(part.thinking),
        sourcePaths: [claudeContentPath(index, "thinking")],
      });
    } else if (
      part.type === "tool_use" &&
      typeof part.name === "string" &&
      typeof part.id === "string"
    ) {
      blocks.push({
        type: "tool_use",
        text: formatAgentBlockValue(part.input ?? {}),
        sourcePaths: claudeOptionalContentPaths(part, index, "input"),
        toolName: part.name,
        callId: part.id,
      });
    } else if (part.type === "tool_result") {
      // Parallel tool calls answer with one tool_result block per call, so each
      // block keeps its own id, status, and text rather than being merged.
      blocks.push({
        type: "tool_result",
        text: formatAgentBlockValue(part.content),
        sourcePaths: claudeOptionalContentPaths(part, index, "content"),
        status: part.is_error === true ? "failed" : "completed",
        ...(typeof part.tool_use_id === "string" ? { callId: part.tool_use_id } : {}),
      });
    }
  });
  return blocks;
};

const claudeBlockRole = (
  block: ClaudeContentBlock,
  textRole: AgentConversationRole,
): AgentConversationRole => {
  switch (block.type) {
    case "thinking":
      return "thinking";
    case "tool_use":
      return "tool_call";
    case "tool_result":
      return "tool_result";
    case "text":
      return textRole;
  }
};

const claudeBlockLabel = (block: ClaudeContentBlock) => {
  switch (block.type) {
    case "tool_use":
      return `tool_use ${block.toolName}`;
    case "thinking":
      return "thinking";
    case "tool_result":
      return block.callId
        ? `tool_result ${truncateAtCodePointBoundary(block.callId, 12)}`
        : "tool_result";
    case "text":
      return "text";
  }
};

const claudeBlocksLabel = (blocks: ClaudeContentBlock[], fallback: string) => {
  if (blocks.length === 1) {
    return claudeBlockLabel(blocks[0]!);
  }
  return blocks.length > 1 ? `${fallback} (${blocks.length} blocks)` : fallback;
};

const attachBlockItems = (
  event: AgentTimelineEvent,
  blocks: ClaudeContentBlock[],
  textRole: AgentConversationRole,
) => {
  const items: AgentConversationItem[] = [];
  const attach = (item: AgentConversationItem) => {
    attachConversationItem(event, item);
    items.push(item);
  };

  if (blocks.length === 0) {
    attach({
      id: `conv-${event.lineNumber}-${textRole}`,
      role: textRole,
    });
    return items;
  }

  blocks.forEach((block, blockIndex) => {
    attach({
      id: `conv-${event.lineNumber}-block-${blockIndex}`,
      role: claudeBlockRole(block, textRole),
      block: {
        type: block.type,
        text: block.text,
        ...(block.sourcePaths ? { sourcePaths: block.sourcePaths } : {}),
      },
    });
  });

  return items;
};

const claudeBlockPreview = (block: ClaudeContentBlock) => {
  if (block.type === "tool_use") {
    return truncatePreviewSegments([block.toolName, ": ", block.text]);
  }
  return truncatePreview(block.text);
};

const claudeCategory = (type: string, isToolResultTurn: boolean): AgentEventCategory => {
  if (type === "user") {
    return isToolResultTurn ? "tool" : "user";
  }
  if (type === "assistant") {
    return "assistant";
  }
  if (claudeMetaTypes.has(type)) {
    return "meta";
  }
  return "unknown";
};

const claudeLabel = (type: string, blocks: ClaudeContentBlock[], isToolResultTurn: boolean) => {
  if (type === "user") {
    return isToolResultTurn ? claudeBlocksLabel(blocks, "tool_result") : "user";
  }

  if (type === "assistant") {
    return claudeBlocksLabel(blocks, "assistant");
  }

  return type;
};

const claudePreview = (
  type: string,
  record: Record<string, unknown>,
  blocks: ClaudeContentBlock[],
) => {
  if (type === "user") {
    if (blocks.length === 0) {
      return "";
    }
    if (blocks.length === 1) {
      return truncatePreview(blocks[0]!.text);
    }
    const texts: string[] = [];
    for (const block of blocks) {
      if (block.text) {
        texts.push(block.text);
      }
    }
    return truncatePreviewSegments(texts, true);
  }

  if (type === "assistant") {
    return blocks.length > 0 ? claudeBlockPreview(blocks[0]!) : "";
  }

  if (type === "system" && typeof record.content === "string") {
    return truncatePreview(record.content);
  }

  if (type === "system" && getString(record, "subtype") === "api_error" && isRecord(record.error)) {
    const message = getString(record.error, "message") ?? getString(record.error, "formatted");
    return message ? truncatePreview(message) : "";
  }

  return "";
};

const parseClaudeUsage = (
  record: Record<string, unknown>,
): AgentTrajectoryTokenUsage | undefined => {
  const message = record.message;
  if (!isRecord(message)) {
    return undefined;
  }

  const rawUsage = message.usage;
  if (!isRecord(rawUsage)) {
    return undefined;
  }

  const inputTokens = readTokenCount(rawUsage, "input_tokens");
  const outputTokens = readTokenCount(rawUsage, "output_tokens");
  const cacheCreationInputTokens = readTokenCount(rawUsage, "cache_creation_input_tokens");
  const cacheReadInputTokens = readTokenCount(rawUsage, "cache_read_input_tokens");
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    cacheCreationInputTokens === undefined &&
    cacheReadInputTokens === undefined
  ) {
    return undefined;
  }

  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(cacheCreationInputTokens === undefined ? {} : { cacheCreationInputTokens }),
    ...(cacheReadInputTokens === undefined ? {} : { cacheReadInputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
};

const claudeBlockEvidence = (
  blocks: ClaudeContentBlock[],
  items: AgentConversationItem[],
  turnId: string | undefined,
  usage: AgentTrajectoryTokenUsage | undefined,
): AgentSessionEvidence[] => {
  const evidence: AgentSessionEvidence[] = [];
  const turn = turnId ? { turnId } : {};

  for (const [index, item] of items.entries()) {
    const block = blocks[index];
    if (!block || block.type === "text") {
      const role =
        item.role === "user" || item.role === "assistant" || item.role === "system"
          ? item.role
          : undefined;
      if (role) {
        evidence.push({
          kind: "model-output",
          role,
          conversationItemId: item.id,
          ...turn,
        });
      }
      continue;
    }

    if (block.type === "thinking") {
      evidence.push({
        kind: "model-output",
        role: "reasoning",
        conversationItemId: item.id,
        ...turn,
      });
      continue;
    }

    if (block.type === "tool_use") {
      evidence.push({
        kind: "tool-lifecycle",
        phase: "call",
        toolName: block.toolName,
        conversationItemId: item.id,
        callId: block.callId,
        ...turn,
      });
      continue;
    }

    evidence.push({
      kind: "tool-lifecycle",
      phase: "result",
      status: block.status,
      conversationItemId: item.id,
      ...(block.callId ? { callId: block.callId } : {}),
      ...turn,
    });
  }

  if (usage) {
    evidence.push({ kind: "token-usage", usage, ...turn });
  }
  return evidence;
};

// Background tasks, including subagents, report their end in a later prompt
// made of <task-notification> markup. Claude Code stores it as a user record,
// but the harness wrote it.
const claudeTaskNotification = (record: Record<string, unknown>) => {
  const content = isRecord(record.message) ? record.message.content : undefined;
  return typeof content === "string" && content.startsWith("<task-notification>")
    ? content
    : undefined;
};

const readNonNegativeNumber = (record: Record<string, unknown>, key: string) => {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
};

const claudeApiErrorEvidence = (
  record: Record<string, unknown>,
  turnId: string | undefined,
): AgentSessionEvidence => {
  const retryAttempt = readNonNegativeNumber(record, "retryAttempt");
  const maxRetries = readNonNegativeNumber(record, "maxRetries");
  const retryInMs = readNonNegativeNumber(record, "retryInMs");
  return {
    kind: "api-error",
    ...(retryAttempt === undefined ? {} : { retryAttempt }),
    ...(maxRetries === undefined ? {} : { maxRetries }),
    ...(retryInMs === undefined ? {} : { retryInMs }),
    ...(turnId === undefined ? {} : { turnId }),
  };
};

const parseClaudeCostState = (
  record: Record<string, unknown>,
): AgentSessionReportedTotals | undefined => {
  const costUSD = readNonNegativeNumber(record, "totalCostUSD");
  const apiDurationMs = readNonNegativeNumber(record, "totalAPIDuration");
  const toolDurationMs = readNonNegativeNumber(record, "totalToolDuration");
  const linesAdded = readNonNegativeNumber(record, "totalLinesAdded");
  const linesRemoved = readNonNegativeNumber(record, "totalLinesRemoved");
  const totals: AgentSessionReportedTotals = {
    ...(costUSD === undefined ? {} : { costUSD }),
    ...(getBoolean(record, "hasUnknownModelCost") ? { hasUnknownModelCost: true } : {}),
    ...(apiDurationMs === undefined ? {} : { apiDurationMs }),
    ...(toolDurationMs === undefined ? {} : { toolDurationMs }),
    ...(linesAdded === undefined ? {} : { linesAdded }),
    ...(linesRemoved === undefined ? {} : { linesRemoved }),
  };
  return Object.keys(totals).length > 0 ? totals : undefined;
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Validate the external Claude model field before producing a model label.
const parseClaudeModel = (raw: unknown) => {
  if (!isRecord(raw) || !isRecord(raw.message)) {
    return undefined;
  }
  return getString(raw.message, "model");
};

interface ClaudeTurnState {
  index: number;
  turnId?: string;
  closed: boolean;
  lastTimestamp?: number;
}

const createClaudeBuilder = (fileName?: string): AgentAdapterBuilder => {
  const events: AgentTimelineEvent[] = [];
  const seenUsageRequestIds = new Set<string>();
  const subagentCallIds = new Set<string>();
  const subagentIds = new Set<string>();
  let currentTurn: ClaudeTurnState | undefined;
  let turnCount = 0;
  let sessionId: string | undefined;
  let model: string | undefined;
  let cwd: string | undefined;
  let version: string | undefined;
  let customTitle: string | undefined;
  let aiTitle: string | undefined;
  let reportedTotals: AgentSessionReportedTotals | undefined;

  const startPromptTurn = (turnId: string | undefined) => {
    if (turnId !== undefined && currentTurn?.turnId === turnId) {
      return;
    }
    turnCount += 1;
    currentTurn = {
      index: turnCount,
      closed: false,
      ...(turnId === undefined ? {} : { turnId }),
    };
  };

  // A new prompt proves the previous turn ended; close it at its own last
  // known moment rather than the idle gap before this prompt.
  const promptTurnLifecycle = (promptId: string | undefined): AgentSessionEvidence[] => {
    const previous = currentTurn;
    startPromptTurn(promptId);
    if (currentTurn === previous) {
      return [];
    }

    const lifecycle: AgentSessionEvidence[] = [];
    if (previous && !previous.closed && previous.lastTimestamp !== undefined) {
      lifecycle.push({
        kind: "turn-lifecycle",
        phase: "complete",
        ...(previous.turnId === undefined
          ? { turnIndex: previous.index }
          : { turnId: previous.turnId }),
        timestamp: previous.lastTimestamp,
      });
    }
    lifecycle.push({
      kind: "turn-lifecycle",
      phase: "start",
      ...(currentTurn?.turnId === undefined ? {} : { turnId: currentTurn.turnId }),
    });
    return lifecycle;
  };

  const closeCurrentTurn = (durationMs?: number): AgentSessionEvidence[] => {
    if (!currentTurn) {
      return [];
    }
    currentTurn.closed = true;
    return [
      {
        kind: "turn-lifecycle",
        phase: "complete",
        ...(currentTurn.turnId === undefined ? {} : { turnId: currentTurn.turnId }),
        ...(durationMs === undefined ? {} : { durationMs }),
      },
    ];
  };

  const subagentEvidence = (
    record: Record<string, unknown>,
    blocks: ClaudeContentBlock[],
    notification: string | undefined,
    turnId: string | undefined,
  ): AgentSessionEvidence[] => {
    const turn = turnId ? { turnId } : {};
    if (notification !== undefined) {
      const taskId = /<task-id>([^<]+)<\/task-id>/.exec(notification)?.[1];
      const taskStatus = /<status>([^<]+)<\/status>/.exec(notification)?.[1];
      const status =
        taskId && taskStatus && subagentIds.has(taskId)
          ? claudeNotificationStatuses.get(taskStatus)
          : undefined;
      return status ? [{ kind: "subagent-activity", status, ...turn }] : [];
    }

    const result = isRecord(record.toolUseResult) ? record.toolUseResult : undefined;
    const agentId = result ? getString(result, "agentId") : undefined;
    if (agentId) {
      subagentIds.add(agentId);
    }
    const launchedInBackground =
      result !== undefined && getString(result, "status") === "async_launched";

    const evidence: AgentSessionEvidence[] = [];
    for (const block of blocks) {
      if (block.type === "tool_use" && claudeSubagentToolNames.has(block.toolName)) {
        subagentCallIds.add(block.callId);
        evidence.push({ kind: "subagent-activity", status: "running", ...turn });
      } else if (
        block.type === "tool_result" &&
        !launchedInBackground &&
        (agentId !== undefined || (block.callId !== undefined && subagentCallIds.has(block.callId)))
      ) {
        evidence.push({ kind: "subagent-activity", status: block.status, ...turn });
      }
    }
    return evidence;
  };

  return {
    push(line) {
      if (!isRecord(line.data)) {
        return;
      }

      const record = line.data;
      const type = getString(record, "type") ?? "unknown";
      sessionId ??= getString(record, "sessionId");
      cwd ??= getString(record, "cwd");
      version ??= getString(record, "version");
      // Title and cost records repeat as the session evolves; the last one is current.
      if (type === "custom-title") {
        customTitle = getString(record, "customTitle") ?? customTitle;
      } else if (type === "ai-title") {
        aiTitle = getString(record, "aiTitle") ?? aiTitle;
      } else if (type === "cost-state") {
        reportedTotals = parseClaudeCostState(record) ?? reportedTotals;
      }

      const blocks = extractClaudeContentBlocks(record);
      const isToolResultTurn =
        type === "user" && blocks.some((block) => block.type === "tool_result");
      const notification = type === "user" ? claudeTaskNotification(record) : undefined;
      const isMeta = getBoolean(record, "isMeta");
      const timestamp = parseTimestamp(record.timestamp);

      let leadingLifecycle: AgentSessionEvidence[] = [];
      if (type === "user" && !isToolResultTurn && notification === undefined && !isMeta) {
        leadingLifecycle = promptTurnLifecycle(getString(record, "promptId"));
      }
      if (currentTurn && timestamp !== undefined) {
        if (currentTurn.lastTimestamp === undefined || timestamp > currentTurn.lastTimestamp) {
          currentTurn.lastTimestamp = timestamp;
        }
      }
      // Records before the first user prompt belong to no turn, so they carry
      // no number rather than a fabricated turn 0.
      const turnIndex = currentTurn?.index;
      const turnId = currentTurn?.turnId;

      const event = createBaseEvent(
        line,
        notification === undefined ? claudeCategory(type, isToolResultTurn) : "system",
        type,
        notification === undefined
          ? claudeLabel(type, blocks, isToolResultTurn)
          : "task-notification",
        claudePreview(type, record, blocks),
        {
          timestamp,
          timestampLabel: getString(record, "timestamp"),
          turnIndex,
        },
      );

      const usage = parseClaudeUsage(record);

      // One API response spans several records that repeat the same usage
      // object, so only the request's first record contributes to totals.
      let trajectoryUsage = usage;
      const requestId = getString(record, "requestId");
      if (trajectoryUsage && requestId) {
        if (seenUsageRequestIds.has(requestId)) {
          trajectoryUsage = undefined;
        } else {
          seenUsageRequestIds.add(requestId);
        }
      }

      let items: AgentConversationItem[] = [];
      if (type === "user") {
        if (isToolResultTurn || !isMeta) {
          items = attachBlockItems(event, blocks, notification === undefined ? "user" : "system");
        }
      } else if (type === "assistant") {
        model = parseClaudeModel(record) ?? model;
        items = attachBlockItems(event, blocks, "assistant");
      }

      if (type === "user" || type === "assistant") {
        const stopReason = isRecord(record.message)
          ? getString(record.message, "stop_reason")
          : undefined;
        const trailingLifecycle =
          type === "assistant" && stopReason === "end_turn" ? closeCurrentTurn() : [];
        const evidence = [
          ...leadingLifecycle,
          ...claudeBlockEvidence(blocks, items, turnId, trajectoryUsage),
          ...subagentEvidence(record, blocks, notification, turnId),
          ...trailingLifecycle,
        ];
        if (evidence.length > 0) {
          event.sessionEvidence = evidence;
        }
      } else if (type === "system") {
        const subtype = getString(record, "subtype");
        if (subtype === "turn_duration" && currentTurn) {
          event.sessionEvidence = closeCurrentTurn(readNonNegativeNumber(record, "durationMs"));
        } else if (subtype === "compact_boundary") {
          event.sessionEvidence = [
            { kind: "compaction", ...(turnId === undefined ? {} : { turnId }) },
          ];
        } else if (subtype === "api_error") {
          event.sessionEvidence = [claudeApiErrorEvidence(record, turnId)];
        }
      }

      events.push(event);
    },
    finish(parseWarnings) {
      // A title the user chose outranks the generated one, whichever came last.
      const title = customTitle ?? aiTitle;
      return buildSession(
        {
          fileType: "Claude Code",
          ...(fileName ? { fileName } : {}),
          meta: {
            ...(sessionId ? { sessionId } : {}),
            ...(title ? { title } : {}),
            ...(model ? { model } : {}),
            ...(cwd ? { cwd } : {}),
            ...(version ? { version } : {}),
            ...(reportedTotals ? { reportedTotals } : {}),
          },
          events,
        },
        parseWarnings,
      );
    },
  };
};

export const claudeTranscriptAdapter: AgentSessionAdapter = {
  detect(samples) {
    if (samples.length === 0) {
      return 0;
    }

    let transcriptHits = 0;
    let metaHits = 0;
    for (const sample of samples) {
      if (
        (sample.type === "user" || sample.type === "assistant") &&
        sample.hasUuid &&
        sample.hasObjectMessage
      ) {
        transcriptHits += 1;
      } else if (sample.type && claudeMetaTypes.has(sample.type) && sample.hasSessionId) {
        metaHits += 1;
      }
    }

    if (transcriptHits >= 2) {
      return Math.min(1, 0.65 + transcriptHits / Math.max(samples.length, 20));
    }
    if (transcriptHits === 1 && metaHits >= 1) {
      return 0.6;
    }
    return 0;
  },
  createBuilder: createClaudeBuilder,
};
