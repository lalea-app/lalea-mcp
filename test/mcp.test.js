import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  fixSubtitles,
  mergeDualSubtitles,
  parseTimestamp,
  formatTimestamp,
  stripFormatting,
  MAX_MATCHES_PER_CUE,
} from "../src/subtitles.js";
import { LaleaClient, validateBaseUrl } from "../src/lalea_client.js";
import { createMcpHandler, startStdioServer } from "../src/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, "../bin/lalea-mcp.js");

test("parseTimestamp and formatTimestamp handle SRT and VTT formats", () => {
  assert.equal(parseTimestamp("00:01:02,345"), 62345);
  assert.equal(parseTimestamp("01:02.345"), 62345);
  assert.equal(parseTimestamp("00:00:05.5"), 5500);
  assert.equal(parseTimestamp("bad"), null);
  assert.equal(parseTimestamp("00:65:00,000"), null);

  assert.equal(formatTimestamp(62345, "srt"), "00:01:02,345");
  assert.equal(formatTimestamp(62345, "vtt"), "00:01:02.345");
  assert.equal(formatTimestamp(-100, "srt"), "00:00:00,000");
});

test("stripFormatting is linear-time on unclosed tags", () => {
  const unclosedHtml = "<a".repeat(25000);
  const unclosedAss = "{\\an8".repeat(25000);
  const t0 = performance.now();
  const r1 = stripFormatting(unclosedHtml);
  const r2 = stripFormatting(unclosedAss);
  const elapsedMs = performance.now() - t0;
  assert.equal(r1.length, unclosedHtml.length);
  assert.equal(r2.length, unclosedAss.length);
  assert.ok(elapsedMs < 500, `Expected linear runtime, took ${elapsedMs}ms`);
});

test("fix_subtitles cleans BOM, tags, entities, inverted times, overlaps, and converts to VTT", () => {
  const dirty = [
    "\uFEFF99",
    "00:00:05,000 --> 00:00:02,000",
    "{\\an8}<i>Hello &amp; welcome!</i>",
    "",
    "2",
    "00:00:04,000 --> 00:00:06,000",
    "<c.yellow>Second line</c>",
    "",
    "3",
    "00:00:07,000 --> 00:00:07,050",
    "Short cue",
    "",
    "4",
    "00:00:08,000 --> 00:00:09,000",
    "<i>   </i>",
  ].join("\r\n");

  const res = fixSubtitles({ subtitles: dirty, output_format: "srt", min_duration_ms: 250 });
  assert.equal(res.format, "srt");
  assert.equal(res.stats.input_cues, 4);
  assert.equal(res.stats.output_cues, 3);
  assert.equal(res.stats.removed_empty, 1);
  assert.equal(res.stats.tags_stripped_cues, 3);
  assert.equal(res.stats.overlaps_fixed, 1);
  assert.equal(res.stats.timestamps_repaired, 2);
  assert.match(res.content, /1\n00:00:02,000 --> 00:00:04,000\nHello & welcome!/);
  assert.match(res.content, /2\n00:00:04,000 --> 00:00:06,000\nSecond line/);
  assert.match(res.content, /3\n00:00:07,000 --> 00:00:07,250\nShort cue/);

  const vtt = fixSubtitles({ subtitles: dirty, output_format: "vtt", shift_ms: 1000 });
  assert.ok(vtt.content.startsWith("WEBVTT\n\n"));
  assert.match(vtt.content, /00:00:03\.000 --> 00:00:05\.000\nHello & welcome!/);
});

test("fix_subtitles resolves simultaneous and tightly packed overlaps without breaking min_duration_ms", () => {
  const simultaneous = [
    "1",
    "00:00:01,000 --> 00:00:03,000",
    "Speaker A",
    "",
    "2",
    "00:00:01,000 --> 00:00:04,000",
    "Speaker B",
    "",
    "3",
    "00:00:01,050 --> 00:00:02,000",
    "Speaker C",
  ].join("\n");

  const res = fixSubtitles({ subtitles: simultaneous, min_duration_ms: 200 });
  assert.equal(res.stats.output_cues, 2);
  assert.match(res.content, /1\n00:00:01,000 --> 00:00:01,200\nSpeaker A\nSpeaker B/);
  assert.match(res.content, /2\n00:00:01,200 --> 00:00:02,000\nSpeaker C/);
});

