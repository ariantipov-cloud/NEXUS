import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./mtproto-service.candidate.ts", import.meta.url), "utf8");

test("candidate uses one shared process-local gate for all MTProto client lifecycles", () => {
  assert.match(source, /import \{ createMtprotoOperationGate \} from "\.\/mtproto-operation-gate\.mjs"/);
  assert.match(source, /const mtprotoOperationGate = createMtprotoOperationGate\(\)/ );
  assert.match(source, /return connectMtprotoClient\(\(\) =>/);
  assert.match(source, /mtprotoOperationGate\.run\(\(\) => searchTelegramQueries\(queries, limit\)\)/);
  assert.equal((source.match(/await client\.destroy\(\)/g) ?? []).length, 3, "search, auth/start and auth/complete must fully destroy their clients");
  assert.doesNotMatch(source, /client\.disconnect\(\)/, "candidate must not leave teleproto config timers behind via disconnect-only teardown");
  assert.match(source, /teleprotoVersion: client\.__version__ \?\? "unknown"/, "candidate must expose the exact loaded library version in safe diagnostics");
  assert.match(source, /bunVersion: Bun\.version \?\? "unknown"/);
  assert.doesNotMatch(source, /console\.(?:log|info|warn)\([^\n]*(?:API_HASH|ACCESS_KEY|session_string)/, "diagnostics must not log credentials or session data");
  const guardedAuthRoutes = source.match(/return await mtprotoOperationGate\.run\(async \(\) => \{/g) ?? [];
  assert.equal(guardedAuthRoutes.length, 2, "auth/start and auth/complete must both use the shared gate");
});

test("candidate creates and destroys clients inside guarded authentication operations", () => {
  const authStart = source.indexOf('url.pathname === "/auth/start"');
  const authComplete = source.indexOf('url.pathname === "/auth/complete"');
  const startGate = source.indexOf("return await mtprotoOperationGate.run(async () => {", authStart);
  const completeGate = source.indexOf("return await mtprotoOperationGate.run(async () => {", authComplete);
  assert.ok(startGate > authStart);
  assert.ok(completeGate > authComplete);
  assert.ok(source.indexOf("const row = await getAuth();", completeGate) > completeGate, "auth state must be read after entering the shared gate");
  assert.ok(source.indexOf("const client = await makeClient();", startGate) < source.indexOf("finally { await client.destroy(); }", startGate));
  assert.ok(source.indexOf("const client = await makeClient(row.session_string);", completeGate) < source.indexOf("finally { await client.destroy(); }", completeGate));
});

test("read-only production snapshot remains separate from the candidate", () => {
  assert.match(source, /CANDIDATE COPY based on the read-only live Railway MTProto source snapshot/);
  assert.match(source, /not wired into build or deployment/);
});
