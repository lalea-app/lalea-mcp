const DEFAULT_BASE_URL = "https://lalea.app";
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ACCOUNT_URL = "https://lalea.app/account?utm_source=mcp_cli#mcpCard";
const KEY_RE = /^lmcp_[A-Za-z0-9_-]{16,128}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/;

function redactTokens(message) {
  return String(message || "").replace(/lmcp_[^\s"'`]+/gi, "lmcp_[REDACTED]");
}

function assertNoUnknownKeys(obj, allowed, toolName) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown argument "${key}" for ${toolName}.`);
    }
  }
}

export function validateBaseUrl(rawUrl) {
  const input = (rawUrl || DEFAULT_BASE_URL).trim();
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Invalid LALEA_BASE_URL. Expected an https:// URL.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("LALEA_BASE_URL must not contain embedded credentials.");
  }
  const isLocal =
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "localhost" ||
    parsed.hostname === "::1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error(
      "LALEA_BASE_URL must use https:// (http:// is only allowed for localhost)."
    );
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function assertIsoDay(day) {
  if (day === undefined) return undefined;
  if (typeof day !== "string" || !DAY_RE.test(day.trim())) {
    throw new Error('day must be in YYYY-MM-DD format (for example, "2026-12-26").');
  }
  const s = day.trim();
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date for day: ${s}`);
  }
  return s;
}

function assertLang(lang) {
  if (lang === undefined) return undefined;
  if (typeof lang !== "string" || !LANG_RE.test(lang.trim())) {
    throw new Error(
      'lang must be a valid language code (for example, "en", "es", "de", "zh-TW").'
    );
  }
  return lang.trim();
}

function assertIntRange(val, lo, hi, name) {
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < lo || val > hi) {
    throw new Error(`${name} must be an integer between ${lo} and ${hi}.`);
  }
  return val;
}

const STATS_KEYS = new Set(["day"]);
const DUE_KEYS = new Set(["lang", "limit", "day"]);
const VOCAB_KEYS = new Set(["lang", "sec", "q", "page", "limit"]);

export class LaleaClient {
  constructor({
    apiKey = process.env.LALEA_API_KEY || "",
    baseUrl = process.env.LALEA_BASE_URL || DEFAULT_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.apiKey = String(apiKey || "").trim();
    this.baseUrl = validateBaseUrl(baseUrl);
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  _requireKey() {
    if (!this.apiKey) {
      throw new Error(
        `LALEA_API_KEY is not set. Create a read-only MCP key in your Lalea account (${ACCOUNT_URL}) and pass it via the LALEA_API_KEY environment variable.`
      );
    }
    if (!KEY_RE.test(this.apiKey)) {
      throw new Error(
        `LALEA_API_KEY must be a valid read-only Lalea MCP key starting with "lmcp_" (letters, digits, "_" or "-", no whitespace). Generate one at ${ACCOUNT_URL}.`
      );
    }
  }

  async _get(path, params = {}) {
    this._requireKey();
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res;
    let rawText = "";
    try {
      res = await this.fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
          "User-Agent": "lalea-mcp/0.1.0",
        },
        redirect: "error",
        signal: controller.signal,
      });
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        rawText = await res.text();
        if (Buffer.byteLength(rawText, "utf8") > MAX_RESPONSE_BYTES) {
          throw new Error("Lalea API response exceeded the maximum allowed size.");
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(`Request to Lalea timed out after ${this.timeoutMs}ms.`);
      }
      throw new Error(
        `Network error contacting Lalea API: ${redactTokens(err?.message || "unknown error")}`
      );
    } finally {
      clearTimeout(timer);
    }

    let body = null;
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch {
        body = null;
      }
    }

    if (res.status === 401) {
      throw new Error(
        `Authentication failed (401). Check or rotate your read-only MCP key at ${ACCOUNT_URL}.`
      );
    }
    if (res.status === 429) {
      const retry = body?.retry_after || res.headers.get("retry-after") || "60";
      throw new Error(
        `Lalea MCP rate limit reached (30 requests/hour per key). Retry after ${retry} seconds.`
      );
    }
    if (res.status === 503) {
      throw new Error("Lalea MCP API is temporarily disabled (503). Please try again later.");
    }
    if (!res.ok) {
      const code = body?.error ? ` (${body.error})` : "";
      throw new Error(`Lalea API returned HTTP ${res.status}${code}.`);
    }
    if (!body || typeof body !== "object") {
      throw new Error("Lalea API returned an unexpected non-JSON response.");
    }
    return body;
  }

  async getStats(args = {}) {
    assertNoUnknownKeys(args, STATS_KEYS, "get_my_stats");
    const cleanDay = assertIsoDay(args.day);
    return this._get("/api/mcp/stats", { day: cleanDay });
  }

  async getDueWords(args = {}) {
    assertNoUnknownKeys(args, DUE_KEYS, "get_due_words");
    const cleanLang = assertLang(args.lang);
    const cleanLimit = assertIntRange(args.limit, 1, 50, "limit");
    const cleanDay = assertIsoDay(args.day);
    return this._get("/api/mcp/due", {
      lang: cleanLang,
      limit: cleanLimit,
      day: cleanDay,
    });
  }

  async getVocab(args = {}) {
    assertNoUnknownKeys(args, VOCAB_KEYS, "get_my_vocab");
    const cleanLang = assertLang(args.lang);
    let cleanSec;
    if (args.sec !== undefined) {
      if (!["learn", "known", "ignored", "all"].includes(args.sec)) {
        throw new Error('sec must be one of "learn", "known", "ignored", or "all".');
      }
      cleanSec = args.sec;
    }
    let cleanQ;
    if (args.q !== undefined) {
      if (typeof args.q !== "string") {
        throw new Error("q must be a string.");
      }
      if (args.q.trim().length > 100) {
        throw new Error("q must be at most 100 characters.");
      }
      cleanQ = args.q.trim();
    }
    const cleanPage = assertIntRange(args.page, 1, 1000, "page");
    const cleanLimit = assertIntRange(args.limit, 1, 50, "limit");
    return this._get("/api/mcp/vocab", {
      lang: cleanLang,
      sec: cleanSec,
      q: cleanQ,
      page: cleanPage,
      limit: cleanLimit,
    });
  }
}
