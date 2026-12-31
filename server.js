import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import geoip from 'geoip-country';
import { handleAiApiRequest } from './server/aiProxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');
const publicDir = path.join(__dirname, 'public');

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

const DUTCH_PRIMARY_COUNTRIES = new Set(['NL', 'SR', 'AW', 'CW', 'SX', 'BQ']);

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

function normalizeIp(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let ip = raw.trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  // Strip port if an IPv4:port string slipped into X-Forwarded-For
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip;
}

function extractClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    const parts = xff.split(',').map(normalizeIp).filter(Boolean);
    const firstPublic = parts.find((ip) => !isPrivateIp(ip));
    if (firstPublic) return firstPublic;
    if (parts.length > 0) return parts[0];
  }
  const realIp = normalizeIp(req.headers['x-real-ip']);
  if (realIp) return realIp;
  return normalizeIp(req.socket?.remoteAddress || '');
}

function acceptLanguagePrefers(headerVal, targetLang) {
  if (!headerVal || typeof headerVal !== 'string') return false;
  const entries = headerVal
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().toLowerCase().split(';');
      const qParam = params.find((p) => p.trim().startsWith('q='));
      const q = qParam ? Number.parseFloat(qParam.split('=')[1]) : 1;
      return { lang: tag.split('-')[0], q: Number.isFinite(q) ? q : 1 };
    })
    .filter((e) => e.lang && e.q > 0)
    .sort((a, b) => b.q - a.q);

  if (entries.length === 0) return false;
  return entries[0].lang === targetLang;
}

function resolveCountryFromHeaders(req) {
  const candidates = [
    req.headers['x-appengine-country'],
    req.headers['cf-ipcountry'],
    req.headers['x-country-code'],
    req.headers['x-vercel-ip-country'],
  ];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const code = val.trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(code) && code !== 'ZZ' && code !== 'XX') {
        return code;
      }
    }
  }
  return null;
}

function detectInitialLocale(req, url) {
  const queryLang = url.searchParams.get('lang')?.trim().toLowerCase();
  if (queryLang === 'nl' || queryLang === 'en') {
    return { locale: queryLang, country: null, source: 'query' };
  }

  const acceptLang = typeof req.headers['accept-language'] === 'string' ? req.headers['accept-language'] : '';

  let country = resolveCountryFromHeaders(req);
  let source = country ? 'header' : 'default';

  if (!country) {
    const clientIp = extractClientIp(req);
    if (clientIp && !isPrivateIp(clientIp)) {
      const lookedUp = geoip.lookup(clientIp);
      if (lookedUp?.country) {
        country = lookedUp.country.toUpperCase();
        source = 'geoip';
      }
    }
  }

  if (country) {
    if (DUTCH_PRIMARY_COUNTRIES.has(country)) {
      return { locale: 'nl', country, source };
    }
    if (country === 'BE') {
      // Belgium: default to Dutch unless Accept-Language explicitly prioritizes French or English
      const prefersNonNl = acceptLanguagePrefers(acceptLang, 'fr') || acceptLanguagePrefers(acceptLang, 'en');
      return { locale: prefersNonNl ? 'en' : 'nl', country, source };
    }
    return { locale: 'en', country, source };
  }

  // Fallback for local/private IPs without proxy geo headers
  if (acceptLanguagePrefers(acceptLang, 'nl')) {
    return { locale: 'nl', country: null, source: 'accept-language' };
  }
  return { locale: 'en', country: null, source: 'default' };
}

function parseLinkLocaleHint(url) {
  const raw = url.searchParams.get('l')?.trim().toLowerCase();
  return raw === 'nl' || raw === 'en' ? raw : null;
}

function buildOgMeta(normalized, hasInviteParam, locale) {
  if (!normalized.startsWith('/s/') && !normalized.startsWith('/add/')) {
    return '';
  }
  const isSnap = normalized.startsWith('/s/');
  const isSnapInvite = isSnap && hasInviteParam;

  let ogTitle;
  let ogDesc;
  let ogLocale;
  if (locale === 'nl') {
    ogLocale = 'nl_NL';
    ogTitle = isSnapInvite
      ? 'Je hebt een Mystery Snap-uitnodiging op Tessera'
      : isSnap
        ? 'Je hebt een Mystery Snap ontvangen op Tessera'
        : 'Voeg een vriend toe op Tessera';
    ogDesc = isSnapInvite
      ? 'Log in om vrienden te worden en leg deze geheime fotopuzzel blind in elkaar!'
      : isSnap
        ? 'Leg deze geheime fotopuzzel blind in elkaar om te ontdekken wat er is gestuurd!'
        : 'Word vrienden op Tessera en stuur elkaar geheime fotopuzzels.';
  } else {
    ogLocale = 'en_US';
    ogTitle = isSnapInvite
      ? 'You received a Mystery Snap Invite on Tessera'
      : isSnap
        ? 'You received a Mystery Snap on Tessera'
        : 'Add a friend on Tessera';
    ogDesc = isSnapInvite
      ? 'Sign in to connect as friends and piece this mystery photo-puzzle together blind!'
      : isSnap
        ? 'Piece this mystery photo-puzzle together blind to reveal what was sent!'
        : 'Connect on Tessera to send private mystery photo-puzzles to each other.';
  }

  return `  <meta property="og:title" content="${ogTitle}" />\n  <meta property="og:description" content="${ogDesc}" />\n  <meta property="og:locale" content="${ogLocale}" />\n  <meta property="og:type" content="website" />\n  <meta name="twitter:card" content="summary" />\n  <meta name="twitter:title" content="${ogTitle}" />\n  <meta name="twitter:description" content="${ogDesc}" />\n`;
}

