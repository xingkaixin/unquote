import { reportDiagnostic } from "./diagnostics";

const spawnWorker = (construct: () => Worker): Worker | null => {
  try {
    return construct();
  } catch (error) {
    reportDiagnostic("worker.construct", error);
    return null;
  }
};

// Script fetch failures (such as going offline after initial page load) dispatch
// a plain Error/error Event without runtime ErrorEvent details before any
// message is received from the worker.
const isStartupErrorEvent = (event: Event) => {
  if (typeof ErrorEvent !== "undefined" && event instanceof ErrorEvent) {
    return !event.message && !event.filename && event.lineno === 0 && event.error == null;
  }
  return true;
};

const isNavigatorOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

interface WorkerRequest {
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- The runner forwards structured-clone payloads shared by parser and search protocols.
  post: (message: unknown) => boolean;
  finish: () => boolean;
  terminate: () => boolean;
  setTimeout: (callback: () => void, timeoutMs: number) => void;
}

export interface WorkerRun {
  requestId: number;
  available: boolean;
  isActive: () => boolean;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- The runner forwards structured-clone payloads shared by parser and search protocols.
  post: (message: unknown) => boolean;
  finish: () => boolean;
  cancel: () => boolean;
  terminate: () => boolean;
  setTimeout: (callback: () => void, timeoutMs: number) => void;
}

interface WorkerRunOptions<Response> {
  onMessage: (event: MessageEvent<Response>) => void;
  onFailure: () => void;
  onStartupFailure?: () => void;
  onTerminate?: () => void;
  // Return true when the request was cancelled cooperatively and the worker
  // should stay alive; return false to fall back to terminating the worker.
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- The runner forwards structured-clone payloads shared by parser and search protocols.
  onCooperativeCancel?: (post: (message: unknown) => boolean) => boolean;
}

export interface WorkerRequestRunner {
  begin: <Response>(options: WorkerRunOptions<Response>) => WorkerRun;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- The runner forwards structured-clone control payloads such as clear-cache.
  postToLiveWorker: (message: unknown) => boolean;
  invalidate: () => void;
  dispose: () => void;
}

interface WorkerRequestOptions<Response> {
  onMessage: (event: MessageEvent<Response>) => void;
  onFailure: (isStartupError: boolean) => void;
  onTerminate?: () => void;
  hasReceivedMessage: () => boolean;
}

const createWorkerRequest = <Response>(
  worker: Worker,
  { onMessage, onFailure, onTerminate, hasReceivedMessage }: WorkerRequestOptions<Response>,
): WorkerRequest => {
  let active = true;
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;

  const removeListeners = () => {
    worker.removeEventListener("message", onMessage);
    worker.removeEventListener("error", failOnError);
    worker.removeEventListener("messageerror", failOnMessageError);
  };

  const finish = () => {
    if (!active) {
      return false;
    }

    active = false;
    if (timeoutId !== null) {
      globalThis.clearTimeout(timeoutId);
      timeoutId = null;
    }
    removeListeners();
    return true;
  };

  const terminate = () => {
    const wasActive = finish();
    if (!wasActive) {
      return false;
    }
    worker.terminate();
    onTerminate?.();
    return true;
  };

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
  function fail(error: unknown, isStartupError: boolean) {
    if (terminate()) {
      reportDiagnostic("worker.request", error);
      onFailure(isStartupError);
    }
  }

  function failOnError(event: Event) {
    const startup = !hasReceivedMessage() && isStartupErrorEvent(event);
    fail(event, startup);
  }

  function failOnMessageError(event: Event) {
    fail(event, false);
  }

  const request: WorkerRequest = {
    post(message) {
      if (!active) {
        return false;
      }
      try {
        worker.postMessage(message);
        return true;
      } catch (error) {
        // Structured-clone failures are synchronous and must settle the request.
        fail(error, false);
        return false;
      }
    },
    finish,
    terminate,
    setTimeout(callback, timeoutMs) {
      if (!active) {
        return;
      }
      if (timeoutId !== null) {
        globalThis.clearTimeout(timeoutId);
      }
      timeoutId = globalThis.setTimeout(callback, timeoutMs);
    },
  };

  worker.addEventListener("message", onMessage);
  worker.addEventListener("error", failOnError);
  worker.addEventListener("messageerror", failOnMessageError);
  return request;
};

