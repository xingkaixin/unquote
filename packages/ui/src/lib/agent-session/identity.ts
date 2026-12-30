import type {
  AgentCanonicalSelection,
  AgentConversationItem,
  AgentSession,
  AgentTimelineEvent,
} from "./session-types";
import type { AgentSessionIntegrityIssue } from "./model-types";

const EMPTY_CONVERSATION_ITEMS: readonly AgentConversationItem[] = Object.freeze([]);

export interface CanonicalAgentEvent {
  event: AgentTimelineEvent;
  conversationItems: readonly AgentConversationItem[];
  conversationItemById: ReadonlyMap<string, AgentConversationItem> | undefined;
}

export interface CanonicalAgentSession {
  events: readonly CanonicalAgentEvent[];
  integrityIssues: readonly AgentSessionIntegrityIssue[];
}

export const agentSelectionKey = (selection: AgentCanonicalSelection) =>
  selection.kind === "record"
    ? `record:${selection.recordId}`
    : `${selection.kind}:${selection.recordId.length}:${selection.recordId}:${selection.id}`;

export const findCanonicalConversationItem = (
  canonicalEvent: CanonicalAgentEvent,
  conversationItemId: string,
): AgentConversationItem | undefined => {
  const items = canonicalEvent.conversationItems;
  if (items.length === 0) {
    return undefined;
  }
  if (items.length === 1) {
    const only = items[0]!;
    return only.id === conversationItemId ? only : undefined;
  }
  return canonicalEvent.conversationItemById?.get(conversationItemId);
};

export const canonicalizeAgentSession = (session: AgentSession): CanonicalAgentSession => {
  const events: CanonicalAgentEvent[] = [];
  const integrityIssues: AgentSessionIntegrityIssue[] = [];
  const eventIds = new Set<string>();
  const recordIds = new Set<string>();
  const conversationIds = new Set<string>();

  for (const event of session.events) {
    if (eventIds.has(event.id)) {
      integrityIssues.push({ kind: "duplicate-event-id", id: event.id });
      continue;
    }
    if (recordIds.has(event.recordId)) {
      integrityIssues.push({ kind: "duplicate-record-id", recordId: event.recordId });
      continue;
    }

    eventIds.add(event.id);
    recordIds.add(event.recordId);

    const sourceItems = event.conversationItems;
    if (sourceItems.length === 0) {
      events.push({
        event,
        conversationItems: EMPTY_CONVERSATION_ITEMS,
        conversationItemById: undefined,
      });
      continue;
    }

    if (sourceItems.length === 1) {
      const only = sourceItems[0]!;
      if (conversationIds.has(only.id)) {
        integrityIssues.push({ kind: "duplicate-conversation-id", id: only.id });
        events.push({
          event,
          conversationItems: EMPTY_CONVERSATION_ITEMS,
          conversationItemById: undefined,
        });
      } else {
        conversationIds.add(only.id);
        events.push({
          event,
          conversationItems: [only],
          conversationItemById: undefined,
        });
      }
      continue;
    }

    const conversationItems: AgentConversationItem[] = [];
    for (const item of sourceItems) {
      if (conversationIds.has(item.id)) {
        integrityIssues.push({ kind: "duplicate-conversation-id", id: item.id });
        continue;
      }
      conversationIds.add(item.id);
      conversationItems.push(item);
    }

    let conversationItemById: Map<string, AgentConversationItem> | undefined;
    if (conversationItems.length > 1) {
      conversationItemById = new Map();
      for (const item of conversationItems) {
        conversationItemById.set(item.id, item);
      }
    }

    events.push({
      event,
      conversationItems:
        conversationItems.length === 0 ? EMPTY_CONVERSATION_ITEMS : conversationItems,
      conversationItemById,
    });
  }

  return { events, integrityIssues };
};
