#!/usr/bin/env node
/* A Node stand-in for the `web` container (web/nginx.conf.template), for running openGym on a
   machine without Docker: serves the built frontend (frontend/dist) with the SPA fallback, the
   exercise media from catalogue/media, and proxies /api, /mcp and the OAuth discovery documents to
   the api and mcp processes. Development and testing only; production uses the nginx container.

   Env: GATEWAY_PORT (8080), API_URL (http://127.0.0.1:3000), MCP_URL (http://127.0.0.1:3100). */
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const DIST = join(root, 'frontend/dist');
const MEDIA = join(root, 'catalogue/media');
const PORT = Number(process.env.GATEWAY_PORT || 8080);
const API = new URL(process.env.API_URL || 'http://127.0.0.1:3000');
const MCP = new URL(process.env.MCP_URL || 'http://127.0.0.1:3100');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.mp4': 'video/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const DISCOVERY = /^\/\.well-known\/(oauth-authorization-server|oauth-protected-resource|openid-configuration)(\/mcp)?$/;

function proxy(req, res, target) {
  const headers = { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress, 'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'http' };
  const up = http.request({ hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers }, r => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('upstream unavailable'); });
  req.pipe(up);
}

function file(res, path, extra = {}) {
  let st;
  try { st = statSync(path); } catch { return false; }
  if (!st.isFile()) return false;
  res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'content-length': st.size, ...extra });
  createReadStream(path).pipe(res);
  return true;
}

/** A path under `base`, or null if it would leave it. */
const inside = (base, rel) => { const p = normalize(join(base, rel)); return p.startsWith(base + '/') ? p : null; };

http.createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/mcp' || path.startsWith('/api/oauth/') || DISCOVERY.test(path)) console.log(new Date().toISOString(), req.method, path, req.headers['user-agent']?.slice(0, 40) ?? '');
  if (path.startsWith('/api/') || DISCOVERY.test(path)) return proxy(req, res, API);
  if (path === '/mcp' && req.method === 'POST') {
    // Buffer the (small) JSON-RPC body to log what was asked, then forward it unchanged.
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      try {
        const m = JSON.parse(body.toString('utf8'))
        for (const x of Array.isArray(m) ? m : [m]) console.log('   ↳', x.method, x.params?.name || x.params?.uri || '')
      } catch { /* not JSON */ }
      const headers = { ...req.headers, 'content-length': String(body.length), 'x-forwarded-for': req.socket.remoteAddress, 'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'http' }
      const up = http.request({ hostname: MCP.hostname, port: MCP.port, path: req.url, method: 'POST', headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
      up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
      up.end(body)
    })
    return
  }
  if (path === '/mcp') return proxy(req, res, MCP);
  if (path.startsWith('/exercise-media/')) {
    // Same-origin only, like nginx: the media is licensed for use inside openGym (catalogue/media/NOTICE.md).
    const p = inside(MEDIA, path.slice('/exercise-media/'.length));
    if (p && file(res, p, { 'cross-origin-resource-policy': 'same-origin', 'cache-control': 'public, max-age=86400' })) return;
    res.writeHead(404); return res.end();
  }
  const p = path === '/' ? null : inside(DIST, path.slice(1));
  if (p && file(res, p)) return;
  file(res, join(DIST, 'index.html'), { 'cache-control': 'no-cache' }) || (res.writeHead(404), res.end());
}).listen(PORT, '127.0.0.1', () => console.log(`gateway on http://127.0.0.1:${PORT} → api ${API.origin}, mcp ${MCP.origin}`));
