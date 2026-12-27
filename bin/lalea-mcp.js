#!/usr/bin/env node
import { SERVER_NAME, SERVER_VERSION, startStdioServer } from "../src/server.js";

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write(`${SERVER_NAME} ${SERVER_VERSION}\n`);
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(
    [
      `${SERVER_NAME} ${SERVER_VERSION}`,
      "",
      "MCP stdio server for Lalea personal language-learning vocabulary (read-only)",
      "and local SRT/VTT subtitle tools.",
      "",
      "Environment variables:",
      "  LALEA_API_KEY   Optional read-only key (lmcp_...) from https://lalea.app/account#mcpCard",
      "                  Required only for get_my_stats, get_due_words, and get_my_vocab.",
      "  LALEA_BASE_URL  Optional API base URL (default: https://lalea.app)",
      "",
      "Usage:",
      "  npx -y lalea-mcp@0.1.1",
      "  node ./bin/lalea-mcp.js",
      "",
    ].join("\n")
  );
  process.exit(0);
}

startStdioServer();
