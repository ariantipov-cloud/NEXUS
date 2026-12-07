import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./production-search-api.ts", import.meta.url), "utf8");

test("recovered production Search API uses abortable deadlines instead of silent empty-result races", () => {
  assert.match(source, /withAbortableDeadline\(signal=>p\.collect\(i,signal\)/);
  assert.doesNotMatch(source, /Promise\.race\(\[p\.collect\(i\),new Promise<Doc\[]>/);
  assert.doesNotMatch(source, /setTimeout\(\(\)=>resolve\(\[\]\)/);
});

test("all remote search providers receive and propagate cancellation signals", () => {
  for (const provider of ["Tavily", "Gdelt", "GoogleNews", "Telegram"]) {
    assert.match(source, new RegExp("collect" + provider + "\\(intent:Intent,signal\\?:AbortSignal\\)"));
  }
  assert.match(source, /AbortSignal\.any\(\[parentSignal,timeoutSignal\]\)/);
  assert.match(source, /AbortSignal\.any\(\[signal,timeoutSignal\]\)/);
});

test("intent AI request receives the deadline signal and provider failures remain visible", () => {
  assert.match(source, /understandIntent\(raw,signal\)/);
  assert.match(source, /providerRuns\.push\(run\)/);
  assert.match(source, /providerErrors:errors/);
  assert.match(source, /status:timedOut\?"timeout":"error"/);
});

test("article summaries remain bounded to batches of three", () => {
  assert.match(source, /offset\+=3/);
  assert.match(source, /items\.slice\(offset,offset\+3\)/);
});
