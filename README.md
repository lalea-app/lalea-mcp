# lalea-mcp

[![lalea-mcp MCP server](https://glama.ai/mcp/servers/lalea-app/lalea-mcp/badges/score.svg)](https://glama.ai/mcp/servers/lalea-app/lalea-mcp)

Model Context Protocol (MCP) server for [Lalea](https://lalea.app/?utm_source=mcp_github) - connect your personal language-learning vocabulary from videos and series (read-only) to stdio MCP clients, plus local SRT/WebVTT subtitle tools that run offline with zero API calls.

## What it does

`lalea-mcp` exposes 5 read-only tools over standard MCP `stdio` (JSON-RPC 2.0, supporting protocol versions `2025-03-26`, `2024-11-05`, and `2024-10-07`) with zero third-party runtime dependencies (Node.js 18+):

### Personal Lalea vocabulary tools (read-only, require `LALEA_API_KEY`)

1. **`get_my_stats`** - returns your active learning language, languages list, word counts, due review counts per language, total learning words, and current study streak.
2. **`get_due_words`** - fetches words currently due for spaced-repetition (SRS) review, including translations and the exact video scene lines where you saved them.
3. **`get_my_vocab`** - searches or pages through your personal saved vocabulary (`learn`, `known`, `ignored`, or `all`) with translations, status, seen count, tags, and scene context.

### Local subtitle tools (offline, no API key needed)

4. **`merge_dual_subtitles`** - merges two SRT or WebVTT tracks (for example, target language + native translation) into combined dual-subtitle SRT output by overlapping timestamps.
5. **`fix_subtitles`** - cleans and repairs SRT or WebVTT files locally: strips BOM and HTML/ASS tags, decodes common HTML entities, shifts timestamps, repairs inverted or short durations, resolves overlaps, and renumbers cues cleanly (outputs SRT or WebVTT).

## Example prompts

Once connected to your MCP client, you can ask:

- *"Look at my due Lalea words today and write a short dialogue using 8 of them."*
- *"Check my saved Spanish words in Lalea and quiz me using the movie scenes where I saved them."*
- *"Show my Lalea study streak and which language has the most reviews due."*
- *"Merge these two SRT files into dual subtitles and fix overlapping timestamps."*

## Quick start

### 1. Clone the repository (zero `npm install` needed)

```bash
git clone https://github.com/lalea-app/lalea-mcp.git
cd lalea-mcp
npm test
```

Requires Node.js 18 or later and installs zero third-party dependencies.

### 2. Get a read-only Lalea MCP key (optional for local subtitle tools)

Sign in to [Lalea](https://lalea.app/account?utm_source=mcp_github#mcpCard), open **Account -> AI assistant (MCP)**, and click **Create key**. Your key starts with `lmcp_` and is shown once.

If you only want `merge_dual_subtitles` and `fix_subtitles`, you can omit `LALEA_API_KEY`.

### 3. Add to your MCP client

Replace `/absolute/path/to/lalea-mcp/bin/lalea-mcp.js` with the full path where you cloned the repository.

#### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "lalea": {
      "command": "node",
      "args": ["/absolute/path/to/lalea-mcp/bin/lalea-mcp.js"],
      "env": {
        "LALEA_API_KEY": "<YOUR_LALEA_MCP_KEY>"
      }
    }
  }
}
```

#### Cursor / Windsurf / other `mcpServers` stdio clients

```json
{
  "mcpServers": {
    "lalea": {
      "command": "node",
      "args": ["/absolute/path/to/lalea-mcp/bin/lalea-mcp.js"],
      "env": {
        "LALEA_API_KEY": "<YOUR_LALEA_MCP_KEY>"
      }
    }
  }
}
```

#### VS Code (`.vscode/mcp.json`)

Use VS Code `inputs` with `"password": true` so your key is never stored or committed inside a workspace file:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "lalea_api_key",
      "description": "Lalea read-only MCP key (starts with lmcp_)",
      "password": true
    }
  ],
  "servers": {
    "lalea": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/lalea-mcp/bin/lalea-mcp.js"],
      "env": {
        "LALEA_API_KEY": "${input:lalea_api_key}"
      }
    }
  }
}
```

## Security & privacy

- **Strictly read-only:** `lmcp_` keys only access three `GET` endpoints (`/api/mcp/stats`, `/api/mcp/due`, `/api/mcp/vocab`). Write methods return `405`. Keys cannot modify account settings, delete words, or access billing.
- **Scoped to your account only:** each key returns only saved words and study stats belonging to its owner.
- **Hash-only storage & instant revocation:** Lalea stores only a SHA-256 hash of your key. You can rotate or revoke it anytime in [Account settings](https://lalea.app/account?utm_source=mcp_github#mcpCard).
- **Rate limits:** 30 requests per hour per key on Lalea MCP endpoints (plus a 10 requests/second global cap).
- **Local subtitle processing:** `merge_dual_subtitles` and `fix_subtitles` run entirely on your machine with no network calls, a 2 MiB per-input limit, and a 4 MiB output cap.
- **HTTPS enforced:** `LALEA_BASE_URL` defaults to `https://lalea.app` and rejects non-HTTPS remote URLs and HTTP redirects so keys are never sent in plaintext or forwarded.

## Inspect & try online

`lalea-mcp` is listed in the [Glama MCP directory](https://glama.ai/mcp/servers/lalea-app/lalea-mcp), where you can:

- browse all 5 tool definitions and inspect the server's quality score
- try the server in your browser from the listing page or via [MCP Inspector](https://glama.ai/mcp/inspector) (local subtitle tools work without a key; personal vocabulary tools require `LALEA_API_KEY`)

## About Lalea

[Lalea](https://lalea.app/?utm_source=mcp_github) helps you learn languages from the videos and series you already watch - with dual subtitles, instant in-scene word lookups, and daily spaced-repetition review across browser extensions and media players.

## License

MIT - see [LICENSE](./LICENSE).