function sendHtml(res, method, indexHtml, normalized, hasInviteParam, detected, linkLocale) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Vary: 'X-Forwarded-For, Accept-Language',
  };
  if (method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  // Link preview crawlers (WhatsApp/iMessage/Telegram) hit from generic US IPs:
  // honor explicit ?lang= first, then sender link hint (?l=nl|en), else IP-detected locale.
  const metaLocale = detected.source === 'query' ? detected.locale : linkLocale || detected.locale;
  // Real browser recipients still get IP-detected initial language (falling back to ?l= if IP is private/unknown).
  const initialClientLocale =
    detected.source === 'default' && linkLocale ? linkLocale : detected.locale;

  const localeScript = `  <script>window.__TESSERA_INITIAL_LOCALE__=${JSON.stringify(initialClientLocale)};window.__TESSERA_IP_COUNTRY__=${JSON.stringify(detected.country)};</script>\n`;
  const ogTags = buildOgMeta(normalized, hasInviteParam, metaLocale);
  const rawHtml = fs.readFileSync(indexHtml, 'utf8');
  let html = rawHtml
    .replace('<html lang="en">', `<html lang="${metaLocale}">`)
    .replace('</head>', `${localeScript}${ogTags}</head>`);

  if (metaLocale === 'nl') {
    html = html
      .replace(
        /<title>[^<]*<\/title>/,
        '<title>Tessera — Fotopuzzels &amp; Mystery Snaps</title>'
      )
      .replace(
        /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
        '<meta name="description" content="Tessera — persoonlijke fotopuzzels met slimme kleursortering, eigen bakjes en geheime Mystery Snaps voor vrienden." />'
      );
  }

  res.writeHead(200, headers);
  res.end(html);
}

function sendFile(res, filePath, cacheControl) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';

  let url;
  let reqPath = '/';
  let hasInviteParam = false;
  try {
    url = new URL(req.url || '/', 'http://localhost');
    reqPath = decodeURIComponent(url.pathname);
    hasInviteParam = url.searchParams.has('invite');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const normalized = path.posix.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');

  // AI Proxy & Quota endpoints (GET + POST)
  if (normalized.startsWith('/api/ai/')) {
    if (method !== 'GET' && method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    const assetRoot = fs.existsSync(path.join(distDir, 'image-bank')) ? distDir : publicDir;
    await handleAiApiRequest(req, res, url, normalized, {
      clientIp: extractClientIp(req),
      publicDir: assetRoot,
    });
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  // IP-based locale detection endpoint
  if (normalized === '/api/locale') {
    const detected = detectInitialLocale(req, url);
    const body = JSON.stringify(detected);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'X-Forwarded-For, Accept-Language',
    });
    if (method === 'HEAD') {
      res.end();
    } else {
      res.end(body);
    }
    return;
  }

  const indexHtml = path.join(distDir, 'index.html');
  let candidate = path.join(distDir, normalized === '/' ? 'index.html' : normalized);

  if (!candidate.startsWith(distDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  // Always inject IP-detected initial locale into index.html
  if (candidate === indexHtml && fs.existsSync(indexHtml)) {
    const detected = detectInitialLocale(req, url);
    sendHtml(res, method, indexHtml, normalized, hasInviteParam, detected, parseLinkLocaleHint(url));
    return;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const isSw = candidate.endsWith(`${path.sep}sw.js`);
    const isHashedAsset = candidate.includes(`${path.sep}assets${path.sep}`);
    const isBankAsset =
      candidate.includes(`${path.sep}image-bank${path.sep}`) ||
      candidate.includes(`${path.sep}daily-wasgij${path.sep}`);
    const cacheControl = isSw
      ? 'no-cache, no-store, must-revalidate'
      : isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : isBankAsset
          ? 'public, max-age=604800'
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
    normalized.startsWith('/image-bank/') ||
    normalized.startsWith('/daily-wasgij/') ||
    /\.(?:js|mjs|css|map|json|webmanifest|svg|png|jpe?g|webp|avif|ico|woff2?|wasm)$/i.test(normalized);

  if (isStaticAssetRequest) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('Asset Not Found');
    return;
  }

  if (fs.existsSync(indexHtml)) {
    const detected = detectInitialLocale(req, url);
    sendHtml(res, method, indexHtml, normalized, hasInviteParam, detected, parseLinkLocaleHint(url));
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
