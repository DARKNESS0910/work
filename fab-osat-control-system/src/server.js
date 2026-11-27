'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { FabOsatControlEngine } = require('./engine/simulator');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function createAppServer(options = {}) {
  const engine = options.engine || new FabOsatControlEngine();
  const publicDir = options.publicDir || path.join(__dirname, '..', 'public');
  const sseClients = new Set();
  let autoTickEnabled = options.autoTick !== undefined ? Boolean(options.autoTick) : true;
  const tickIntervalMs = options.tickIntervalMs || 3500;

  function broadcastState() {
    const payload = JSON.stringify({
      autoTickEnabled,
      ...engine.getState()
    });
    for (const client of sseClients) {
      client.write(`data: ${payload}\n\n`);
    }
  }

  const timer = setInterval(() => {
    if (autoTickEnabled) {
      engine.tick();
      broadcastState();
    }
  }, tickIntervalMs);
  timer.unref();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, { autoTickEnabled, ...engine.getState() });
      }

      if (req.method === 'GET' && pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive'
        });
        res.write(`data: ${JSON.stringify({ autoTickEnabled, ...engine.getState() })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/ecid/')) {
        const ecid = decodeURIComponent(pathname.slice('/api/ecid/'.length));
        return sendJson(res, 200, engine.getDieByEcid(ecid));
      }

      if (req.method === 'POST' && pathname.startsWith('/api/control/')) {
        const body = await readJsonBody(req);
        const action = pathname.slice('/api/control/'.length);

        switch (action) {
          case 'stage':
            engine.setStage(body.stage);
            break;
          case 'mvp':
            engine.setMvpFocus(body.mvpFocus);
            break;
          case 'tick':
            engine.tick();
            break;
          case 'autotick':
            autoTickEnabled = Boolean(body.enabled);
            break;
          case 'r2r/params':
            engine.setR2rParams(body.toolId, body);
            break;
          case 'r2r/apply':
            engine.applyR2rSuggestion(body.toolId);
            break;
          case 'pdm':
            engine.setToolMaintenance(body.toolId, body.action);
            break;
          case 'yms/rules':
            engine.updateYmsRules(body);
            break;
          case 'yms/hold':
            engine.holdLot(body.lotId, body.reason);
            break;
          case 'yms/release':
            engine.releaseLot(body.lotId);
            break;
          case 'rtd/policy':
            engine.setRtdPolicy(body.policy);
            break;
          case 'rtd/dispatch':
            engine.dispatchLot(body.lotId, body.toolId);
            break;
          case 'adaptive-test':
            engine.setAdaptiveTestConfig(body);
            break;
          case 'fault':
            engine.injectFault(body.faultType);
            break;
          case 'reset':
            engine.reset();
            break;
          default:
            return sendJson(res, 404, { error: `Unknown control endpoint: ${action}` });
        }

        const state = { autoTickEnabled, ...engine.getState() };
        broadcastState();
        return sendJson(res, 200, state);
      }

      // Static asset serving (public/ and shared engine/ scripts)
      const safePath = pathname === '/' ? '/index.html' : pathname;
      let resolvedPath;
      if (safePath.startsWith('/engine/')) {
        const engineDir = path.resolve(__dirname, 'engine');
        resolvedPath = path.resolve(__dirname, `.${safePath}`);
        if (!resolvedPath.startsWith(engineDir)) {
          return sendJson(res, 403, { error: 'Forbidden' });
        }
      } else {
        resolvedPath = path.resolve(publicDir, `.${safePath}`);
        if (!resolvedPath.startsWith(path.resolve(publicDir))) {
          return sendJson(res, 403, { error: 'Forbidden' });
        }
      }
      if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        const ext = path.extname(resolvedPath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(resolvedPath).pipe(res);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Bad Request' });
    }
  });

  server.on('close', () => {
    clearInterval(timer);
    for (const client of sseClients) {
      client.end();
    }
    sseClients.clear();
  });

  return { server, engine };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3480;
  const { server } = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Fab & OSAT Control System running at http://127.0.0.1:${port}`);
  });
}

module.exports = { createAppServer };
