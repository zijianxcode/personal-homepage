const cloud = require("@cloudbase/node-sdk");
const crypto = require("crypto");

const app = cloud.init({ env: cloud.SYMBOL_CURRENT_ENV });
const db = app.database();
const _ = db.command;

const CONVERSATIONS = "dm_conversations";
const MESSAGES = "dm_messages";
const ANALYTICS_STATS = "site_analytics_stats";
const ANALYTICS_VISITORS = "site_analytics_visitors";

const MAX_CONTENT_LENGTH = 2000;
const MAX_NICKNAME_LENGTH = 30;

const MESSAGE_RATE_LIMIT_WINDOW = 60 * 1000;
const MESSAGE_RATE_LIMIT_MAX = 10;
const ADMIN_AUTH_WINDOW = 10 * 60 * 1000;
const ADMIN_AUTH_MAX = 5;
const PERMIT_AUTH_WINDOW = 10 * 60 * 1000;
const PERMIT_AUTH_MAX = 8;
const ANALYTICS_TRACK_WINDOW = 60 * 60 * 1000;
const ANALYTICS_TRACK_MAX_PER_VISITOR = 120;
const ANALYTICS_TRACK_MAX_PER_IP = 300;
const ANALYTICS_MAX_PER_MINUTE = 180;

const VISITOR_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PERMIT_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const TOKEN_VERSION = 1;
const DEFAULT_PERMIT_RESOURCE = "things";
const DEFAULT_SITE_KEY = "personal-homepage";
const DEFAULT_ALLOWED_ORIGINS = [
  "https://bananabox.plus",
  "https://www.bananabox.plus",
  "https://zijianxcode.github.io",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];
const MAX_REQUEST_BODY_LENGTH = 64 * 1024;
const MAX_PERMIT_CODE_LENGTH = 256;
const MAX_DOCUMENT_ID_LENGTH = 128;

// Per warm instance. Keep authentication budgets separate from public traffic.
const MAX_RATE_KEYS = 12000;
const rateLimitMap = new Map();
let nextCleanup = 0;

function sanitize(str) {
  if (typeof str !== "string") return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSessionSecret() {
  return process.env.APP_SESSION_SECRET || "";
}

function getAllowedOrigins() {
  const raw = String(process.env.ALLOWED_ORIGINS || "").trim();
  if (!raw) return DEFAULT_ALLOWED_ORIGINS;

  const origins = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  return origins.length > 0 ? origins : DEFAULT_ALLOWED_ORIGINS;
}

function getOrigin(event) {
  const headers = event.headers || {};
  return headers.origin || headers.Origin || "";
}

function buildCorsHeaders(event) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
  };

  const allowedOrigins = getAllowedOrigins();
  headers.Vary = "Origin";

  const origin = getOrigin(event);
  if (origin && allowedOrigins.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    return headers;
  }

  if (!origin && allowedOrigins.length === 1) {
    headers["Access-Control-Allow-Origin"] = allowedOrigins[0];
  }

  return headers;
}

function jsonResponse(event, body, statusCode = 200) {
  return {
    statusCode,
    headers: buildCorsHeaders(event),
    body: JSON.stringify(body),
  };
}

function getClientIp(event) {
  const headers = event.headers || {};
  const requestContext = event.requestContext || {};
  const directIp =
    requestContext.sourceIp ||
    requestContext.sourceIpV4 ||
    (requestContext.http && requestContext.http.sourceIp);

  if (directIp) return String(directIp).slice(0, 64);

  const forwardedFor = headers["x-forwarded-for"] || headers["X-Forwarded-For"] || "";
  if (forwardedFor) {
    const forwardedIps = forwardedFor
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (forwardedIps.length > 0) return forwardedIps[forwardedIps.length - 1].slice(0, 64);
  }

  return "unknown";
}

