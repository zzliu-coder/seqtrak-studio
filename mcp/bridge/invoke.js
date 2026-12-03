'use strict';

const { ToolError } = require('../runtime');

// Route through the current Studio owner, even when an older desktop app owns the bridge.
module.exports = async function liveTool(name, args) {
  const result = await require('./http').runTool(name, args);
  const value = JSON.parse(result.content[0].text);
  if (result.isError || !value.ok) throw new ToolError(value.message || value.note || 'Studio operation failed.');
  return value;
};
