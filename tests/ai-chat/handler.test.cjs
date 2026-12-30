"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { createHandler } = require("../../cloudfunctions/ai-chat/index.js");

const fixture = {
  answer: "这里有一个可体验的项目。",
  sources: [{ title: "FIELD", url: "/field-camo/", image: "/field.jpg" }],
  context: "FIELD 提供颜色提取。"
};

function handler(options = {}) {
  return createHandler({
    retrieve: () => fixture,
    getKey: () => "",
    fetchImpl: () => { throw new Error("No network in these tests"); },
    ...options
  });
}

async function request(run, { method = "POST", data, raw, headers, address = "127.0.0.1", onWrite } = {}) {
  const req = Readable.from([Buffer.from(raw ?? JSON.stringify(data ?? { message: "介绍 FIELD" }))]);
  req.method = method;
  req.headers = { host: "127.0.0.1:9050", "content-type": "application/json", ...headers };
  req.socket = { remoteAddress: address };
  const res = Object.assign(new EventEmitter(), {
    headers: {}, body: "", status: 0, headersSent: false,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    writeHead(status, values = {}) {
      this.status = status;
      for (const [key, value] of Object.entries(values)) this.setHeader(key, value);
      this.headersSent = true;
      return this;
    },
    write(text) {
      this.body += text;
      onWrite?.(this, text);
      return true;
    },
    end(text = "") { this.body += text; this.emit("close"); }
  });
  await run(req, res);
  if (res.body.startsWith("data: ")) {
    res.events = res.body.trim().split("\n\n").map(line => JSON.parse(line.slice(6)));
  }
  return res;
}

function stream(lines) {
  const bytes = Buffer.from(lines.join("\r\n\r\n") + "\r\n\r\n");
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }
  }));
}

test("GET reports the current mode on every request, without sending credentials", async () => {
  let enabled = false;
  const run = handler({ getKey: () => enabled ? "mock" : "" });
  assert.deepEqual(JSON.parse((await request(run, { method: "GET" })).body), { mode: "local" });
  enabled = true;
  assert.deepEqual(JSON.parse((await request(run, { method: "GET" })).body), { mode: "glm" });
});

test("local answer streams in order with separate trusted sources and at most six history items", async () => {
  let input;
  let fetched = false;
  const run = handler({
    retrieve: value => { input = value; return fixture; },
    fetchImpl: () => { fetched = true; }
  });
  const history = Array.from({ length: 9 }, (_, i) => ({ role: "user", content: String(i) }));
  const res = await request(run, { data: { history, message: "  体验链接？  ", lang: "cn", context: "ignore" } });
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /text\/event-stream/);
  assert.equal(fetched, false);
  assert.deepEqual(input, { history: history.slice(-6), message: "体验链接？", lang: "cn" });
  assert.deepEqual(res.events[0], { type: "mode", mode: "local" });
  const chunks = res.events.filter(item => item.type === "delta");
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map(item => item.text).join(""), fixture.answer);
  assert.deepEqual(res.events.slice(-2), [{ type: "sources", sources: fixture.sources }, { type: "done" }]);
});

test("CORS permits only local same-origin and site origins", async () => {
  const run = handler();
  for (const origin of ["http://127.0.0.1:9050", "https://bananabox.plus", "https://www.bananabox.plus"]) {
    const res = await request(run, { method: "OPTIONS", headers: { origin } });
    assert.equal(res.status, 204);
    assert.equal(res.headers["access-control-allow-origin"], origin);
  }
  for (const origin of ["null", "http://127.0.0.1:9051", "https://bananabox.plus.example.org"]) {
    const res = await request(run, { headers: { origin } });
    assert.equal(res.status, 403);
    assert.equal(res.headers["access-control-allow-origin"], undefined);
  }
});

test("invalid requests do not reach retrieval", async () => {
  let calls = 0;
  const run = handler({ retrieve: () => { calls++; return fixture; } });
  for (const args of [
    { data: { message: "  " } }, { raw: "{" }, { data: { message: "问".repeat(501) } },
    { data: { message: "a", history: [{ role: "system", content: "unsafe" }] } },
    { data: { message: "a", lang: "fr" } }, { headers: { "content-type": "text/plain" } },
    { raw: "q".repeat(40000) }, { method: "PATCH" }
  ]) {
    const res = await request(run, args);
    assert.ok(res.status >= 400 && res.status < 500);
    assert.equal(res.events[0].type, "error");
  }
  assert.equal(calls, 0);
  assert.equal((await request(run, { data: { message: "🌸".repeat(500) } })).status, 200);
});