function checkRateLimit(key, windowMs, max) {
  const now = Date.now();
  if (now >= nextCleanup) {
    nextCleanup = now + 30000;
    for (const [id, record] of rateLimitMap) {
      if (now >= record.expires) rateLimitMap.delete(id);
    }
  }
  let record = rateLimitMap.get(key);
  if (!record || now >= record.expires) {
    // Do not evict pending login limits to accommodate fresh identities.
    if (!record && rateLimitMap.size >= MAX_RATE_KEYS) {
      return { allowed: false, retryAfterMs: nextCleanup - now };
    }
    record = { count: 0, expires: now + windowMs };
    rateLimitMap.set(key, record);
  }
  if (record.count >= max) return { allowed: false, retryAfterMs: record.expires - now };
  record.count++;
  return { allowed: true };
}

function tooMany(event, gate) {
  const response = jsonResponse(event, { error: "Rate limit exceeded" }, 429);
  response.headers["Retry-After"] = String(Math.max(1, Math.ceil(gate.retryAfterMs / 1000)));
  return response;
}

function limitChatReads(event, visitor, action, max, ipMax) {
  const ip = checkRateLimit(action + ":ip:" + getClientIp(event), 60000, ipMax);
  if (!ip.allowed) return tooMany(event, ip);
  const session = checkRateLimit(action + ":visitor:" + visitor.visitorId, 60000, max);
  return session.allowed ? null : tooMany(event, session);
}

function hashText(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest();
}

function safeEqualText(a, b) {
  return crypto.timingSafeEqual(hashText(a), hashText(b));
}

function base64urlEncode(value) {
  return Buffer.from(value).toString("base64url");
}

function base64urlDecode(value) {
  return Buffer.from(value, "base64url").toString("utf8");
}

function signToken(payload) {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("Missing APP_SESSION_SECRET");
  }

  const encodedPayload = base64urlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

function verifyToken(token, expectedType) {
  if (!token || typeof token !== "string") return null;

  const secret = getSessionSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSignature] = parts;
  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");

  if (!safeEqualText(providedSignature, expectedSignature)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64urlDecode(encodedPayload));
    if (!payload || payload.v !== TOKEN_VERSION) return null;
    if (expectedType && payload.type !== expectedType) return null;
    if (typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function createToken(type, extraPayload, ttlMs) {
  const now = Date.now();
  return signToken({
    ...extraPayload,
    type,
    iat: now,
    exp: now + ttlMs,
    v: TOKEN_VERSION,
  });
}

function getBearerToken(event) {
  const headers = event.headers || {};
  const authorization = headers.authorization || headers.Authorization || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function getVisitorSession(event) {
  return verifyToken(getBearerToken(event), "visitor");
}

function getAdminSession(event) {
  return verifyToken(getBearerToken(event), "admin");
}

function getPermitSession(event) {
  return verifyToken(getBearerToken(event), "permit");
}

function parseBody(event) {
  if (!event.body) return { value: {} };
  const headers = event.headers || {};
  const mediaType = headers["content-type"] || headers["Content-Type"] || "";
  if ((mediaType || getOrigin(event)) && !/^application\/json(?:\s*;|$)/i.test(mediaType)) {
    return { status: 415 };
  }

  if (typeof event.body !== "string") return { status: 400 };
  const limit = event.isBase64Encoded ? 4 * Math.ceil(MAX_REQUEST_BODY_LENGTH / 3) : MAX_REQUEST_BODY_LENGTH;
  if (event.body.length > limit) return { status: 413 };
  const raw = Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8");
  if (raw.length > MAX_REQUEST_BODY_LENGTH) return { status: 413 };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return { status: 400 };
    return { value };
  } catch {
    return { status: 400 };
  }
}

function getQuery(event) {
  return event.queryStringParameters || {};
}

function normalizeNickname(nickname) {
  const safeName = sanitize(String(nickname || "").trim().slice(0, MAX_NICKNAME_LENGTH));
  return safeName || "Anonymous";
}

function normalizeContent(content) {
  const trimmed = typeof content === "string" ? content.trim() : "";
  if (!trimmed) return "";
  if (trimmed.length > MAX_CONTENT_LENGTH) return null;
  return sanitize(trimmed);
}

function normalizePermitResource(resource) {
  const value = String(resource || DEFAULT_PERMIT_RESOURCE).trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) ? value : "";
}