test("merge_dual_subtitles merges overlapping SRT/VTT cues and caps per-cue matches", () => {
  const primary = [
    "WEBVTT",
    "",
    "NOTE sample comment",
    "",
    "00:00:01.000 --> 00:00:03.000 align:start",
    "<i>Good morning!</i>",
    "",
    "00:00:05.000 --> 00:00:07.000",
    "How are you?",
  ].join("\n");

  const secondary = [
    "1",
    "00:00:01,200 --> 00:00:02,800",
    "Buenos dias!",
    "",
    "2",
    "00:00:07,200 --> 00:00:08,500",
    "Como estas?",
    "",
    "3",
    "00:00:20,000 --> 00:00:22,000",
    "Solo secundario",
  ].join("\n");

  const merged = mergeDualSubtitles({
    primary,
    secondary,
    max_gap_ms: 500,
    include_unmatched: false,
  });
  assert.equal(merged.stats.primary_cues, 2);
  assert.equal(merged.stats.secondary_cues, 3);
  assert.equal(merged.stats.matched_cues, 2);
  assert.equal(merged.stats.output_cues, 2);
  assert.match(merged.srt, /1\n00:00:01,000 --> 00:00:03,000\nGood morning!\nBuenos dias!/);
  assert.match(merged.srt, /2\n00:00:05,000 --> 00:00:07,000\nHow are you\?\nComo estas\?/);

  const withUnmatched = mergeDualSubtitles({
    primary,
    secondary,
    max_gap_ms: 500,
    include_unmatched: true,
  });
  assert.equal(withUnmatched.stats.unmatched_secondary_added, 1);
  assert.equal(withUnmatched.stats.output_cues, 3);

  // Per-cue match cap prevents memory amplification when one broad cue overlaps many lines
  const broadPrimary = "1\n00:00:00,000 --> 00:10:00,000\nBroad line\n";
  const manySecondary = Array.from({ length: 20 }, (_, i) =>
    `${i + 1}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i + 1).padStart(2, "0")},000\nSec ${i}\n`
  ).join("\n");
  const capped = mergeDualSubtitles({ primary: broadPrimary, secondary: manySecondary });
  const secLinesInCue = capped.srt.trim().split("\n").slice(3);
  assert.equal(secLinesInCue.length, MAX_MATCHES_PER_CUE);
});

test("strict schema validation rejects unknown fields and non-boolean flags", async () => {
  assert.throws(
    () => fixSubtitles({ subtitles: "1\n00:00:01,000 --> 00:00:02,000\nHi\n", strip_tags: "false" }),
    /strip_tags must be a boolean/
  );
  assert.throws(
    () => mergeDualSubtitles({ primary: "", secondary: "", extra: 1 }),
    /Unknown argument "extra"/
  );

  const handle = createMcpHandler({
    apiKey: "lmcp_" + "a".repeat(24),
    baseUrl: "http://127.0.0.1:9999",
  });
  const res = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "get_my_vocab", arguments: { search: "hola" } },
  });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Unknown argument "search"/);

  const unknownTool = await handle({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "does_not_exist", arguments: {} },
  });
  assert.equal(unknownTool.error.code, -32602);
});

