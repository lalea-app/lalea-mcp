import { LaleaClient } from "./lalea_client.js";
import { fixSubtitles, mergeDualSubtitles } from "./subtitles.js";

export const SERVER_NAME = "lalea-mcp";
export const SERVER_VERSION = "0.1.0";
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
];
export const MAX_LINE_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_SIZE = 50;

export const TOOLS = [
  {
    name: "get_my_stats",
    description:
      "Read-only summary of your Lalea language-learning progress: active learning language, languages list, word counts, due review counts per language, total learning words, and study streak. Requires LALEA_API_KEY.",
    inputSchema: {
      type: "object",
      properties: {
        day: {
          type: "string",
          description: "Optional local date in YYYY-MM-DD format to evaluate due counts and streak.",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Get Lalea Study Stats",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_due_words",
    description:
      "Fetch your personal spaced-repetition (SRS) words currently due for review in Lalea, including translations and the original video scene lines where you saved them. Read-only; requires LALEA_API_KEY.",
    inputSchema: {
      type: "object",
      properties: {
        lang: {
          type: "string",
          description:
            'Optional ISO language code (for example "en", "es", "de", "ja"). Defaults to your active Lalea learning language.',
        },
        limit: {
          type: "integer",
          description: "Maximum number of due words to return (1-50, default 20).",
          minimum: 1,
          maximum: 50,
          default: 20,
        },
        day: {
          type: "string",
          description: "Optional local date in YYYY-MM-DD format.",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Get Due Review Words",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_my_vocab",
    description:
      "Search or list your personal saved vocabulary in Lalea (learning, known, ignored, or all words), including translations, status, seen count, tags, and saved video scene context. Read-only; requires LALEA_API_KEY.",
    inputSchema: {
      type: "object",
      properties: {
        lang: {
          type: "string",
          description:
            'Optional ISO language code (for example "en", "es", "de", "ja"). Defaults to your active Lalea learning language.',
        },
        sec: {
          type: "string",
          enum: ["learn", "known", "ignored", "all"],
          description: 'Vocabulary bucket to query (default "learn").',
          default: "learn",
        },
        q: {
          type: "string",
          description: "Optional search substring (up to 100 characters).",
          maxLength: 100,
        },
        page: {
          type: "integer",
          description: "Page number (1-1000, default 1).",
          minimum: 1,
          maximum: 1000,
          default: 1,
        },
        limit: {
          type: "integer",
          description: "Items per page (1-50, default 30).",
          minimum: 1,
          maximum: 50,
          default: 30,
        },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Search Personal Vocabulary",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "merge_dual_subtitles",
    description:
      "Merge two SRT or WebVTT subtitle tracks (for example, target language + native translation) into a single dual-line SRT file by overlapping timestamps. Runs 100% locally with no API key or network calls.",
    inputSchema: {
      type: "object",
      properties: {
        primary: {
          type: "string",
          description: "Primary subtitle text (SRT or WebVTT) placed first in each cue.",
        },
        secondary: {
          type: "string",
          description: "Secondary subtitle text (SRT or WebVTT) aligned underneath each primary cue.",
        },
        max_gap_ms: {
          type: "integer",
          description:
            "Maximum gap in milliseconds for matching nearest secondary cue when cues do not strictly overlap (0-5000, default 500).",
          minimum: 0,
          maximum: 5000,
          default: 500,
        },
        separator: {
          type: "string",
          description: 'Separator between primary and secondary text (default "\\n", max 16 chars).',
          minLength: 1,
          maxLength: 16,
          default: "\n",
        },
        strip_tags: {
          type: "boolean",
          description: "Strip HTML and ASS/SSA styling tags before merging (default true).",
          default: true,
        },
        include_unmatched: {
          type: "boolean",
          description: "Include unmatched secondary cues as standalone cues (default false).",
          default: false,
        },
      },
      required: ["primary", "secondary"],
      additionalProperties: false,
    },
    annotations: {
      title: "Merge Dual Subtitles (Local)",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "fix_subtitles",
    description:
      "Clean and repair SRT or WebVTT subtitles locally: normalize BOM and line endings, strip HTML/ASS tags, decode common HTML entities, shift timestamps, repair inverted/short durations, resolve overlapping cues, and renumber cleanly. Runs 100% locally with no API key or network calls.",
    inputSchema: {
      type: "object",
      properties: {
        subtitles: {
          type: "string",
          description: "Raw SRT or WebVTT subtitle text to clean and repair.",
        },
        output_format: {
          type: "string",
          enum: ["srt", "vtt"],
          description: 'Output subtitle format ("srt" or "vtt", default "srt").',
          default: "srt",
        },
        shift_ms: {
          type: "integer",
          description:
            "Optional timestamp shift in milliseconds (-36000000 to 36000000, default 0).",
          minimum: -36000000,
          maximum: 36000000,
          default: 0,
        },
        strip_tags: {
          type: "boolean",
          description: "Strip HTML/ASS styling tags and decode HTML entities (default true).",
          default: true,
        },
        fix_overlaps: {
          type: "boolean",
          description: "Resolve overlapping cue timestamps while preserving min_duration_ms (default true).",
          default: true,
        },
        min_duration_ms: {
          type: "integer",
          description: "Minimum cue duration in milliseconds (50-5000, default 200).",
          minimum: 50,
          maximum: 5000,
          default: 200,
        },
      },
      required: ["subtitles"],
      additionalProperties: false,
    },
    annotations: {
      title: "Fix & Clean Subtitles (Local)",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function redactTokens(message) {
  return String(message || "").replace(/lmcp_[^\s"'`]+/gi, "lmcp_[REDACTED]");
}

function isValidJsonRpcId(id) {
  return (
    id === null ||
    typeof id === "string" ||
    (typeof id === "number" && Number.isFinite(id))
  );
}

function jsonRpcError(id, code, message) {
  return {
    jsonrpc: "2.0",
    id: isValidJsonRpcId(id) ? id : null,
    error: { code, message: redactTokens(message) },
  };
}

function jsonRpcResult(id, result) {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

function toolSuccess(payload) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toolError(message) {
  return {
    content: [
      {
        type: "text",
        text: redactTokens(message || "Tool execution failed."),
      },
    ],
    isError: true,
  };
}

export function createMcpHandler(clientOptions = {}) {
  let cachedClient = null;
  const getClient = () => {
    if (!cachedClient) {
      cachedClient = new LaleaClient(clientOptions);
    }
    return cachedClient;
  };

  async function callTool(name, args) {
    const safeArgs = args === undefined ? {} : args;
    if (!safeArgs || typeof safeArgs !== "object" || Array.isArray(safeArgs)) {
      return toolError("Tool arguments must be a JSON object.");
    }

    try {
      switch (name) {
        case "get_my_stats": {
          const data = await getClient().getStats(safeArgs);
          return toolSuccess(data);
        }
        case "get_due_words": {
          const data = await getClient().getDueWords(safeArgs);
          return toolSuccess(data);
        }
        case "get_my_vocab": {
          const data = await getClient().getVocab(safeArgs);
          return toolSuccess(data);
        }
        case "merge_dual_subtitles": {
          const data = mergeDualSubtitles(safeArgs);
          return toolSuccess(data);
        }
        case "fix_subtitles": {
          const data = fixSubtitles(safeArgs);
          return toolSuccess(data);
        }
        default:
          return null;
      }
    } catch (err) {
      return toolError(err?.message || "Unexpected error while executing tool.");
    }
  }

  async function handleSingle(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
      return jsonRpcError(null, -32600, "Invalid Request");
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, "id");
    const id = msg.id;
    const method = msg.method;

    if (hasId && !isValidJsonRpcId(id)) {
      return jsonRpcError(null, -32600, "Invalid Request: invalid id");
    }

    if (msg.jsonrpc !== "2.0" || typeof method !== "string" || method.length === 0) {
      return jsonRpcError(hasId ? id : null, -32600, "Invalid Request");
    }

    // Valid JSON-RPC 2.0 notification (no id): no response
    if (!hasId) {
      return null;
    }

    if (method === "initialize") {
      if (!msg.params || typeof msg.params !== "object" || Array.isArray(msg.params)) {
        return jsonRpcError(id, -32602, "Invalid params: initialize requires params object");
      }
      const requested = msg.params.protocolVersion;
      if (typeof requested !== "string" || !requested) {
        return jsonRpcError(id, -32602, "Invalid params: protocolVersion is required");
      }
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return jsonRpcResult(id, {
        protocolVersion,
        capabilities: {
          tools: {
            listChanged: false,
          },
        },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION,
        },
        instructions:
          "Use get_my_stats, get_due_words, and get_my_vocab for read-only access to the user's personal Lalea vocabulary (requires LALEA_API_KEY). Use merge_dual_subtitles and fix_subtitles locally for SRT/VTT files with no API key required.",
      });
    }

    if (method === "ping") {
      return jsonRpcResult(id, {});
    }

    if (method === "tools/list") {
      return jsonRpcResult(id, { tools: TOOLS });
    }

    if (method === "tools/call") {
      if (!msg.params || typeof msg.params !== "object" || Array.isArray(msg.params)) {
        return jsonRpcError(id, -32602, "Invalid params: expected object");
      }
      const name = msg.params.name;
      if (typeof name !== "string" || !name) {
        return jsonRpcError(id, -32602, "Invalid params: missing tool name");
      }
      if (!TOOL_NAMES.has(name)) {
        return jsonRpcError(id, -32602, `Unknown tool: ${name}`);
      }
      const result = await callTool(name, msg.params.arguments);
      return jsonRpcResult(id, result);
    }

    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }

  return async function handleMessage(msg) {
    if (Array.isArray(msg)) {
      if (msg.length === 0) {
        return jsonRpcError(null, -32600, "Invalid Request: empty batch");
      }
      if (msg.length > MAX_BATCH_SIZE) {
        return jsonRpcError(
          null,
          -32600,
          `Invalid Request: batch exceeds maximum of ${MAX_BATCH_SIZE} items`
        );
      }
      const results = await Promise.all(msg.map((item) => handleSingle(item)));
      const nonNull = results.filter((r) => r !== null);
      return nonNull.length > 0 ? nonNull : null;
    }
    return handleSingle(msg);
  };
}

export function startStdioServer({
  input = process.stdin,
  output = process.stdout,
  clientOptions = {},
  maxLineBytes = MAX_LINE_BYTES,
} = {}) {
  const handleMessage = createMcpHandler(clientOptions);
  let buffer = "";
  let droppingLine = false;
  const inFlight = new Set();

  const writeResponse = (res) => {
    if (!res) return;
    output.write(`${JSON.stringify(res)}\n`);
  };

  const dispatchLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    if (Buffer.byteLength(rawLine, "utf8") > maxLineBytes) {
      writeResponse(jsonRpcError(null, -32600, "Message exceeds maximum allowed size"));
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      writeResponse(jsonRpcError(null, -32700, "Parse error"));
      return;
    }

    const task = (async () => {
      try {
        const response = await handleMessage(parsed);
        writeResponse(response);
      } catch (err) {
        const id =
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed) &&
          Object.prototype.hasOwnProperty.call(parsed, "id") &&
          isValidJsonRpcId(parsed.id)
            ? parsed.id
            : null;
        if (id !== null) {
          writeResponse(jsonRpcError(id, -32603, err?.message || "Internal error"));
        }
      }
    })();

    inFlight.add(task);
    task.finally(() => inFlight.delete(task));
  };

  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    let data = chunk;

    if (droppingLine) {
      const nl = data.indexOf("\n");
      if (nl === -1) {
        return;
      }
      droppingLine = false;
      data = data.slice(nl + 1);
    }

    buffer += data;

    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      dispatchLine(line);
    }

    if (Buffer.byteLength(buffer, "utf8") > maxLineBytes) {
      buffer = "";
      droppingLine = true;
      writeResponse(jsonRpcError(null, -32600, "Message exceeds maximum allowed size"));
    }
  });

  input.on("end", () => {
    if (!droppingLine && buffer.trim()) {
      const tail = buffer;
      buffer = "";
      dispatchLine(tail);
    }
  });

  return {
    whenIdle: () => Promise.all(Array.from(inFlight)),
  };
}
