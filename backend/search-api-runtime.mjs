export function createTimeoutError(label, timeoutMs) {
  const error = new Error(String(label) + " timed out after " + timeoutMs + "ms");
  error.name = "TimeoutError";
  error.code = "provider_timeout";
  error.timeoutMs = timeoutMs;
  return error;
}

export async function withAbortableDeadline(task, { timeoutMs, signal, label = "operation" } = {}) {
  if (typeof task !== "function") throw new TypeError("task must be a function");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("timeoutMs must be positive");
  if (signal?.aborted) {
    const error = signal.reason instanceof Error ? signal.reason : new Error(String(label) + " aborted");
    error.code ??= "operation_aborted";
    throw error;
  }
  const controller = new AbortController();
  let timer;
  let externalAbort;
  const timeoutError = createTimeoutError(label, timeoutMs);
  const work = Promise.resolve().then(() => task(controller.signal));
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });
  const aborted = signal ? new Promise((_, reject) => {
    externalAbort = () => {
      const reason = signal.reason instanceof Error ? signal.reason : new Error(String(label) + " aborted");
      reason.code ??= "operation_aborted";
      controller.abort(reason);
      reject(reason);
    };
    signal.addEventListener("abort", externalAbort, { once: true });
  }) : new Promise(() => {});
  try {
    return await Promise.race([work, deadline, aborted]);
  } finally {
    clearTimeout(timer);
    if (externalAbort) signal.removeEventListener("abort", externalAbort);
  }
}

export function normalizeProviderFetchError(error, parentSignal, provider, timeoutMs) {
  if (parentSignal?.aborted) return parentSignal.reason ?? error;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    const timeout = new Error(String(provider) + " request timed out after " + timeoutMs + "ms");
    timeout.name = "TimeoutError";
    timeout.code = "provider_timeout";
    timeout.timeoutMs = timeoutMs;
    return timeout;
  }
  return error;
}