export const createWorkerRequestRunner = (construct: () => Worker): WorkerRequestRunner => {
  let worker: Worker | null = null;
  let workerReceivedMessage = false;
  let offlineStartupFailed = false;
  let listeningForOnline = false;
  let activeRun: WorkerRun | null = null;
  let nextRequestId = 0;

  const handleOnline = () => {
    offlineStartupFailed = false;
    listeningForOnline = false;
  };

  const clearOnlineListener = () => {
    if (listeningForOnline && typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("online", handleOnline);
      listeningForOnline = false;
    }
  };

  const markOfflineStartupFailure = () => {
    if (!isNavigatorOffline()) {
      return;
    }
    offlineStartupFailed = true;
    if (!listeningForOnline && typeof globalThis.addEventListener === "function") {
      listeningForOnline = true;
      globalThis.addEventListener("online", handleOnline, { once: true });
    }
  };

  const begin = <Response>({
    onMessage,
    onFailure,
    onStartupFailure,
    onTerminate,
    onCooperativeCancel,
  }: WorkerRunOptions<Response>): WorkerRun => {
    activeRun?.cancel();
    nextRequestId += 1;

    if (offlineStartupFailed && !isNavigatorOffline()) {
      offlineStartupFailed = false;
      clearOnlineListener();
    }

    if (!worker && !(offlineStartupFailed && onStartupFailure)) {
      worker = typeof Worker === "undefined" ? null : spawnWorker(construct);
      workerReceivedMessage = false;
    }
    const currentWorker = worker;
    let active = true;
    let posted = false;
    let request: WorkerRequest | null = null;

    const clearActiveRun = () => {
      if (activeRun === run) {
        activeRun = null;
      }
    };

    const finish = () => {
      if (!active) {
        return false;
      }
      active = false;
      const finished = request?.finish() ?? true;
      clearActiveRun();
      return finished;
    };

    const terminate = () => {
      if (!active) {
        return false;
      }
      active = false;
      const terminated = request ? request.terminate() : true;
      clearActiveRun();
      return terminated;
    };

    const cancel = () => {
      if (!active) {
        return false;
      }
      active = false;
      let cancelled = true;
      if (request) {
        if (posted) {
          const cooperative =
            onCooperativeCancel &&
            currentWorker &&
            onCooperativeCancel((message) => {
              try {
                currentWorker.postMessage(message);
                return true;
              } catch {
                return false;
              }
            });
          cancelled = cooperative ? request.finish() : request.terminate();
        } else {
          cancelled = request.finish();
        }
      }
      clearActiveRun();
      return cancelled;
    };

    const run: WorkerRun = {
      requestId: nextRequestId,
      available: currentWorker !== null,
      isActive: () => active,
      post(message) {
        if (!active || !request) {
          return false;
        }
        const didPost = request.post(message);
        posted ||= didPost;
        return didPost;
      },
      finish,
      cancel,
      terminate,
      setTimeout(callback, timeoutMs) {
        request?.setTimeout(callback, timeoutMs);
      },
    };
    activeRun = run;

    if (currentWorker) {
      request = createWorkerRequest<Response>(currentWorker, {
        hasReceivedMessage: () => workerReceivedMessage,
        onMessage(event) {
          workerReceivedMessage = true;
          if (active) {
            onMessage(event);
          }
        },
        onFailure(isStartupError) {
          if (!active) {
            return;
          }
          active = false;
          clearActiveRun();
          if (isStartupError && onStartupFailure) {
            markOfflineStartupFailure();
            onStartupFailure();
          } else {
            onFailure();
          }
        },
        onTerminate() {
          if (worker === currentWorker) {
            worker = null;
            workerReceivedMessage = false;
          }
          onTerminate?.();
        },
      });
    }

    return run;
  };

  return {
    begin,
    postToLiveWorker(message) {
      if (!worker) {
        return false;
      }
      try {
        worker.postMessage(message);
        return true;
      } catch (error) {
        reportDiagnostic("worker.control", error);
        worker.terminate();
        worker = null;
        workerReceivedMessage = false;
        return false;
      }
    },
    invalidate() {
      activeRun?.cancel();
      activeRun = null;
      nextRequestId += 1;
    },
    dispose() {
      activeRun?.terminate();
      activeRun = null;
      clearOnlineListener();
      worker?.terminate();
      worker = null;
      workerReceivedMessage = false;
      offlineStartupFailed = false;
    },
  };
};
