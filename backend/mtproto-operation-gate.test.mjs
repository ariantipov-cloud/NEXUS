import test from "node:test";
import assert from "node:assert/strict";
import { createMtprotoOperationGate } from "./mtproto-operation-gate.mjs";

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

test("serializes overlapping search and authentication client lifecycles", async () => {
  const gate = createMtprotoOperationGate();
  const firstStarted = deferred();
  const releaseFirst = deferred();
  const events = [];
  const search = gate.run(async () => {
    events.push("search:start"); firstStarted.resolve();
    await releaseFirst.promise;
    events.push("search:end"); return "search-result";
  });
  await firstStarted.promise;
  const authStart = gate.run(async () => { events.push("auth:start"); events.push("auth:end"); return "auth-result"; });
  assert.deepEqual(events, ["search:start"]);
  releaseFirst.resolve();
  assert.deepEqual(await Promise.all([search, authStart]), ["search-result", "auth-result"]);
  assert.deepEqual(events, ["search:start", "search:end", "auth:start", "auth:end"]);
});

test("serializes all authentication routes with searches", async () => {
  const gate = createMtprotoOperationGate();
  const events = [];
  await Promise.all([
    gate.run(async () => { events.push("search"); }),
    gate.run(async () => { events.push("auth-start"); }),
    gate.run(async () => { events.push("auth-complete"); })
  ]);
  assert.deepEqual(events, ["search", "auth-start", "auth-complete"]);
});

test("a rejected operation releases the gate for the next operation", async () => {
  const gate = createMtprotoOperationGate();
  await assert.rejects(gate.run(async () => { throw new Error("simulated failure"); }), /simulated failure/);
  assert.equal(await gate.run(async () => "next-operation-ran"), "next-operation-ran");
  assert.equal(gate.pending, 0);
});

test("reports queued and running operations without leaking task state", async () => {
  const gate = createMtprotoOperationGate();
  const release = deferred();
  const first = gate.run(() => release.promise);
  const second = gate.run(async () => "done");
  assert.equal(gate.pending, 2);
  release.resolve("released");
  assert.deepEqual(await Promise.all([first, second]), ["released", "done"]);
  assert.equal(gate.pending, 0);
});