test("validateBaseUrl and LaleaClient reject insecure URLs, invalid keys, and newline injection", async () => {
  assert.equal(validateBaseUrl("https://lalea.app/"), "https://lalea.app");
  assert.equal(validateBaseUrl("http://127.0.0.1:8110/"), "http://127.0.0.1:8110");
  assert.throws(() => validateBaseUrl("http://example.com"), /https:\/\//);
  assert.throws(() => validateBaseUrl("https://user:pass@lalea.app"), /credentials/);

  const noKey = new LaleaClient({ apiKey: "", baseUrl: "http://127.0.0.1:9999" });
  await assert.rejects(() => noKey.getStats(), /LALEA_API_KEY is not set/);

  const newlineKey = new LaleaClient({
    apiKey: "lmcp_" + "a".repeat(20) + "\r\nX-Injected: 1",
    baseUrl: "http://127.0.0.1:9999",
  });
  await assert.rejects(
    () => newlineKey.getStats(),
    (err) => {
      assert.match(err.message, /valid read-only Lalea MCP key/);
      assert.doesNotMatch(err.message, /aaaaaaaa/);
      return true;
    }
  );

  const good = new LaleaClient({ apiKey: "lmcp_" + "0".repeat(24), baseUrl: "http://127.0.0.1:9999" });
  await assert.rejects(() => good.getStats({ day: "2026-02-30" }), /Invalid calendar date/);
  await assert.rejects(() => good.getDueWords({ limit: 99 }), /between 1 and 50/);
  await assert.rejects(() => good.getVocab({ sec: "admin" }), /sec must be one of/);
});

test("LaleaClient timeout covers delayed response body reads", async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"partial":');
    // Intentionally keep body open longer than client timeout
    setTimeout(() => {
      if (!res.destroyed) res.end("true}");
    }, 300);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const client = new LaleaClient({
      apiKey: "lmcp_" + "b".repeat(24),
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 40,
    });
    await assert.rejects(() => client.getStats(), /timed out after 40ms/);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test("JSON-RPC 2.0 validation, batch requests (2025-03-26), and stdio per-line framing", async () => {
  const handle = createMcpHandler({ apiKey: "", baseUrl: "http://127.0.0.1:9999" });

  // Invalid objects return -32600 instead of null
  const emptyObj = await handle({});
  assert.equal(emptyObj.error.code, -32600);

  // Invalid id type returns -32600
  const badId = await handle({ jsonrpc: "2.0", id: { nested: 1 }, method: "ping" });
  assert.equal(badId.error.code, -32600);

  // initialize without params returns -32602
  const badInit = await handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.equal(badInit.error.code, -32602);

  // Batch support for MCP 2025-03-26
  const batchRes = await handle([
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "ping" },
  ]);
  assert.ok(Array.isArray(batchRes));
  assert.equal(batchRes.length, 2);
  assert.equal(batchRes[0].result.protocolVersion, "2025-03-26");
  assert.deepEqual(batchRes[1].result, {});

  // Empty batch returns -32600
  const emptyBatch = await handle([]);
  assert.equal(emptyBatch.error.code, -32600);

  // Stdio framing: two valid lines in one chunk whose sum exceeds maxLineBytes both succeed,
  // and one oversized line emits -32600 while preserving the following valid line.
  const input = new PassThrough();
  const output = new PassThrough();
  let outStr = "";
  output.on("data", (d) => {
    outStr += d.toString("utf8");
  });

  const srv = startStdioServer({ input, output, maxLineBytes: 60 });
  const line1 = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
  const line2 = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" });
  assert.ok(line1.length < 60 && line1.length + line2.length > 60);

  input.write(`${line1}\n${line2}\n`);
  input.write("x".repeat(120) + "\n");
  input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);
  input.end();
  await srv.whenIdle();

  const msgs = outStr
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(msgs.length, 4);
  assert.deepEqual(msgs.find((m) => m.id === 1)?.result, {});
  assert.deepEqual(msgs.find((m) => m.id === 2)?.result, {});
  assert.equal(msgs.find((m) => m.error)?.error.code, -32600);
  assert.deepEqual(msgs.find((m) => m.id === 3)?.result, {});
});