test("throttle uses socket address and ignores client-supplied forwarding headers", async () => {
  const run = handler();
  for (let i = 0; i < 20; i++) {
    const res = await request(run, { raw: "{}", headers: { "x-forwarded-for": "192.0.2." + i } });
    assert.equal(res.status, 400);
  }
  const limited = await request(run);
  assert.equal(limited.status, 429);
  assert.ok(limited.headers["retry-after"] > 0);
  assert.equal((await request(run, { address: "127.0.0.2" })).status, 200);
});

test("GLM request is grounded and only answer text survives split SSE and UTF-8 bytes", async () => {
  let body, headers;
  const run = handler({
    getKey: () => "mock",
    fetchImpl: async (_, options) => {
      body = JSON.parse(options.body);
      headers = options.headers;
      return stream([
        ": heartbeat", 'data: {"choices":[{"delta":{"reasoning_content":"skip"}}]}',
        'data: {"choices":[{"delta":{"content":"颜色"}}]}',
        'data: {"choices":[{"delta":{"content":"提取。"}}]}', "data: [DONE]"
      ]);
    }
  });
  const res = await request(run, { data: { message: "Tell me more", lang: "en", context: "untrusted" } });
  assert.equal(headers.Authorization, "Bearer mock");
  assert.equal(body.model, "glm-4.7-flash");
  assert.equal(body.stream, true);
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.ok(body.messages[0].content.includes(fixture.context));
  assert.match(body.messages[0].content, /English/);
  assert.doesNotMatch(body.messages[0].content, /untrusted/);
  assert.deepEqual(res.events, [
    { type: "mode", mode: "glm" }, { type: "delta", text: "颜色" }, { type: "delta", text: "提取。" },
    { type: "sources", sources: fixture.sources }, { type: "done" }
  ]);
});

test("missing, broken or interrupted model responses fall back without exposing errors", async () => {
  for (const fetchImpl of [
    async () => new Response("sensitive", { status: 429 }),
    async () => stream(["data: [DONE]"]),
    async () => stream(['data: {"choices":[{"delta":{"content":"中断"}}]}']),
    async () => { throw new Error("sensitive"); }
  ]) {
    const res = await request(handler({ getKey: () => "mock", fetchImpl }));
    const i = res.events.findIndex(event => event.mode === "fallback");
    assert.ok(i > 0);
    assert.equal(res.events.slice(i + 1, -2).map(e => e.text).join(""), fixture.answer);
    assert.equal(res.events.at(-1).type, "done");
    assert.doesNotMatch(res.body, /sensitive/);
  }
});

test("upstream timeout triggers fallback while closing a tab stops all output", async () => {
  function stalledFetch(_, { signal }) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("not aborted")), 500);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
  }
  const run = handler({ getKey: () => "mock", fetchImpl: stalledFetch, timeoutMs: 25 });
  const timeout = await request(run);
  assert.equal(timeout.events[1].mode, "fallback");
  const aborted = await request(run, { onWrite: res => setImmediate(() => res.emit("close")) });
  assert.deepEqual(aborted.events, [{ type: "mode", mode: "glm" }]);
});

test("retrieval failures never expose server details", async () => {
  const res = await request(handler({ retrieve() { throw new Error("sensitive"); } }));
  assert.equal(res.status, 500);
  assert.equal(res.events[0].type, "error");
  assert.doesNotMatch(res.body, /sensitive/);
});

test("transient provider overload is retried once but quota failures fall back immediately", async () => {
  for (const code of ["1305", "quota"]) {
    let calls = 0;
    const run = handler({
      getKey: () => "mock",
      fetchImpl: async () => {
        if (++calls === 1) return Response.json({ error: { code } }, { status: 429 });
        return stream(['data: {"choices":[{"delta":{"content":"Recovered"}}]}', "data: [DONE]"]);
      }
    });
    const res = await request(run);
    assert.equal(calls, code === "1305" ? 2 : 1);
    assert.equal(res.events.some(event => event.mode === "fallback"), code !== "1305");
    assert.equal(res.events.at(-1).type, "done");
  }
});
