export const claimSelectionHandoffMessageType = "unquote:claim-selection-handoff";

export const handoffQueryParameter = "handoff";

export const selectionHandoffTtlMs = 5 * 60 * 1000;

export const selectionHandoffCleanupAlarmName = "unquote:selection-handoff-cleanup";

const cleanupRetryMs = 30 * 1000;

const handoffKeyPrefix = "unquote:selection-handoff:";

const handoffIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SelectionHandoff {
  input: string;
  expiresAt: number;
}

export interface HandoffSessionStorage {
  // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Session storage may contain stale or malformed values; isSelectionHandoff validates each entry.
  get(key: string | null): Promise<Record<string, unknown>>;
  remove(key: string | string[]): Promise<void>;
  // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Session storage may contain stale or malformed values; isSelectionHandoff validates each entry.
  set(items: Record<string, unknown>): Promise<void>;
}

export interface HandoffAlarms {
  clear(name: string): Promise<boolean> | boolean;
  create(name: string, alarmInfo: { when: number }): Promise<void> | void;
}

interface SelectionHandoffStoreOptions {
  createId?: () => string;
  now?: () => number;
}

const isHandoffId = (value: unknown): value is string =>
  typeof value === "string" && handoffIdPattern.test(value);

const handoffKey = (handoffId: string) => `${handoffKeyPrefix}${handoffId}`;

const isSelectionHandoff = (value: unknown): value is SelectionHandoff => {
  if (!value || typeof value !== "object") {
    return false;
  }

  return (
    "input" in value &&
    typeof value.input === "string" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt)
  );
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Validate the untrusted runtime message before reading the handoff id.
const getClaimedHandoffId = (message: unknown) => {
  if (!message || typeof message !== "object") {
    return null;
  }

  return "type" in message &&
    message.type === claimSelectionHandoffMessageType &&
    "handoffId" in message &&
    isHandoffId(message.handoffId)
    ? message.handoffId
    : null;
};

export const getHandoffIdFromSearch = (search: string) => {
  const handoffId = new URLSearchParams(search).get(handoffQueryParameter);
  return isHandoffId(handoffId) ? handoffId : null;
};

