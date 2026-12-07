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

test("search fails explicitly when no providers are configured", () => {
  assert.match(source, /if\(!activeProviders\.length\)throw new Error\("No search providers are configured for this request"\)/);
});

test("intent AI request receives the deadline signal and provider failures remain visible", () => {
  assert.match(source, /understandIntent\(raw,signal\)/);
  assert.match(source, /providerRuns\.push\(run\)/);
  assert.match(source, /providerErrors:errors/);
  assert.match(source, /status:timedOut\?"timeout":"error"/);
});

test("paid AI summaries are opt-in and never block default search responses", () => {
  assert.match(source, /options\.includeSummaries\?await attachSummaries\(enrichedMedia,i\.language\):enrichedMedia\.map/);
  assert.match(source, /includeSummaries:u\.searchParams\.get\("summaries"\)==="1"/);
});

test("AI summaries are opt-in for paginated search results too", () => {
  assert.equal((source.match(/u\.searchParams\.get\("summaries"\)==="1"\?await attachSummaries/g)??[]).length, 2);
  assert.match(source, /summaryBasis:"not_requested"/);
});

test("article summary enrichment is capped to one batch and never delays remaining discoveries", () => {
  assert.match(source, /const summaryLimit=3/);
  assert.match(source, /items\.slice\(0,summaryLimit\)/);
  assert.match(source, /summaryBasis:"not_requested"/);
  assert.doesNotMatch(source, /for\(let offset=0;offset<items\.length;offset\+=3\)/);
});


test("recovered API preserves the legacy Telegram payload field mapping", () => {
  assert.match(source, /row\.url\?\?row\.messageUrl\?\?row\.link/);
  assert.match(source, /row\.body\?\?row\.text\?\?row\.message/);
  assert.match(source, /row\.publishedAt\?\?row\.date/);
  assert.match(source, /channelUsername:row\.channelUsername\?\?row\.username/);
  assert.match(source, /data\?\.ok!==true\|\|!Array\.isArray\(data\.items\)/);
});

test("recovered API keeps the established search response contract", () => {
  for (const field of [
    "query", "runId", "intent", "providerCount", "resultCount", "pageSize",
    "offset", "hasMore", "nextOffset", "results", "providerErrors"
  ]) {
    assert.match(source, new RegExp("\\b" + field + "\\s*:"));
  }
  for (const field of [
    "rank", "title", "snippet", "summary", "summaryBasis", "url",
    "publishedAt", "imageUrl", "source", "relevance", "provider",
    "eventSourceCount", "eventSources", "views", "reactions", "forwards"
  ]) {
    assert.match(source, new RegExp("\\b" + field + "\\s*:"));
  }
  assert.match(source, /providerRuns:/);
});

test("provider success count is based on successful runs, not configured providers", () => {
  assert.match(source, /providerCount:providerRuns\.filter\(x=>x\.status==="success"\)\.length/);
  assert.doesNotMatch(source, /providerCount:activeProviders\.length/);
  assert.match(source, /i\.language,providerRuns\.filter\(x=>x\.status==="success"\)\.length,ranked\.length/);
});

test("provider URLs are canonicalized before deduplication and persistence", () => {
  assert.match(source, /function canonicalUrl\(raw:any\)/);
  assert.match(source, /url\.hostname=url\.hostname\.toLowerCase\(\)\.replace/);
  assert.match(source, /www/);
  assert.match(source, /utm_\[a-z0-9_\]\+\|fbclid\|gclid\|dclid\|mc_cid\|mc_eid/);
  assert.match(source, /url\.searchParams\.sort\(\)/);
  assert.match(source, /const url=canonicalUrl\(row\.url\?\?row\.link\?\?row\.href\?\?""\)/);
  assert.match(source, /if\(url\.protocol!=="http:"&&url\.protocol!=="https:"\)return ""/);
});

test("arbitrary provider-page scraping stays disabled until SSRF-safe fetching exists", () => {
  assert.match(source, /async function pageImage\(_raw:string\)\{return null;\}/);
  assert.doesNotMatch(source, /fetch\(u\.toString\(\),\{headers:\{accept:"text\/html"\}/);
});

test("local discovery preserves cross-language listings but boosts the requested language", () => {
  assert.match(source, /if\(localDiscovery\)\{const hasRu=/);
  assert.match(source, /const preferred=i\.language==="ru"\?hasRu:i\.language==="en"\?hasEn:false/);
  assert.match(source, /score:Math\.min\(1,d\.score\+0\.08\)/);
  assert.match(source, /filter\(\(d\):d is Doc=>d!==null\)/);
});
