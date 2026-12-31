import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function sendFile(res, filePath, cacheControl) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let reqPath = '/';
  let hasInviteParam = false;
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    reqPath = decodeURIComponent(url.pathname);
    hasInviteParam = url.searchParams.has('invite');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const normalized = path.posix.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let candidate = path.join(distDir, normalized === '/' ? 'index.html' : normalized);

  if (!candidate.startsWith(distDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const isHtmlOrSw =
      candidate.endsWith('index.html') || candidate.endsWith(`${path.sep}sw.js`);
    const isHashedAsset = candidate.includes(`${path.sep}assets${path.sep}`);
    const cacheControl = isHtmlOrSw
      ? 'no-cache, no-store, must-revalidate'
      : isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';

    if (method === 'HEAD') {
      const ext = path.extname(candidate).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': cacheControl,
      });
      res.end();
      return;
    }
    sendFile(res, candidate, cacheControl);
    return;
  }

  const isStaticAssetRequest =
    normalized.startsWith('/assets/') ||
    normalized.startsWith('/samples/') ||
    /\.(?:js|mjs|css|map|json|webmanifest|svg|png|jpe?g|webp|avif|ico|woff2?|wasm)$/i.test(normalized);

  if (isStaticAssetRequest) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('Asset Not Found');
    return;
  }

  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    if (method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      });
      res.end();
      return;
    }

    // Spoiler-free OpenGraph metadata for shared Mystery Snap & Friend Invite links
    if (normalized.startsWith('/s/') || normalized.startsWith('/add/')) {
      const isSnap = normalized.startsWith('/s/');
      const isSnapInvite = isSnap && hasInviteParam;
      const ogTitle = isSnapInvite
        ? 'You received a Mystery Snap Invite on Tessera'
        : isSnap
          ? 'You received a Mystery Snap on Tessera'
          : 'Add a friend on Tessera';
      const ogDesc = isSnapInvite
        ? 'Sign in to connect as friends and piece this mystery photo-puzzle together blind!'
        : isSnap
          ? 'Piece this mystery photo-puzzle together blind to reveal what was sent!'
          : 'Connect on Tessera to send private mystery photo-puzzles to each other.';
      const html = fs.readFileSync(indexHtml, 'utf8').replace(
        '</head>',
        `  <meta property="og:title" content="${ogTitle}" />\n  <meta property="og:description" content="${ogDesc}" />\n  <meta property="og:type" content="website" />\n  <meta name="twitter:card" content="summary" />\n  <meta name="twitter:title" content="${ogTitle}" />\n  <meta name="twitter:description" content="${ogDesc}" />\n</head>`
      );
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      });
      res.end(html);
      return;
    }

    sendFile(res, indexHtml, 'no-cache, no-store, must-revalidate');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

server.listen(port, host, () => {
  console.log(`Tessera server listening on http://localhost:${port}`);
});