function parseJsonEnvValue(raw) {
  if (!raw) return [];

  try {
    let source = raw;
    if (raw.startsWith("base64:")) {
      source = Buffer.from(raw.slice("base64:".length), "base64").toString("utf8");
    }

    let parsed = JSON.parse(source);
    if (typeof parsed === "string") {
      parsed = JSON.parse(parsed);
    }
    return parsed;
  } catch {
    return [];
  }
}

function normalizePermitItems(items) {
  if (!Array.isArray(items)) return [];

  return items
    .map((item) => ({
      name: String(item && item.name ? item.name : "").trim(),
      url: String(item && item.url ? item.url : "").trim(),
    }))
    .filter((item) => item.name && /^https:\/\//i.test(item.url));
}

function parseThingsItems() {
  return normalizePermitItems(parseJsonEnvValue(process.env.THINGS_CONTENT_JSON));
}

function parsePermitResources() {
  const resources = {};
  const legacyPermitCode = String(process.env.THINGS_PERMIT_CODE || "").trim();

  if (legacyPermitCode) {
    resources[DEFAULT_PERMIT_RESOURCE] = {
      code: legacyPermitCode,
      items: parseThingsItems(),
    };
  }

  const configuredResources = parseJsonEnvValue(process.env.PERMIT_RESOURCES_JSON);
  if (
    configuredResources &&
    typeof configuredResources === "object" &&
    !Array.isArray(configuredResources)
  ) {
    Object.keys(configuredResources).forEach((key) => {
      const resource = normalizePermitResource(key);
      const config = configuredResources[key] || {};
      const code = String(config.code || config.permitCode || "").trim();

      if (!resource || !code) return;

      resources[resource] = {
        code,
        items: normalizePermitItems(config.items || config.content),
      };
    });
  }

  return resources;
}

function normalizeAnalyticsVisitorId(visitorId) {
  return typeof visitorId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(visitorId) ? visitorId : "";
}

function normalizePagePath(pagePath) {
  const value = String(pagePath || "/").trim();
  if (!value) return "/";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 256) || "/";
}

function normalizeDocumentId(value) {
  const id = String(value || "").trim();
  return id.length <= MAX_DOCUMENT_ID_LENGTH && /^[A-Za-z0-9_-]+$/.test(id) ? id : "";
}

async function getAnalyticsStatsDoc(siteKey) {
  const result = await db
    .collection(ANALYTICS_STATS)
    .where({ siteKey })
    .limit(1)
    .get();

  return result.data[0] || null;
}

