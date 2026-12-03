#!/usr/bin/env node
/*
 * seqtrak-mcp.js — MCP server + Web bridge for Yamaha SEQTRAK
 * -----------------------------------------------------------
 *  AI client (Claude Desktop)  ⇄  stdio (MCP JSON-RPC, newline-delimited)  ⇄  this process
 *  this process  ⇄  http://127.0.0.1:18981  ⇄  Chrome page (bridge-client.js + window.ST)  ⇄  Web MIDI  ⇄  SEQTRAK
 *
 *  - No npm dependencies. Node.js >= 18.
 *  - stdout is reserved for MCP messages. All logging goes to stderr.
 *  - Commands to the page go out via Server-Sent Events (GET /events); the page answers with POST /result
 *    and pushes its state with POST /state.
 *  - Commands are serialized: only one command is in flight on the page at a time.
 *  - If port 18981 is already held by another seqtrak-mcp instance, this instance runs in "proxy" mode and
 *    forwards tool calls to it (POST /tool).
 *
 *  Run:   node seqtrak-mcp.js                 (normal: MCP over stdio + HTTP bridge)
 *         node seqtrak-mcp.js --bridge-only   (HTTP bridge only, for testing with curl / the monitor page)
 *  Env:   SEQTRAK_PORT=18981
 *
 *  Index conventions:
 *   - AI-facing tool arguments are 1-based (track 1–11, pattern 1–6, project 1–8, step 1–128).
 *   - The page's ST API is device-native 0-based (track 0–10, pattern 0–5, project 0–7, step 0–127).
 *   - This server validates and converts between the two.
 */
'use strict';

const { PORT, NAME, VERSION, log } = require('./runtime');
const { TOOLS, TOOL_MAP } = require('./tools');
const { becomeOwner, runTool, close } = require('./bridge/http');

const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const DEFAULT_PROTOCOL = '2024-11-05';
const BRIDGE_ONLY = process.argv.includes('--bridge-only');

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

async function handleRpc(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return rpcError(null, -32600, 'Invalid Request');
  const isReq = Object.prototype.hasOwnProperty.call(msg, 'id');
  const id = isReq ? msg.id : undefined;
  if (typeof msg.method !== 'string') {
    if ('result' in msg || 'error' in msg) return null; // a response to a request we never send — ignore
    return isReq ? rpcError(id === undefined ? null : id, -32600, 'Invalid Request') : null;
  }
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  try {
    switch (msg.method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : DEFAULT_PROTOCOL;
        const ci = params.clientInfo || {};
        log(`initialize from ${ci.name || '?'} ${ci.version || ''} (protocol ${requested} → ${protocolVersion})`);
        return isReq ? rpcResult(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NAME, version: VERSION },
        }) : null;
      }
      case 'ping':
        return isReq ? rpcResult(id, {}) : null;
      case 'tools/list':
        return isReq ? rpcResult(id, {
          tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
        }) : null;
      case 'tools/call': {
        if (!isReq) return null;
        const name = params.name;
        if (typeof name !== 'string' || !TOOL_MAP.has(name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
        log(`tools/call ${name}`);
        return rpcResult(id, await runTool(name, args));
      }
      case 'resources/list':
        return isReq ? rpcResult(id, { resources: [] }) : null;
      case 'resources/templates/list':
        return isReq ? rpcResult(id, { resourceTemplates: [] }) : null;
      case 'prompts/list':
        return isReq ? rpcResult(id, { prompts: [] }) : null;
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return isReq ? rpcError(id, -32601, `Method not found: ${msg.method}`) : null;
    }
  } catch (e) {
    log('rpc error:', e && e.stack ? e.stack : String(e));
    return isReq ? rpcError(id, -32603, 'Internal error: ' + (e && e.message ? e.message : String(e))) : null;
  }
}

function sendRpc(obj) {
  try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (e) { log('stdout write failed:', e.message); }
}

let inflight = 0;
let stdinClosed = false;

async function handleLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch (_) {
    sendRpc(rpcError(null, -32700, 'Parse error'));
    return;
  }
  inflight++;
  try {
    if (Array.isArray(msg)) {
      if (msg.length === 0) { sendRpc(rpcError(null, -32600, 'Invalid Request')); return; }
      const out = (await Promise.all(msg.map(handleRpc))).filter(Boolean);
      if (out.length) sendRpc(out);
    } else {
      const out = await handleRpc(msg);
      if (out) sendRpc(out);
    }
  } finally {
    inflight--;
    if (stdinClosed && inflight === 0) shutdown('stdin closed');
  }
}

function startStdio() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) handleLine(line);
    }
  });
  process.stdin.on('end', () => {
    const rest = buf.trim();
    buf = '';
    if (rest) handleLine(rest);
    stdinClosed = true;
    if (inflight === 0) shutdown('stdin closed');
  });
  process.stdout.on('error', e => {
    if (e && e.code === 'EPIPE') shutdown('stdout closed');
  });
}

let shuttingDown = false;
function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('shutting down:', reason);
  close();
  setTimeout(() => process.exit(0), 500);
}

process.on('uncaughtException', e => log('uncaught exception:', e && e.stack ? e.stack : String(e)));
process.on('unhandledRejection', e => log('unhandled rejection:', e && e.stack ? e.stack : String(e)));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (!BRIDGE_ONLY) startStdio();
becomeOwner().then(m => {
  if (BRIDGE_ONLY && m !== 'owner') {
    if (m === 'proxy') { log(`Studio is running at http://127.0.0.1:${PORT}/studio/`); process.exit(0); }
    log(`--bridge-only: could not own port ${PORT} (mode ${m}); exiting`);
    process.exit(1);
  }
});
