'use strict';

/* The tools’ common calls to Studio and audio/project file lifetimes. */

const bridge = require('../bridge/commands');
const prepareFileTransfer = require('../file-transfer');
const { ToolError, OperationError } = require('../runtime');

const T_FAST = 15000;          // simple realtime messages
const T_MED = 30000;           // many step messages / project switch
const T_SLOW = 120000;         // full-project backup/restore (~10–20 s each)
const T_FILES = 8 * 60 * 1000; // archives can include the PCM from several slots

function pageCall(tool, method, args, timeoutMs) {
  return bridge.call(method, args, timeoutMs, tool);
}

function done(summary, pageResult, extra) {
  const o = { ok: true, summary };
  if (extra) Object.assign(o, extra);
  if (pageResult !== undefined && pageResult !== null) o.page = pageResult;
  return o;
}

async function fileCall(tool, method, args, paths) {
  let files, retain = false;
  try {
    files = await prepareFileTransfer(paths);
    files.outputPath = paths.output;
    const result = await bridge.call(method, args, T_FILES, tool, files);
    if (!paths.output || result.changed === false) return { ok: true, ...result };
    if (!files.savedBytes) throw new Error('Studio did not save the requested file.');
    return { ok: true, ...result, path: paths.output, bytes: files.savedBytes };
  } catch (error) {
    if (error instanceof OperationError) {
      retain = error.code === 'OPERATION_TIMEOUT';
      throw error;
    }
    const saved = files?.savedBytes ? ` The file was saved at ${paths.output}.` : '';
    throw new ToolError(error.message + saved);
  } finally {
    if (files && !retain) await files.close();
  }
}

module.exports = { pageCall, fileCall, done, T_FAST, T_MED, T_SLOW, T_FILES };