export const createSelectionHandoffStore = (
  storage: HandoffSessionStorage,
  alarms: HandoffAlarms,
  options: SelectionHandoffStoreOptions = {},
) => {
  const now = options.now ?? Date.now;
  const createId = options.createId ?? (() => crypto.randomUUID());
  const claimedHandoffIds = new Set<string>();
  const knownExpiries = new Map<string, number>();
  let syncedWithStorage = false;
  // Every operation may replace the one cleanup alarm, so scheduling must follow storage order.
  let pendingOperation = Promise.resolve();

  const runExclusive = <T>(operation: () => Promise<T>) => {
    const result = pendingOperation.then(operation, operation);
    pendingOperation = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const scheduleCleanup = async (when: number) => {
    try {
      await alarms.create(selectionHandoffCleanupAlarmName, { when });
      return true;
    } catch {
      return false;
    }
  };

  const clearCleanup = async () => {
    try {
      await alarms.clear(selectionHandoffCleanupAlarmName);
    } catch {
      return;
    }
  };

  const getEarliestKnownExpiry = () => {
    let nextExpiry = Number.POSITIVE_INFINITY;
    for (const expiresAt of knownExpiries.values()) {
      if (expiresAt < nextExpiry) {
        nextExpiry = expiresAt;
      }
    }
    return nextExpiry;
  };

  const syncAlarm = async () => {
    const nextExpiry = getEarliestKnownExpiry();
    if (Number.isFinite(nextExpiry)) {
      return scheduleCleanup(nextExpiry);
    }
    // Only clear the alarm once we know no other live handoffs exist in storage.
    if (syncedWithStorage) {
      await clearCleanup();
    }
    return true;
  };

  const pruneExpiredKnown = async (currentTime: number) => {
    const expiredIds: string[] = [];
    for (const [id, expiresAt] of knownExpiries) {
      if (expiresAt <= currentTime) {
        expiredIds.push(id);
      }
    }
    if (expiredIds.length === 0) {
      return true;
    }
    try {
      await storage.remove(expiredIds.map(handoffKey));
    } catch {
      syncedWithStorage = false;
      await scheduleCleanup(currentTime + cleanupRetryMs);
      return false;
    }
    for (const id of expiredIds) {
      knownExpiries.delete(id);
    }
    return true;
  };

  const reconcileAll = async () => {
    const currentTime = now();
    // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Session storage may contain stale or malformed values; isSelectionHandoff validates each entry.
    let values: Record<string, unknown>;
    try {
      values = await storage.get(null);
    } catch {
      syncedWithStorage = false;
      await scheduleCleanup(currentTime + cleanupRetryMs);
      return false;
    }

    const keysToRemove: string[] = [];
    const nextKnown = new Map<string, number>();

    for (const [key, value] of Object.entries(values)) {
      if (!key.startsWith(handoffKeyPrefix)) {
        continue;
      }

      const handoffId = key.slice(handoffKeyPrefix.length);
      const handoff = isHandoffId(handoffId) && isSelectionHandoff(value) ? value : null;
      if (!handoff || handoff.expiresAt <= currentTime) {
        keysToRemove.push(key);
      } else {
        nextKnown.set(handoffId, handoff.expiresAt);
      }
    }

    try {
      if (keysToRemove.length > 0) {
        await storage.remove(keysToRemove);
      }
    } catch {
      syncedWithStorage = false;
      await scheduleCleanup(currentTime + cleanupRetryMs);
      return false;
    }

    knownExpiries.clear();
    for (const [id, expiresAt] of nextKnown) {
      knownExpiries.set(id, expiresAt);
    }
    syncedWithStorage = true;
    return syncAlarm();
  };

  const claimById = async (handoffId: string): Promise<string> => {
    const currentTime = now();
    const key = handoffKey(handoffId);
    // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Session storage may contain stale or malformed values; isSelectionHandoff validates the entry.
    let values: Record<string, unknown>;
    try {
      values = await storage.get(key);
    } catch {
      await scheduleCleanup(currentTime + cleanupRetryMs);
      return "";
    }

    const expiredIds: string[] = [];
    for (const [id, expiresAt] of knownExpiries) {
      if (id !== handoffId && expiresAt <= currentTime) {
        expiredIds.push(id);
      }
    }

    const hasEntry = Object.hasOwn(values, key) && values[key] !== undefined;
    const rawValue = hasEntry ? values[key] : undefined;
    const handoff = isSelectionHandoff(rawValue) ? rawValue : null;
    const claimedInput = handoff && handoff.expiresAt > currentTime ? handoff.input : "";

    const keysToRemove = expiredIds.map(handoffKey);
    if (hasEntry) {
      keysToRemove.push(key);
    }

    try {
      if (keysToRemove.length > 0) {
        await storage.remove(keysToRemove);
      }
    } catch {
      syncedWithStorage = false;
      await scheduleCleanup(currentTime + cleanupRetryMs);
      return "";
    }

    for (const id of expiredIds) {
      knownExpiries.delete(id);
    }
    knownExpiries.delete(handoffId);
    await syncAlarm();
    return claimedInput;
  };

  const sweep = () => runExclusive(() => reconcileAll()).then(() => undefined);

  const create = (input: string) =>
    runExclusive(async () => {
      const handoffId = createId();
      if (!isHandoffId(handoffId)) {
        return null;
      }

      const currentTime = now();
      const expiresAt = currentTime + selectionHandoffTtlMs;
      if (!Number.isFinite(expiresAt)) {
        return null;
      }

      // Reconcile once on a cold store so stale entries from an earlier worker
      // do not trigger quota errors; steady-state creates only prune known
      // expiries instead of cloning every live payload back across IPC.
      if (!syncedWithStorage) {
        await reconcileAll();
      } else {
        await pruneExpiredKnown(currentTime);
      }

      const key = handoffKey(handoffId);
      try {
        await storage.set({ [key]: { input, expiresAt } });
      } catch {
        return null;
      }

      const afterWriteTime = now();
      if (expiresAt <= afterWriteTime) {
        try {
          await storage.remove(key);
        } catch {
          syncedWithStorage = false;
          await scheduleCleanup(afterWriteTime + cleanupRetryMs);
          return null;
        }
        await syncAlarm();
        return null;
      }

      const nextExpiry = Math.min(getEarliestKnownExpiry(), expiresAt);
      const retentionScheduled = await scheduleCleanup(nextExpiry);
      if (retentionScheduled) {
        knownExpiries.set(handoffId, expiresAt);
        return handoffId;
      }

      try {
        await storage.remove(key);
      } catch {
        syncedWithStorage = false;
        return null;
      }
      await syncAlarm();
      return null;
    });

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Validate the untrusted runtime message before reading the handoff id.
  const claim = (message: unknown) => {
    const handoffId = getClaimedHandoffId(message);
    if (!handoffId) {
      return sweep().then(() => "");
    }
    if (claimedHandoffIds.has(handoffId)) {
      return Promise.resolve("");
    }

    claimedHandoffIds.add(handoffId);
    return runExclusive(() => claimById(handoffId)).finally(() =>
      claimedHandoffIds.delete(handoffId),
    );
  };

  const handleAlarm = (alarm: { name: string }) =>
    alarm.name === selectionHandoffCleanupAlarmName ? sweep() : Promise.resolve();

  return { claim, create, handleAlarm, sweep };
};
