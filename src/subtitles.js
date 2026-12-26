export const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_CUES = 20000;
export const MAX_MATCHES_PER_CUE = 5;
const MAX_TAG_LEN = 256;

const TIME_LINE_RE =
  /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})(?:\s+.*)?$/;

function assertByteLimit(text, label, limit = MAX_SUBTITLE_BYTES) {
  if (typeof text !== "string") {
    throw new Error(`${label} must be a string.`);
  }
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > limit) {
    throw new Error(`${label} exceeds the ${limit} byte limit (${bytes} bytes).`);
  }
}

function assertBoolean(val, def, name) {
  if (val === undefined) return def;
  if (typeof val !== "boolean") {
    throw new Error(`${name} must be a boolean.`);
  }
  return val;
}

function assertNoUnknownKeys(obj, allowed, toolName) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown argument "${key}" for ${toolName}.`);
    }
  }
}

export function parseTimestamp(raw) {
  const cleaned = String(raw || "").trim().replace(",", ".");
  const parts = cleaned.split(":");
  if (parts.length !== 2 && parts.length !== 3) {
    return null;
  }
  const h = parts.length === 3 ? Number(parts[0]) : 0;
  const m = Number(parts[parts.length - 2]);
  const secPart = parts[parts.length - 1];
  const [secStr, msStr = "0"] = secPart.split(".");
  const s = Number(secStr);
  const ms = Number(msStr.padEnd(3, "0").slice(0, 3));
  if (
    !Number.isInteger(h) ||
    !Number.isInteger(m) ||
    !Number.isInteger(s) ||
    !Number.isInteger(ms) ||
    h < 0 ||
    m < 0 ||
    m > 59 ||
    s < 0 ||
    s > 59 ||
    ms < 0 ||
    ms > 999
  ) {
    return null;
  }
  return ((h * 60 + m) * 60 + s) * 1000 + ms;
}

export function formatTimestamp(ms, format = "srt") {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const remMs = safe % 1000;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const sep = format === "vtt" ? "." : ",";
  return (
    String(h).padStart(2, "0") +
    ":" +
    String(m).padStart(2, "0") +
    ":" +
    String(s).padStart(2, "0") +
    sep +
    String(remMs).padStart(3, "0")
  );
}

/**
 * Linear-time O(N) tag stripper: removes ASS/SSA ({\...}) and HTML/VTT (<tag>, <00:01.000>)
 * tags with bounded lookahead so unclosed delimiters never cause quadratic backtracking.
 */
export function stripFormatting(text) {
  const src = String(text || "");
  const len = src.length;
  let out = "";
  let i = 0;

  while (i < len) {
    const ch = src[i];
    if (ch === "{" && i + 1 < len && src[i + 1] === "\\") {
      const close = src.indexOf("}", i + 2);
      if (close !== -1 && close - i <= MAX_TAG_LEN) {
        i = close + 1;
        continue;
      }
    } else if (ch === "<" && i + 1 < len) {
      const next = src[i + 1];
      const looksLikeTag =
        next === "/" ||
        (next >= "a" && next <= "z") ||
        (next >= "A" && next <= "Z") ||
        (next >= "0" && next <= "9");
      if (looksLikeTag) {
        const close = src.indexOf(">", i + 2);
        if (close !== -1 && close - i <= MAX_TAG_LEN) {
          const inner = src.slice(i + 1, close);
          if (
            /^\/?[a-zA-Z][^\n<]*$/.test(inner) ||
            /^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}$/.test(inner)
          ) {
            i = close + 1;
            continue;
          }
        }
      }
    }
    out += ch;
    i++;
  }

  // Decode common HTML entities
  out = out
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

export function parseSubtitles(raw) {
  assertByteLimit(raw, "subtitles");
  const normalized = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const blocks = normalized.split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter(
        (l, idx, arr) =>
          !(idx === 0 && l.trim() === "") && !(idx === arr.length - 1 && l.trim() === "")
      );
    if (lines.length === 0) continue;

    const firstTrim = lines[0].trim();
    if (
      firstTrim.startsWith("WEBVTT") ||
      firstTrim.startsWith("NOTE") ||
      firstTrim.startsWith("STYLE") ||
      firstTrim.startsWith("REGION")
    ) {
      continue;
    }

    let timeIdx = -1;
    let match = null;
    for (let i = 0; i < Math.min(lines.length, 3); i++) {
      const m = lines[i].match(TIME_LINE_RE);
      if (m) {
        timeIdx = i;
        match = m;
        break;
      }
    }
    if (!match) continue;

    const start = parseTimestamp(match[1]);
    const end = parseTimestamp(match[2]);
    if (start === null || end === null) continue;

    const text = lines
      .slice(timeIdx + 1)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .join("\n");

    cues.push({ start, end, text });
    if (cues.length > MAX_CUES) {
      throw new Error(`Subtitle file exceeds maximum of ${MAX_CUES} cues.`);
    }
  }

  return cues;
}

export function serializeSubtitles(cues, format = "srt") {
  const fmt = format === "vtt" ? "vtt" : "srt";
  const parts = [];
  let totalBytes = 0;
  if (fmt === "vtt") {
    parts.push("WEBVTT");
    totalBytes += 6;
  }
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const ts = `${formatTimestamp(c.start, fmt)} --> ${formatTimestamp(c.end, fmt)}`;
    const entry = fmt === "vtt" ? `${ts}\n${c.text}` : `${i + 1}\n${ts}\n${c.text}`;
    totalBytes += Buffer.byteLength(entry, "utf8") + 2;
    if (totalBytes > MAX_OUTPUT_BYTES) {
      throw new Error(`Merged/formatted subtitle output exceeds the ${MAX_OUTPUT_BYTES} byte limit.`);
    }
    parts.push(entry);
  }
  return parts.join("\n\n") + (cues.length > 0 ? "\n" : "");
}

function clampInt(val, def, lo, hi, name) {
  if (val === undefined) return def;
  if (typeof val !== "number" || !Number.isFinite(val) || !Number.isInteger(val)) {
    throw new Error(`${name} must be an integer between ${lo} and ${hi}.`);
  }
  if (val < lo || val > hi) {
    throw new Error(`${name} must be between ${lo} and ${hi}.`);
  }
  return val;
}

const FIX_ALLOWED_KEYS = new Set([
  "subtitles",
  "output_format",
  "shift_ms",
  "strip_tags",
  "fix_overlaps",
  "min_duration_ms",
]);

export function fixSubtitles(args = {}) {
  assertNoUnknownKeys(args, FIX_ALLOWED_KEYS, "fix_subtitles");
  const {
    subtitles,
    output_format = "srt",
    shift_ms,
    strip_tags,
    fix_overlaps,
    min_duration_ms,
  } = args;

  assertByteLimit(subtitles, "subtitles");
  const fmt = output_format === "vtt" ? "vtt" : output_format === "srt" ? "srt" : null;
  if (!fmt) {
    throw new Error('output_format must be "srt" or "vtt".');
  }
  const shift = clampInt(shift_ms, 0, -36000000, 36000000, "shift_ms");
  const minDur = clampInt(min_duration_ms, 200, 50, 5000, "min_duration_ms");
  const doStrip = assertBoolean(strip_tags, true, "strip_tags");
  const doFixOverlaps = assertBoolean(fix_overlaps, true, "fix_overlaps");

  const rawCues = parseSubtitles(subtitles);
  let removedEmpty = 0;
  let tagsStrippedCues = 0;
  let timestampsRepaired = 0;
  let overlapsFixed = 0;

  const cleaned = [];
  for (const cue of rawCues) {
    let text = cue.text;
    if (doStrip) {
      const stripped = stripFormatting(text);
      if (stripped !== text) tagsStrippedCues++;
      text = stripped;
    } else {
      text = text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .join("\n");
    }

    if (!text) {
      removedEmpty++;
      continue;
    }

    let start = cue.start + shift;
    let end = cue.end + shift;
    let repaired = false;

    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
      repaired = true;
    }
    if (start < 0) {
      const dur = Math.max(minDur, end - start);
      start = 0;
      end = Math.max(end, dur);
      repaired = true;
    }
    if (end - start < minDur) {
      end = start + minDur;
      repaired = true;
    }
    if (repaired) timestampsRepaired++;

    cleaned.push({ start, end, text });
  }

  cleaned.sort((a, b) => a.start - b.start || a.end - b.end);

  // Merge duplicate consecutive overlapping cues with identical text
  const deduped = [];
  for (const cue of cleaned) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === cue.text && cue.start <= prev.end) {
      prev.end = Math.max(prev.end, cue.end);
      overlapsFixed++;
      continue;
    }
    deduped.push(cue);
  }

  let resolved = deduped;
  if (doFixOverlaps) {
    resolved = [];
    for (const cue of deduped) {
      const prev = resolved[resolved.length - 1];
      if (!prev) {
        resolved.push({ ...cue });
        continue;
      }
      if (cue.start === prev.start) {
        // Simultaneous distinct cues: combine into one cue so min_duration_ms and non-overlap both hold
        prev.text = `${prev.text}\n${cue.text}`;
        prev.end = Math.max(prev.end, cue.end);
        overlapsFixed++;
        continue;
      }
      if (prev.end > cue.start) {
        const nextCue = { ...cue };
        if (nextCue.start - prev.start >= minDur) {
          prev.end = nextCue.start;
        } else {
          prev.end = prev.start + minDur;
          nextCue.start = prev.end;
          if (nextCue.end - nextCue.start < minDur) {
            nextCue.end = nextCue.start + minDur;
          }
        }
        overlapsFixed++;
        resolved.push(nextCue);
      } else {
        resolved.push({ ...cue });
      }
    }
  }

  return {
    format: fmt,
    content: serializeSubtitles(resolved, fmt),
    stats: {
      input_cues: rawCues.length,
      output_cues: resolved.length,
      removed_empty: removedEmpty,
      tags_stripped_cues: tagsStrippedCues,
      timestamps_repaired: timestampsRepaired,
      overlaps_fixed: overlapsFixed,
    },
  };
}

const MERGE_ALLOWED_KEYS = new Set([
  "primary",
  "secondary",
  "max_gap_ms",
  "separator",
  "strip_tags",
  "include_unmatched",
]);

export function mergeDualSubtitles(args = {}) {
  assertNoUnknownKeys(args, MERGE_ALLOWED_KEYS, "merge_dual_subtitles");
  const {
    primary,
    secondary,
    max_gap_ms,
    separator = "\n",
    strip_tags,
    include_unmatched,
  } = args;

  assertByteLimit(primary, "primary");
  assertByteLimit(secondary, "secondary");
  const maxGap = clampInt(max_gap_ms, 500, 0, 5000, "max_gap_ms");
  const doStrip = assertBoolean(strip_tags, true, "strip_tags");
  const doIncludeUnmatched = assertBoolean(include_unmatched, false, "include_unmatched");
  if (typeof separator !== "string" || separator.length === 0 || separator.length > 16) {
    throw new Error("separator must be a non-empty string up to 16 characters.");
  }

  const normalizeCue = (c) => {
    const text = doStrip ? stripFormatting(c.text) : c.text.trim();
    const start = Math.max(0, Math.min(c.start, c.end));
    const end = Math.max(start + 1, Math.max(c.start, c.end));
    return { start, end, text };
  };

  const pCues = parseSubtitles(primary)
    .map(normalizeCue)
    .filter((c) => c.text.length > 0)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const sCues = parseSubtitles(secondary)
    .map(normalizeCue)
    .filter((c) => c.text.length > 0)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const usedSecondary = new Set();
  const merged = [];
  let matchedCount = 0;
  let runningBytes = 0;

  let jStart = 0;
  for (const p of pCues) {
    while (jStart < sCues.length && sCues[jStart].end < p.start - maxGap) {
      jStart++;
    }

    const strictMatches = [];
    let bestNear = null;
    let bestNearDist = Infinity;

    for (let j = jStart; j < sCues.length; j++) {
      const s = sCues[j];
      if (s.start > p.end + maxGap) break;

      const overlap = Math.min(p.end, s.end) - Math.max(p.start, s.start);
      if (overlap > 0) {
        strictMatches.push({ idx: j, overlap, text: s.text });
      } else if (maxGap > 0) {
        const dist = s.end <= p.start ? p.start - s.end : s.start - p.end;
        if (dist <= maxGap && dist < bestNearDist) {
          bestNearDist = dist;
          bestNear = { idx: j, overlap: 0, text: s.text };
        }
      }
    }

    let chosen;
    if (strictMatches.length > MAX_MATCHES_PER_CUE) {
      // Keep the top overlapping cues in chronological order to prevent blow-up on broad cues
      chosen = strictMatches
        .slice()
        .sort((a, b) => b.overlap - a.overlap || a.idx - b.idx)
        .slice(0, MAX_MATCHES_PER_CUE)
        .sort((a, b) => a.idx - b.idx);
    } else {
      chosen = strictMatches.length > 0 ? strictMatches : bestNear ? [bestNear] : [];
    }

    const secLines = [];
    for (const item of chosen) {
      usedSecondary.add(item.idx);
      if (secLines.length === 0 || secLines[secLines.length - 1] !== item.text) {
        secLines.push(item.text);
      }
    }

    const outText = secLines.length > 0 ? `${p.text}${separator}${secLines.join("\n")}` : p.text;
    runningBytes += Buffer.byteLength(outText, "utf8") + 40;
    if (runningBytes > MAX_OUTPUT_BYTES) {
      throw new Error(`Merged subtitle output exceeds the ${MAX_OUTPUT_BYTES} byte limit.`);
    }

    if (secLines.length > 0) {
      matchedCount++;
    }
    merged.push({ start: p.start, end: p.end, text: outText });
  }

  let unmatchedAdded = 0;
  if (doIncludeUnmatched) {
    for (let j = 0; j < sCues.length; j++) {
      if (!usedSecondary.has(j)) {
        runningBytes += Buffer.byteLength(sCues[j].text, "utf8") + 40;
        if (runningBytes > MAX_OUTPUT_BYTES) {
          throw new Error(`Merged subtitle output exceeds the ${MAX_OUTPUT_BYTES} byte limit.`);
        }
        merged.push({ start: sCues[j].start, end: sCues[j].end, text: sCues[j].text });
        unmatchedAdded++;
      }
    }
    merged.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  return {
    srt: serializeSubtitles(merged, "srt"),
    stats: {
      primary_cues: pCues.length,
      secondary_cues: sCues.length,
      matched_cues: matchedCount,
      unmatched_secondary_added: unmatchedAdded,
      output_cues: merged.length,
    },
  };
}
