'use strict';

const { ToolError } = require('../runtime');

// Composite tools use the same command queue as direct calls.
module.exports = async function liveTool(name, args) {
  const result = await require('./http').runTool(name, args);
  const value = JSON.parse(result.content[0].text);
  if (result.isError || !value.ok) throw new ToolError(value.message || value.note || 'Studio operation failed.');
  return value;
};
