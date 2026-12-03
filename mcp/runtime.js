'use strict';

/* MCP server identity and the shared tool result format. */

const PORT = require('./bridge-contract.cjs').selectPort();
const NAME = 'seqtrak-mcp';
const VERSION = require('node:fs').readFileSync(require('node:path').join(__dirname, '../VERSION'), 'utf8').trim();

function safeJson(v) {
  try { return JSON.stringify(v); } catch (_) { return String(v); }
}

function log(...parts) {
  try {
    process.stderr.write('[seqtrak-mcp] ' + parts.map(p => (typeof p === 'string' ? p : safeJson(p))).join(' ') + '\n');
  } catch (_) { /* ignore */ }
}

class ToolError extends Error {}

class OperationError extends ToolError {
  constructor(code, message, operation) {
    super(message);
    this.code = code;
    this.operation = operation;
  }
}

const NO_PAGE_MSG =
  `No SEQTRAK web page is connected to the bridge. Open http://127.0.0.1:${PORT}/studio/ in Chrome, ` +
  'connect to the SEQTRAK and allow MIDI access.';

function okResult(out) {
  return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] };
}

function errorResult(message, details = {}) {
  return { ...okResult({ ok: false, message: String(message), ...details }), isError: true };
}

module.exports = { PORT, NAME, VERSION, NO_PAGE_MSG, log, safeJson, ToolError, OperationError, okResult, errorResult };
