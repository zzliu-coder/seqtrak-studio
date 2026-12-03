'use strict';

/* Ordered public tool catalog and execution of a tool on this MCP instance. */

const { OperationError, ToolError, okResult, errorResult, log } = require('../runtime');
const { REFERENCE } = require('./model');

const TOOLS = [
  ...require('./transport'),
  ...require('./settings'),
  ...require('./patterns'),
  ...require('./sounds'),
  ...require('./projects'),
  require('./drum-sample').tool,
  ...require('./library'),
  ...require('./exchange'),
  {
    name: 'list_tracks_and_ccs',
    description: 'Reference: the 11 tracks (numbers, names, types), the MIDI CC table for set_param with ranges, sound banks, and the step/note/length conventions used by all tools. No device access.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    local: true,
    handler: async () => REFERENCE,
  },
];
const TOOL_MAP = new Map(TOOLS.map(t => [t.name, t]));

async function runToolLocal(name, args) {
  const tool = TOOL_MAP.get(name);
  if (!tool) return errorResult(`Unknown tool: ${name}`);
  try {
    const out = await tool.handler(args && typeof args === 'object' ? args : {});
    return okResult(out);
  } catch (e) {
    if (e instanceof OperationError) return errorResult(e.message, { code: e.code, operation: e.operation });
    if (e instanceof ToolError) return errorResult(e.message);
    log(`tool ${name} crashed:`, e && e.stack ? e.stack : String(e));
    return errorResult('Internal error: ' + (e && e.message ? e.message : String(e)));
  }
}

module.exports = { TOOLS, TOOL_MAP, runToolLocal };
