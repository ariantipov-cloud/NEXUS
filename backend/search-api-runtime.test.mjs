import test from "node:test";
import assert from "node:assert/strict";
import { withAbortableDeadline } from "./search-api-runtime.mjs";

test("deadline aborts the provider signal and rejects with a typed timeout", async () => {
  let observedSignal;
  await assert.rejects(
    withAbortableDeadline(signal => {
      observedSignal = signal;
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    }, { timeoutMs: 15, label: "brave" }),
    error => error.code === "provider_timeout" && error.timeoutMs === 15
  );
  assert.equal(observedSignal.aborted, true);
});

test("external cancellation reaches the provider and preserves caller reason", async () => {
  const parent = new AbortController();
  const reason = new Error("request cancelled");
  const pending = withAbortableDeadline(signal => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }), { timeoutMs: 1000, signal: parent.signal, label: "telegram" });
  parent.abort(reason);
  await assert.rejects(pending, error => error === reason && error.code === "operation_aborted");
});

test("successful provider result is returned", async () => {
  const result = await withAbortableDeadline(async signal => {
    assert.equal(signal.aborted, false);
    return [{ url: "https://example.test/item" }];
  }, { timeoutMs: 1000, label: "gdelt" });
  assert.equal(result.length, 1);
});

test("deadline still rejects when a provider ignores its abort signal", async () => {
  await assert.rejects(
    withAbortableDeadline(() => new Promise(() => {}), { timeoutMs: 10, label: "uncooperative-provider" }),
    error => error.code === "provider_timeout"
  );
});

test("native fetch timeout errors become provider timeout diagnostics", async () => {
  const { normalizeProviderFetchError } = await import("./search-api-runtime.mjs");
  const normalized = normalizeProviderFetchError(
    Object.assign(new Error("deadline"), { name: "TimeoutError" }),
    undefined,
    "google_news",
    4500
  );
  assert.equal(normalized.code, "provider_timeout");
  assert.equal(normalized.timeoutMs, 4500);
});

test("caller abort is not misreported as a provider timeout", async () => {
  const { normalizeProviderFetchError } = await import("./search-api-runtime.mjs");
  const controller = new AbortController();
  const reason = new Error("request cancelled");
  controller.abort(reason);
  assert.equal(normalizeProviderFetchError(
    Object.assign(new Error("aborted"), { name: "AbortError" }),
    controller.signal,
    "telegram",
    4500
  ), reason);
});
