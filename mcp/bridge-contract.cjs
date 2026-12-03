'use strict';

// The desktop, web host and stdio clients must share one command queue.
// Revision 3 serves the feature directories and src/studio.js. A v2 owner
// would return 404 for those files even though its MIDI tools still respond.
const revision = 3;
function selectPort(value = process.env.SEQTRAK_PORT || 18981) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 18982) {
    throw new Error('SEQTRAK_PORT 必须是独立于桌面窗口的有效本机端口');
  }
  return port;
}
function compatible(status, port) {
  return status?.server === 'seqtrak-mcp' && status.bridgeProtocol === revision &&
    status.configuredPort === port && status.port === port;
}

module.exports = { revision, compatible, selectPort };
