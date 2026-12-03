'use strict';

// The desktop, web host and stdio clients must share one command queue.
const revision = 2;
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
