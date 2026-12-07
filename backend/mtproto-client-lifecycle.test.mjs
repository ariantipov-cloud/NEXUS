import test from "node:test";
import assert from "node:assert/strict";
import { connectMtprotoClient } from "./mtproto-client-lifecycle.mjs";

test("returns a connected client", async () => {
  const events = [];
  const client = {
    async connect() { events.push("connect"); },
    async destroy() { events.push("destroy"); }
  };
  assert.equal(await connectMtprotoClient(() => client), client);
  assert.deepEqual(events, ["connect"]);
});

test("destroys a client when connect fails and preserves the connect error", async () => {
  const events = [];
  const connectError = new Error("simulated connect failure");
  await assert.rejects(
    connectMtprotoClient(() => ({
      async connect() { events.push("connect"); throw connectError; },
      async destroy() { events.push("destroy"); }
    })),
    error => error === connectError
  );
  assert.deepEqual(events, ["connect", "destroy"]);
});

test("preserves the connect error even if cleanup also fails", async () => {
  const connectError = new Error("connect failed");
  await assert.rejects(
    connectMtprotoClient(() => ({
      async connect() { throw connectError; },
      async destroy() { throw new Error("destroy failed"); }
    })),
    error => error === connectError
  );
});

test("rejects an invalid client factory", async () => {
  await assert.rejects(connectMtprotoClient(null), /factory must be a function/);
});

test("falls back to disconnect for a client version without destroy()", async () => {
  const events = [];
  await assert.rejects(
    connectMtprotoClient(() => ({
      async connect() { throw new Error("connect failed"); },
      async disconnect() { events.push("disconnect"); }
    })),
    /connect failed/
  );
  assert.deepEqual(events, ["disconnect"]);
});
