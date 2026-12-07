// CANDIDATE COPY based on the read-only live Railway MTProto source snapshot, captured 2026-12-07.
// This candidate adds process-local serialization for search and authentication client lifecycles.
// It is not wired into build or deployment. No production credentials or session string are embedded.
// Do not deploy without library-lifecycle review, tests, compatibility checks, and explicit approval.

import { TelegramClient, Api } from "teleproto";
import { StringSession } from "teleproto/sessions";
import postgres from "postgres";
import { createMtprotoOperationGate } from "./mtproto-operation-gate.mjs";
import { connectMtprotoClient } from "./mtproto-client-lifecycle.mjs";
const API_ID = Number(Bun.env.TELEGRAM_API_ID);
const API_HASH = Bun.env.TELEGRAM_API_HASH ?? "";
const DATABASE_URL = Bun.env.DATABASE_URL ?? "";
const ACCESS_KEY = Bun.env.NEXUS_CONNECT_KEY ?? "";
const PORT = Number(Bun.env.PORT ?? 3000);
const sql = DATABASE_URL ? postgres(DATABASE_URL, { max: 3, connect_timeout: 10 }) : null;
async function schema() {
  if (!sql) throw new Error("DATABASE_URL is not configured");
  await sql`CREATE TABLE IF NOT EXISTS nexus_telegram_auth (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1), phone TEXT, phone_code_hash TEXT,
    session_string TEXT, is_authorized BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}
function authorized(req: Request) {
  return !!ACCESS_KEY && req.headers.get("x-nexus-connect-key") === ACCESS_KEY;
}
async function getAuth() {
  const rows = await sql!`SELECT phone, phone_code_hash, session_string, is_authorized FROM nexus_telegram_auth WHERE id=1`;
  return rows[0] ?? null;
}
async function makeClient(session = "") {
  const client = await connectMtprotoClient(() =>
    new TelegramClient(new StringSession(session), API_ID, API_HASH, {
      connectionRetries: 5, requestRetries: 5, retryDelay: 1500,
      autoReconnect: false, useWSS: false
    })
  );
  // Emit runtime/library versions without logging credentials or session material.
  console.info("NEXUS MTProto runtime", JSON.stringify({
    teleprotoVersion: client.__version__ ?? "unknown",
    bunVersion: Bun.version ?? "unknown",
    nodeVersion: process.versions?.node ?? null
  }));
  return client;
}
function toId(value: any) { return value?.toString?.() ?? String(value ?? ""); }
const mtprotoOperationGate = createMtprotoOperationGate();
async function enqueueTelegramSearch(queries: string[], limit: number) {
  return mtprotoOperationGate.run(() => searchTelegramQueries(queries, limit));
}

async function searchPublicChannelPosts(client: any, query: string, limit: number) {
  if (!query.trim()) return { items: [], status: "empty_query" };
  const flood: any = await client.invoke(new Api.channels.CheckSearchPostsFlood({ query }));
  const isFree = flood?.queryIsFree === true;
  const remaining = Number(flood?.remains ?? 0);
  if (!isFree && remaining <= 0) {
    console.warn("NEXUS Telegram public search skipped: free quota exhausted; no Stars spent");
    return { items: [], status: "free_quota_exhausted", remaining, starsRequired: toId(flood?.starsAmount) };
  }
  const result: any = await client.invoke(new Api.channels.SearchPosts({
    query, offsetRate: 0, offsetPeer: new Api.InputPeerEmpty(), offsetId: 0, limit
  }));
  const chats = new Map<string, any>();
  for (const chat of (result.chats ?? [])) chats.set(toId(chat.id), chat);
  const items: any[] = [];
  for (const m of (result.messages ?? [])) {
    if (typeof m.message !== "string" || !m.message.trim()) continue;
    const peer = m.peerId;
    if (!(peer instanceof Api.PeerChannel)) continue;
    const peerId = toId(peer.channelId);
    const chat = chats.get(peerId);
    const username = typeof chat?.username === "string" ? chat.username : null;
    if (!username) continue;
    const channelTitle = String(chat?.title ?? ("@" + username));
    const date = Number(m.date ?? 0);
    items.push({
      id: String(m.id), peerId, peerType: "channel",
      title: channelTitle + " · Telegram",
      text: String(m.message).slice(0, 12000),
      url: "https://t.me/" + username + "/" + m.id,
      publishedAt: date > 0 ? new Date(date * 1000).toISOString() : null,
      views: Number.isFinite(m.views) ? m.views : null,
      forwards: Number.isFinite(m.forwards) ? m.forwards : null,
      username, chatTitle: channelTitle
    });
  }
  console.log("NEXUS Telegram public search query=" + JSON.stringify(query) +
    " count=" + String(result.count ?? items.length) + " extracted=" + items.length +
    " freeRemaining=" + String(flood?.remains ?? "n/a"));
  return { items, status: "ok", remaining: flood?.remains ?? null };
}
async function searchTelegramQueries(queries: string[], limit: number) {
  const row = await getAuth();
  if (!row?.is_authorized || !row?.session_string) throw new Error("Telegram account is not authorized");
  const client = await makeClient(row.session_string);
  const merged = new Map<string, any>();
  try {
    if (!(await client.checkAuthorization())) throw new Error("Telegram session is no longer authorized");
    for (const query of queries) {
      const result: any = await client.invoke(new Api.messages.SearchGlobal({
        q: query, filter: new Api.InputMessagesFilterEmpty(), minDate: 0, maxDate: 0,
        offsetRate: 0, offsetPeer: new Api.InputPeerEmpty(), offsetId: 0, limit
      }));
      const chats = new Map<string, any>();
      for (const chat of (result.chats ?? [])) chats.set(toId(chat.id), chat);
      const users = new Map<string, any>();
      for (const user of (result.users ?? [])) users.set(toId(user.id), user);
      const rawMessages = result.messages ?? [];
      console.log("NEXUS MTProto query=" + JSON.stringify(query) + " total=" + String(result.count ?? "n/a") + " raw=" + rawMessages.length);
      for (const m of rawMessages) {
        if (typeof m.message !== "string" || !m.message.trim()) continue;
        const peer = m.peerId;
        let chat: any = null, peerId = "", kind = "unknown";
        if (peer instanceof Api.PeerChannel) { peerId = toId(peer.channelId); chat = chats.get(peerId); kind = "channel"; }
        else if (peer instanceof Api.PeerChat) { peerId = toId(peer.chatId); chat = chats.get(peerId); kind = "group"; }
        else if (peer instanceof Api.PeerUser) { peerId = toId(peer.userId); chat = users.get(peerId); kind = "user"; }
        const username = typeof chat?.username === "string" ? chat.username : null;
        const channelTitle = String(chat?.title ?? (username ? "@" + username : kind === "user" ? [chat?.firstName, chat?.lastName].filter(Boolean).join(" ") : "Telegram"));
        let postUrl: string | null = null;
        if (username) postUrl = "https://t.me/" + username + "/" + m.id;
        else if (kind === "channel" && peerId) postUrl = "https://t.me/c/" + peerId + "/" + m.id;
        const date = Number(m.date ?? 0);
        const item = { id: String(m.id), peerId, peerType: kind, title: channelTitle + " · Telegram",
          text: String(m.message).slice(0, 12000), url: postUrl,
          publishedAt: date > 0 ? new Date(date * 1000).toISOString() : null,
          views: Number.isFinite(m.views) ? m.views : null, forwards: Number.isFinite(m.forwards) ? m.forwards : null,
          username, chatTitle: channelTitle };
        merged.set(item.url ?? (item.peerId + ":" + item.id), item);
      }
    }
    // Search all public Telegram channels independently of the account subscriptions.
    // Never authorize paid Stars from this server.
    try {
      const publicResult = await searchPublicChannelPosts(client, queries[0] ?? "", limit);
      for (const item of publicResult.items) merged.set(item.url, item);
      console.log("NEXUS MTProto public-channel-search status=" + publicResult.status +
        " added=" + publicResult.items.length);
    } catch (err) {
      const publicSearchError=String(err);
      if (/PremiumAccountRequiredError|PREMIUM_ACCOUNT_REQUIRED/i.test(publicSearchError)) {
        console.log("NEXUS MTProto global public text search requires Telegram Premium; using external public index when configured");
      } else {
        console.warn("NEXUS MTProto public-channel-search failed:", publicSearchError.slice(0, 220));
      }
    }
    const items = [...merged.values()].sort((a, b) => Date.parse(b.publishedAt ?? "1970-01-01") - Date.parse(a.publishedAt ?? "1970-01-01")).slice(0, limit);
    console.log("NEXUS MTProto queries=" + JSON.stringify(queries) + " extracted=" + items.length + " urls=" + items.filter((x: any) => !!x.url).length);
    return { ok: true, query: queries.join(" || "), variants: queries, count: items.length, items };
  } finally {
    try { await client.destroy(); }
    catch (err) { console.warn("NEXUS MTProto disconnect warning:", String(err).slice(0, 120)); }
  }
}
async function fetchHandler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname === "/health")
    return json({ ok: true, service: "nexus-telegram-mtproto", configured: !!(API_ID && API_HASH && DATABASE_URL && ACCESS_KEY) });
  if (!authorized(req)) return json({ error: "Unauthorized" }, 401);
  try {
    await schema();
    if (req.method === "GET" && url.pathname === "/status") {
      const row = await getAuth();
      return json({ ok: true, configured: !!(API_ID && API_HASH), authorized: !!row?.is_authorized, phone: row?.phone ?? null });
    }
    if (req.method === "GET" && url.pathname === "/api/search") {
      const query = (url.searchParams.get("q") ?? "").trim();
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? 30) || 30));
      if (query.length < 2) return json({ error: "Query must contain at least 2 characters" }, 400);
      if (query.length > 300) return json({ error: "Query is too long" }, 400);
      const variants = [...new Set(query.split("||").map((x) => x.trim()).filter(Boolean))].slice(0, 5);
      return json(await enqueueTelegramSearch(variants, limit));
    }
    if (req.method === "POST" && url.pathname === "/auth/start") {
      const body = await req.json() as { phone?: string };
      const phone = String(body.phone ?? "").trim();
      if (!/^\+[1-9]\d{7,14}$/.test(phone)) return json({ error: "Phone must be in international format, e.g. +849..." }, 400);
      return await mtprotoOperationGate.run(async () => {
        const client = await makeClient();
        try {
          const sent = await client.sendCode({ apiId: API_ID, apiHash: API_HASH }, phone);
          const pendingSession = client.session.save();
          await sql!`INSERT INTO nexus_telegram_auth (id, phone, phone_code_hash, session_string, is_authorized, updated_at)
            VALUES (1, ${phone}, ${sent.phoneCodeHash}, ${pendingSession}, FALSE, NOW())
            ON CONFLICT (id) DO UPDATE SET phone=EXCLUDED.phone, phone_code_hash=EXCLUDED.phone_code_hash,
            session_string=EXCLUDED.session_string, is_authorized=FALSE, updated_at=NOW()`;
          return json({ ok: true, message: "Telegram login code requested. Submit it to /auth/complete." });
        } finally { await client.destroy(); }
      });
    }
    if (req.method === "POST" && url.pathname === "/auth/complete") {
      const body = await req.json() as { code?: string; password?: string };
      const codeValue = String(body.code ?? "").trim();
      if (!/^\d{4,8}$/.test(codeValue)) return json({ error: "Invalid login code." }, 400);
      return await mtprotoOperationGate.run(async () => {
        const row = await getAuth();
        if (!row?.phone || !row?.phone_code_hash || !row?.session_string) return json({ error: "Start authentication again to request a fresh code." }, 409);
        const client = await makeClient(row.session_string);
        try {
          try {
            await client.invoke(new Api.auth.SignIn({ phoneNumber: row.phone, phoneCodeHash: row.phone_code_hash, phoneCode: codeValue }));
          } catch (err) {
            const message = String((err as any)?.errorMessage ?? err);
            if (message.includes("SESSION_PASSWORD_NEEDED")) {
              if (!body.password) return json({ error: "TWO_FACTOR_REQUIRED" }, 409);
              await client.signInWithPassword({ apiId: API_ID, apiHash: API_HASH }, {
                password: async () => String(body.password), onError: async () => true
              });
            } else throw err;
          }
          if (!(await client.checkAuthorization())) throw new Error("Telegram authorization was not established");
          const session = client.session.save();
          await sql!`UPDATE nexus_telegram_auth SET session_string=${session}, phone_code_hash=NULL, is_authorized=TRUE, updated_at=NOW() WHERE id=1`;
          return json({ ok: true, authorized: true, message: "MTProto session saved securely in PostgreSQL." });
        } finally { await client.destroy(); }
      });
    }
    return json({ error: "Not found" }, 404);
  } catch (err) {
    console.error("MTProto request failed:", String(err).slice(0, 240));
    return json({ error: "MTProto operation failed", detail: String(err).slice(0, 180) }, 500);
  }
}
Bun.serve({ port: PORT, fetch: fetchHandler });
console.log("NEXUS MTProto HTTP server listening on port", PORT);