async function handleAnalyticsTrack(event) {
  const body = event.json;
  const visitorId = normalizeAnalyticsVisitorId(body.visitorId);
  const pagePath = normalizePagePath(body.pagePath);
  const siteKey = DEFAULT_SITE_KEY;
  if (!visitorId || body.siteKey !== siteKey) {
    return jsonResponse(event, { error: "Invalid analytics request" }, 400);
  }

  const ipGate = checkRateLimit(`analytics-ip:${getClientIp(event)}`, ANALYTICS_TRACK_WINDOW, ANALYTICS_TRACK_MAX_PER_IP);
  if (!ipGate.allowed) return tooMany(event, ipGate);
  // Bound DB work even when one instance sees many distinct clients.
  const burst = checkRateLimit("analytics:instance", 60000, ANALYTICS_MAX_PER_MINUTE);
  if (!burst.allowed) return tooMany(event, burst);
  const visitorGate = checkRateLimit(`analytics-visitor:${visitorId}`, ANALYTICS_TRACK_WINDOW, ANALYTICS_TRACK_MAX_PER_VISITOR);
  if (!visitorGate.allowed) return tooMany(event, visitorGate);

  const visitorHash = crypto
    .createHash("sha256")
    .update(`${siteKey}:${visitorId}`, "utf8")
    .digest("hex");
  const now = Date.now();

  const existingVisitor = await db
    .collection(ANALYTICS_VISITORS)
    .where({ siteKey, visitorHash })
    .limit(1)
    .get();

  const isNewVisitor = existingVisitor.data.length === 0;

  if (isNewVisitor) {
    await db.collection(ANALYTICS_VISITORS).add({
      siteKey,
      visitorHash,
      firstSeenAt: now,
      lastSeenAt: now,
      lastPath: pagePath,
    });
  } else {
    await db.collection(ANALYTICS_VISITORS).doc(existingVisitor.data[0]._id).update({
      lastSeenAt: now,
      lastPath: pagePath,
    });
  }

  const currentStats = await getAnalyticsStatsDoc(siteKey);
  let uv;
  let pv;

  if (!currentStats) {
    uv = 1;
    pv = 1;
    await db.collection(ANALYTICS_STATS).add({
      siteKey,
      uv,
      pv,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    uv = Number(currentStats.uv || 0) + (isNewVisitor ? 1 : 0);
    pv = Number(currentStats.pv || 0) + 1;
    await db.collection(ANALYTICS_STATS).doc(currentStats._id).update({
      uv,
      pv,
      updatedAt: now,
    });
  }

  return jsonResponse(event, {
    ok: true,
    siteKey,
    uv,
    pv,
    isNewVisitor,
  });
}

async function handleVisitorSession(event) {
  const gate = checkRateLimit("session:" + getClientIp(event), 60000, 60);
  if (!gate.allowed) return tooMany(event, gate);
  const token = createToken(
    "visitor",
    { visitorId: crypto.randomUUID() },
    VISITOR_TOKEN_TTL_MS
  );

  return jsonResponse(event, { ok: true, token });
}

async function handleCheckNickname(event) {
  const visitor = getVisitorSession(event);
  if (!visitor) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }
  const limited = limitChatReads(event, visitor, "nickname", 12, 180);
  if (limited) return limited;

  const body = event.json;
  const nickname = String(body.nickname || "").trim();

  if (!nickname) {
    return jsonResponse(event, { error: "nickname is required" }, 400);
  }

  const safeName = sanitize(nickname.slice(0, MAX_NICKNAME_LENGTH));
  const existing = await db
    .collection(CONVERSATIONS)
    .where({ nickname: safeName, visitorId: _.neq(visitor.visitorId) })
    .limit(1)
    .get();

  return jsonResponse(event, {
    ok: true,
    taken: existing.data.length > 0,
  });
}

async function handleSend(event) {
  const visitor = getVisitorSession(event);
  if (!visitor) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const body = event.json;
  const safeContent = normalizeContent(body.content);
  if (safeContent === null) {
    return jsonResponse(event, { error: "Content too long" }, 400);
  }
  if (!safeContent) {
    return jsonResponse(event, { error: "content is required" }, 400);
  }

  const visitorRate = checkRateLimit(
    `send:${visitor.visitorId}`,
    MESSAGE_RATE_LIMIT_WINDOW,
    MESSAGE_RATE_LIMIT_MAX
  );
  const ipRate = checkRateLimit(
    `send-ip:${getClientIp(event)}`,
    MESSAGE_RATE_LIMIT_WINDOW,
    MESSAGE_RATE_LIMIT_MAX * 2
  );

  if (!visitorRate.allowed || !ipRate.allowed) {
    return tooMany(event, visitorRate.allowed ? ipRate : visitorRate);
  }

  const safeName = normalizeNickname(body.nickname);
  const now = Date.now();

  const convResult = await db
    .collection(CONVERSATIONS)
    .where({ visitorId: visitor.visitorId })
    .limit(1)
    .get();

  let conversationId;

  if (convResult.data.length === 0) {
    const addResult = await db.collection(CONVERSATIONS).add({
      visitorId: visitor.visitorId,
      nickname: safeName,
      createdAt: now,
      lastMessageAt: now,
      unreadByAdmin: 1,
      unreadByVisitor: 0,
    });
    conversationId = addResult.id;
  } else {
    conversationId = convResult.data[0]._id;
    await db.collection(CONVERSATIONS).doc(conversationId).update({
      lastMessageAt: now,
      unreadByAdmin: _.inc(1),
      nickname: safeName,
    });
  }

  await db.collection(MESSAGES).add({
    conversationId,
    sender: "visitor",
    content: safeContent,
    createdAt: now,
  });

  return jsonResponse(event, { ok: true, conversationId });
}

async function handlePoll(event) {
  const visitor = getVisitorSession(event);
  if (!visitor) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }
  const limited = limitChatReads(event, visitor, "poll", 30, 600);
  if (limited) return limited;

  const convResult = await db
    .collection(CONVERSATIONS)
    .where({ visitorId: visitor.visitorId })
    .limit(1)
    .get();

  if (convResult.data.length === 0) {
    return jsonResponse(event, { conversation: null, messages: [] });
  }

  const conv = convResult.data[0];

  if (conv.unreadByVisitor > 0) {
    await db.collection(CONVERSATIONS).doc(conv._id).update({
      unreadByVisitor: 0,
    });
  }

  const msgResult = await db
    .collection(MESSAGES)
    .where({ conversationId: conv._id })
    .orderBy("createdAt", "asc")
    .limit(200)
    .get();

  return jsonResponse(event, {
    conversation: {
      id: conv._id,
      nickname: conv.nickname,
      unreadByVisitor: conv.unreadByVisitor,
    },
    messages: msgResult.data.map((message) => ({
      id: message._id,
      sender: message.sender,
      content: message.content,
      createdAt: message.createdAt,
    })),
  });
}