test("MCP handler calls all 3 Lalea read-only endpoints against mock HTTP server", async () => {
  const seen = [];
  const validKey = "lmcp_" + "t".repeat(24);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    seen.push({ method: req.method, path: url.pathname, query: url.search });

    if (req.headers.authorization !== `Bearer ${validKey}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "auth" }));
      return;
    }

    if (url.pathname === "/api/mcp/stats") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          learning_lang: "es",
          languages: ["es", "en"],
          counts: { es: { learn: 12, known: 45 } },
          due_by_lang: { es: 4, en: 0 },
          total_learning: 12,
          streak: { days: 5, done: true },
        })
      );
      return;
    }

    if (url.pathname === "/api/mcp/due") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          lang: url.searchParams.get("lang") || "es",
          due_total: 1,
          count: 1,
          items: [
            {
              term: "amanecer",
              translation: "dawn",
              status: "learn",
              mem: 2,
              scene: { line: "Esperamos hasta el amanecer.", title: "Sample Film" },
            },
          ],
        })
      );
      return;
    }

    if (url.pathname === "/api/mcp/vocab") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          lang: "es",
          sec: url.searchParams.get("sec") || "learn",
          page: Number(url.searchParams.get("page") || 1),
          limit: Number(url.searchParams.get("limit") || 30),
          total: 1,
          items: [{ term: "amanecer", translation: "dawn", seen: 3 }],
        })
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const handle = createMcpHandler({ apiKey: validKey, baseUrl });

    const rStats = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_my_stats", arguments: { day: "2026-12-26" } },
    });
    assert.equal(rStats.result.isError, undefined);
    const statsData = JSON.parse(rStats.result.content[0].text);
    assert.equal(statsData.learning_lang, "es");
    assert.equal(statsData.due_by_lang.es, 4);

    const rDue = await handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_due_words", arguments: { lang: "es", limit: 10 } },
    });
    const dueData = JSON.parse(rDue.result.content[0].text);
    assert.equal(dueData.items[0].term, "amanecer");

    const rVocab = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_my_vocab", arguments: { lang: "es", sec: "learn", q: "aman", page: 1, limit: 5 } },
    });
    const vocabData = JSON.parse(rVocab.result.content[0].text);
    assert.equal(vocabData.total, 1);

    assert.equal(seen.length, 3);
    assert.ok(seen.every((s) => s.method === "GET"));

    // Verify 401 does not leak raw token
    const badHandle = createMcpHandler({
      apiKey: "lmcp_" + "x".repeat(24),
      baseUrl,
    });
    const rBad = await badHandle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_my_stats", arguments: {} },
    });
    assert.equal(rBad.result.isError, true);
    assert.match(rBad.result.content[0].text, /401/);
    assert.doesNotMatch(rBad.result.content[0].text, /lmcp_xxx/);
  } finally {
    server.close();
  }
});

test("live stdio JSON-RPC smoke test spawns bin/lalea-mcp.js end-to-end", async () => {
  const child = spawn(process.execPath, [BIN_PATH], {
    env: { ...process.env, LALEA_API_KEY: "" },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const responses = [];
  let buf = "";
  let stderrText = "";
  child.stderr.on("data", (d) => {
    stderrText += d.toString("utf8");
  });

  const waitForCount = (n) =>
    new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Timed out waiting for ${n} responses; got ${responses.length}`)),
        5000
      );
      const check = () => {
        if (responses.length >= n) {
          clearTimeout(timeout);
          resolve();
        }
      };
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let idx;
        while ((idx = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) responses.push(JSON.parse(line));
        }
        check();
      });
      check();
    });

  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "ping" });
  send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  send({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "merge_dual_subtitles",
      arguments: {
        primary: "1\n00:00:01,000 --> 00:00:02,500\nHello world\n",
        secondary: "1\n00:00:01,100 --> 00:00:02,400\nHola mundo\n",
      },
    },
  });
  send({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "get_my_stats",
      arguments: {},
    },
  });

  await waitForCount(5);
  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));

  assert.equal(stderrText, "");
  assert.equal(responses[0].id, 1);
  assert.equal(responses[0].result.protocolVersion, "2024-11-05");
  assert.equal(responses[0].result.serverInfo.name, "lalea-mcp");

  assert.equal(responses[1].id, 2);
  assert.deepEqual(responses[1].result, {});

  assert.equal(responses[2].id, 3);
  assert.equal(responses[2].result.tools.length, 5);

  assert.equal(responses[3].id, 4);
  const merged = JSON.parse(responses[3].result.content[0].text);
  assert.match(merged.srt, /Hello world\nHola mundo/);

  assert.equal(responses[4].id, 5);
  assert.equal(responses[4].result.isError, true);
  assert.match(responses[4].result.content[0].text, /LALEA_API_KEY is not set/);
});
