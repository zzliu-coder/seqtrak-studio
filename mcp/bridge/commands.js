'use strict';

/* Studio clients, command queue, state cache, and operation receipts. */

const crypto = require('node:crypto');
const { PORT, NAME, VERSION, NO_PAGE_MSG, OperationError, log } = require('../runtime');

const CLIENT_WAIT_MS = 8000;
const HISTORY_MAX = 100;

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const bridge = {
  clients: new Map(),   // id -> {id, res, ua, origin, connectedAt}
  order: [],            // client ids, oldest → newest
  queue: [],
  busy: null,
  seq: 0,
  lastState: null,
  lastStateAt: 0,
  history: [],
  waiters: new Set(),

  primary(needsFiles = false) {
    let fallback = null;
    for (let i = this.order.length - 1; i >= 0; i--) {
      const c = this.clients.get(this.order[i]);
      if (!c || needsFiles && !c.studio) continue;
      if (c.ready) return c;
      fallback ??= c;
    }
    return fallback;
  },

  pageConnected() { return this.clients.size > 0; },

  addClient(req, res, url, studio) {
    const raw = (url.searchParams.get('client') || '').replace(/[^\w.\-]/g, '').slice(0, 64);
    const id = raw || ('c-' + crypto.randomBytes(4).toString('hex'));
    const old = this.clients.get(id);
    if (old) {
      try { old.res.end(); } catch (_) { /* ignore */ }
      this.removeClient(id, old);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    if (req.socket) {
      req.socket.setTimeout(0);
      req.socket.setNoDelay(true);
      req.socket.setKeepAlive(true);
    }
    const c = { id, res, ua: String(req.headers['user-agent'] || ''), origin: String(req.headers.origin || ''), connectedAt: Date.now(), studio };
    this.clients.set(id, c);
    this.order = this.order.filter(x => x !== id);
    this.order.push(id);
    sse(res, 'hello', { server: NAME, version: VERSION, clientId: id });
    req.on('close', () => this.removeClient(id, c));
    log(`page connected: ${id} (${this.clients.size} total)`);
    Array.from(this.waiters).forEach(w => w());
    this.pump();
  },

  removeClient(id, c) {
    if (this.clients.get(id) !== c) return;
    this.clients.delete(id);
    this.order = this.order.filter(x => x !== id);
    const next = this.primary();
    if (next?.state) this.setState(next.state);
    log(`page disconnected: ${id} (${this.clients.size} left)`);
    if (this.busy && this.busy.clientId === id) {
      this.rejectQueued();
      this.finish(this.busy.id, false, null,
        'Studio disconnected during the command. Read back the target before retrying.', 'unknown');
    }
  },

  waitForClient(ms, needsFiles) {
    return new Promise(resolve => {
      let timer = null;
      const done = (client) => {
        clearTimeout(timer);
        this.waiters.delete(onConnect);
        resolve(client);
      };
      const onConnect = () => { const client = this.primary(needsFiles); if (client) done(client); };
      timer = setTimeout(() => done(null), ms);
      this.waiters.add(onConnect);
    });
  },

  record(entry) {
    this.history.push(entry);
    if (this.history.length > HISTORY_MAX) this.history.splice(0, this.history.length - HISTORY_MAX);
    return entry;
  },

  operationStatus(id, includeResult = true) {
    const entry = this.busy?.id === id ? this.busy.entry : this.history.find(item => item.id === id);
    if (!entry) return null;
    return {
      id: entry.id, tool: entry.tool, status: entry.status, startedAt: new Date(entry.t).toISOString(),
      ...entry.target && { target: entry.target },
      ...entry.error && { message: entry.error },
      ...includeResult && entry.status === 'succeeded' && { result: entry.result },
      ...entry.savedFile && { savedFile: entry.savedFile },
    };
  },

  pendingError() {
    return new OperationError('OPERATION_PENDING', 'This command was not sent. Resolve the previous operation before continuing.',
      this.operationStatus(this.busy.id));
  },

  rejectQueued() {
    const error = this.pendingError();
    for (const waiting of this.queue.splice(0)) {
      waiting.entry.status = 'not_sent';
      waiting.entry.error = error.message;
      waiting.reject(error);
    }
  },

  /** Queue a command for the page's ST[method](args). Resolves with the page's result. */
  call(method, args, timeoutMs, tool, files) {
    if (this.busy?.entry.status === 'waiting_for_result') return Promise.reject(this.pendingError());
    return new Promise((resolve, reject) => {
      const id = `cmd-${++this.seq}-${Date.now().toString(36)}`;
      const target = Object.fromEntries(['project', 'track', 'pattern', 'key', 'step'].filter(field =>
        Number.isInteger(args[field]) && args[field] >= 0).map(field => [field, args[field] + 1]));
      const entry = this.record({ id, tool: tool || null, method, args, status: 'queued', t: Date.now(),
        target: Object.keys(target).length ? target : undefined });
      this.queue.push({ id, method, args, timeoutMs, resolve, reject, entry, timer: null, clientId: null, files });
      this.pump();
    });
  },

  async pump() {
    if (this.busy || this.queue.length === 0) return;
    const job = this.queue.shift();
    this.busy = job;
    let client = this.primary(!!job.files);
    if (!client) {
      job.entry.status = 'waiting-page';
      client = await this.waitForClient(CLIENT_WAIT_MS, !!job.files);
    }
    if (this.busy !== job) return;
    if (!client) {
      this.finish(job.id, false, null, job.files ? `Open http://127.0.0.1:${PORT}/studio/ in Chrome and connect to SEQTRAK for file transfers.` : NO_PAGE_MSG, 'not_sent');
      return;
    }
    job.clientId = client.id;
    job.entry.status = 'running';
    job.entry.client = client.id;
    job.timer = setTimeout(() => {
      if (job.method === 'getState') {
        this.finish(job.id, false, null, 'Studio did not return its state. Check the connection and retry the read.');
        return;
      }
      job.entry.status = 'waiting_for_result';
      job.entry.error = `Studio has not replied after ${Math.round(job.timeoutMs / 1000)} s. Look up this operation with get_operation_status.`;
      job.timedOut = true;
      job.reject(new OperationError('OPERATION_TIMEOUT', job.entry.error, this.operationStatus(job.id)));
      this.rejectQueued();
    }, job.timeoutMs);
    try {
      sse(client.res, 'command', { id: job.id, method: job.method, args: job.args, timeoutMs: job.timeoutMs, files: job.files?.links });
    } catch (e) {
      this.finish(job.id, false, null, 'Studio connection failed while sending the command: ' + e.message, 'unknown');
    }
  },

  finish(id, ok, result, error, status) {
    const job = this.busy;
    if (!job || job.id !== id) return;
    clearTimeout(job.timer);
    this.busy = null;
    this.recordOutcome(job.entry, ok, result, error, status);
    if (job.files?.savedBytes) job.entry.savedFile = { path: job.files.outputPath, bytes: job.files.savedBytes };
    if (job.timedOut && job.files) job.files.close().catch(log);
    if (ok) {
      job.resolve(result === undefined ? null : result);
    } else {
      const code = status === 'unknown' ? 'OPERATION_UNKNOWN' : status === 'not_sent' ? 'OPERATION_NOT_SENT' : 'OPERATION_FAILED';
      job.reject(new OperationError(code, error, this.operationStatus(id)));
    }
    setImmediate(() => this.pump());
  },

  recordOutcome(entry, ok, result, error, status) {
    entry.status = status || (ok ? 'succeeded' : 'failed');
    entry.ms = Date.now() - entry.t;
    entry.error = ok ? undefined : error;
    entry.result = ok ? result ?? null : undefined;
  },

  onResult(obj) {
    if (!obj || typeof obj !== 'object' || typeof obj.id !== 'string') return;
    const ok = obj.ok === true || (obj.ok === undefined && !obj.error);
    const error = obj.error ? String(obj.error) : 'Studio reported a failure without a message.';
    if (this.busy?.id === obj.id) {
      if (!obj.clientId || obj.clientId === this.busy.clientId) this.finish(obj.id, ok, obj.result, error);
      return;
    }
    const entry = this.history.find(item => item.id === obj.id);
    if (entry?.status === 'unknown' && obj.clientId === entry.client) this.recordOutcome(entry, ok, obj.result, error);
  },

  setState(s) {
    if (s && typeof s === 'object') {
      this.lastState = s;
      this.lastStateAt = Date.now();
    }
  },

  reportState(obj) {
    if (!obj?.clientId) {
      // Older pages can still report state when no MIDI-ready page is known.
      if (!this.primary()?.ready) this.setState(obj && typeof obj === 'object' && 'state' in obj ? obj.state : obj);
      return;
    }
    const client = this.clients.get(obj.clientId);
    if (!client) return;
    const previous = this.primary();
    client.ready = obj.ready === true;
    client.state = obj.state;
    const current = this.primary();
    if (current?.state && (current === client || current !== previous)) this.setState(current.state);
  },

  status(mode, port = PORT) {
    return {
      server: NAME,
      version: VERSION,
      bridgeProtocol: require('../bridge-contract.cjs').revision,
      configuredPort: PORT,
      mode,
      pid: process.pid,
      port,
      pageConnected: this.pageConnected(),
      clients: Array.from(this.clients.values()).map(c => ({ id: c.id, origin: c.origin, ua: c.ua, connectedAt: c.connectedAt, ready: !!c.ready })),
      primary: this.primary() ? this.primary().id : null,
      busy: this.busy ? { id: this.busy.id, method: this.busy.method, status: this.busy.entry.status } : null,
      queued: this.queue.length,
      lastStateAt: this.lastStateAt || null,
      history: this.history.slice(-50).reverse().map(({ result, ...row }) => row),
    };
  },

  closeAll() {
    this.clients.forEach(c => { try { c.res.end(); } catch (_) { /* ignore */ } });
  },
};

module.exports = bridge;