async function handleAdminAuth(event) {
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    return jsonResponse(event, { error: "ADMIN_PASSWORD is not configured" }, 503);
  }

  const gate = checkRateLimit(
    `admin-auth:${getClientIp(event)}`,
    ADMIN_AUTH_WINDOW,
    ADMIN_AUTH_MAX
  );
  if (!gate.allowed) {
    return tooMany(event, gate);
  }

  const body = event.json;
  const password = String(body.password || "");
  if (!password) {
    return jsonResponse(event, { error: "password is required" }, 400);
  }

  if (!safeEqualText(password, adminPassword)) {
    await delay(800);
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const token = createToken("admin", {}, ADMIN_TOKEN_TTL_MS);
  return jsonResponse(event, { ok: true, token, expiresInMs: ADMIN_TOKEN_TTL_MS });
}

async function conversationExists(conversationId) {
  const result = await db.collection(CONVERSATIONS).doc(conversationId).get();
  return Boolean(result.data && result.data.length > 0);
}

async function handleAdminConversations(event) {
  const admin = getAdminSession(event);
  if (!admin) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const result = await db
    .collection(CONVERSATIONS)
    .orderBy("lastMessageAt", "desc")
    .limit(100)
    .get();

  return jsonResponse(event, {
    conversations: result.data.map((conversation) => ({
      id: conversation._id,
      nickname: conversation.nickname,
      lastMessageAt: conversation.lastMessageAt,
      unreadByAdmin: conversation.unreadByAdmin,
      createdAt: conversation.createdAt,
    })),
  });
}

async function handleAdminMessages(event) {
  const admin = getAdminSession(event);
  if (!admin) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const { conversationId } = getQuery(event);
  const safeConversationId = normalizeDocumentId(conversationId);
  if (!safeConversationId) {
    return jsonResponse(event, { error: "conversationId is required" }, 400);
  }

  if (!(await conversationExists(safeConversationId))) {
    return jsonResponse(event, { error: "Conversation not found" }, 404);
  }

  await db.collection(CONVERSATIONS).doc(safeConversationId).update({
    unreadByAdmin: 0,
  });

  const result = await db
    .collection(MESSAGES)
    .where({ conversationId: safeConversationId })
    .orderBy("createdAt", "asc")
    .limit(200)
    .get();

  return jsonResponse(event, {
    messages: result.data.map((message) => ({
      id: message._id,
      sender: message.sender,
      content: message.content,
      createdAt: message.createdAt,
    })),
  });
}

