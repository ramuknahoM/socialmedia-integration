#!/usr/bin/env node

/**
 * WhatsApp MCP Server Entry Point
 * 
 * This file can be run as a standalone MCP server:
 *   node dist/whatsapp/whatsapp-mcp.js
 * 
 * Or via npm script:
 *   npm run mcp:whatsapp
 * 
 * The server communicates via stdio (standard input/output) using JSON-RPC protocol.
 * It exposes WhatsApp functionality as MCP tools that can be used by AI assistants.
 */

import { WhatsappMcpServer } from './whatsapp-mcp.server';

async function main() {
  const server = new WhatsappMcpServer();
  await server.run();
}

main().catch((error) => {
  console.error('Failed to start WhatsApp MCP server:', error);
  process.exit(1);
});