async function handleAdminReply(event) {
  const admin = getAdminSession(event);
  if (!admin) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const body = event.json;
  const conversationId = normalizeDocumentId(body.conversationId);
  const safeContent = normalizeContent(body.content);

  if (safeContent === null) {
    return jsonResponse(event, { error: "Content too long" }, 400);
  }
  if (!conversationId || !safeContent) {
    return jsonResponse(event, { error: "conversationId and content are required" }, 400);
  }

  if (!(await conversationExists(conversationId))) {
    return jsonResponse(event, { error: "Conversation not found" }, 404);
  }

  const now = Date.now();

  await db.collection(MESSAGES).add({
    conversationId,
    sender: "admin",
    content: safeContent,
    createdAt: now,
  });

  await db.collection(CONVERSATIONS).doc(conversationId).update({
    lastMessageAt: now,
    unreadByVisitor: _.inc(1),
  });

  return jsonResponse(event, { ok: true });
}

async function handlePermitAuth(event) {
  const body = event.json;
  const resource = normalizePermitResource(body.resource);
  const code = String(body.code || "").trim();
  const resources = parsePermitResources();
  const permitConfig = resource ? resources[resource] : null;

  if (!resource) {
    return jsonResponse(event, { error: "resource is invalid" }, 400);
  }

  if (!permitConfig || !permitConfig.code) {
    return jsonResponse(event, { error: "permit resource is not configured" }, 503);
  }

  const gate = checkRateLimit(
    `permit-auth:${resource}:${getClientIp(event)}`,
    PERMIT_AUTH_WINDOW,
    PERMIT_AUTH_MAX
  );
  if (!gate.allowed) {
    return tooMany(event, gate);
  }

  if (!code) {
    return jsonResponse(event, { error: "code is required" }, 400);
  }

  if (code.length > MAX_PERMIT_CODE_LENGTH) {
    return jsonResponse(event, { error: "code is too long" }, 400);
  }

  if (!safeEqualText(code, permitConfig.code)) {
    await delay(500);
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const token = createToken("permit", { resource }, PERMIT_TOKEN_TTL_MS);
  return jsonResponse(event, { ok: true, token, expiresInMs: PERMIT_TOKEN_TTL_MS });
}

async function handlePermitContent(event) {
  const query = getQuery(event);
  const resource = normalizePermitResource(query.resource);
  const permit = getPermitSession(event);
  if (!resource || !permit || permit.resource !== resource) {
    return jsonResponse(event, { error: "Unauthorized" }, 401);
  }

  const resources = parsePermitResources();
  const permitConfig = resources[resource];
  const items = permitConfig ? permitConfig.items : [];
  if (items.length === 0) {
    return jsonResponse(event, { error: "No protected content configured" }, 503);
  }

  return jsonResponse(event, { ok: true, items });
}

exports.main = async (event) => {
  const method = event.httpMethod || "GET";
  const path = event.path || "";

  const origin = getOrigin(event);
  const browserOnly = path === "/analytics/track" || path === "/visitor/session";
  if ((origin || browserOnly) && !getAllowedOrigins().includes(origin)) {
    return jsonResponse(event, { error: "Forbidden" }, 403);
  }

  if (method === "OPTIONS") {
    return jsonResponse(event, { ok: true });
  }

  const routes = {
    "POST /analytics/track": handleAnalyticsTrack,
    "POST /visitor/session": handleVisitorSession,
    "POST /check-nickname": handleCheckNickname,
    "POST /send": handleSend,
    "GET /poll": handlePoll,
    "POST /admin/auth": handleAdminAuth,
    "GET /admin/conversations": handleAdminConversations,
    "GET /admin/messages": handleAdminMessages,
    "POST /admin/reply": handleAdminReply,
    "POST /permit/auth": handlePermitAuth,
    "GET /permit/content": handlePermitContent,
  };

  const routeKey = `${method} ${path}`;
  const handler = routes[routeKey];

  if (!handler) {
    return jsonResponse(event, { error: "Not found" }, 404);
  }

  try {
    if (method === "POST") {
      const parsed = parseBody(event);
      if (parsed.status) return jsonResponse(event, { error: "Invalid request body" }, parsed.status);
      return await handler({ ...event, json: parsed.value });
    }
    return await handler(event);
  } catch (error) {
    console.error("Handler error:", error);
    return jsonResponse(event, { error: "Internal server error" }, 500);
  }
};
