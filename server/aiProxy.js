import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'poised-valve-7m2sj';

const DIRECTOR_MODEL = process.env.GEMINI_DIRECTOR_MODEL || 'gemini-3.5-flash-lite';
const STUDIO_IMAGE_MODEL = process.env.GEMINI_STUDIO_IMAGE_MODEL || 'gemini-3.1-flash-image';
const WASGIJ_SOLUTION_MODEL = process.env.GEMINI_WASGIJ_SOLUTION_MODEL || 'gemini-3-pro-image';

const GUEST_COOKIE_NAME = 'tessera_guest_ai';
const GUEST_LIFETIME_LIMIT = 1;
const FREE_MONTHLY_LIMIT = 3;
const MAX_JSON_BODY_BYTES = 12 * 1024 * 1024; // Up to 12 MB for base64 Photo-to-Wasgij / Sketch

const COOKIE_SECRET =
  process.env.AI_QUOTA_SECRET ||
  crypto.createHash('sha256').update(`tessera-ai-quota-${FIREBASE_PROJECT_ID}`).digest('hex');

const QUOTA_STORE_PATH = path.resolve(process.cwd(), '.local-ai-quotas.json');

// Prompt Masters (mirrored server-side so prompt engineering stays authoritative & tamper-proof)
const STYLE_PROMPTS = {
  wimmelbilder:
    'Hand-drawn ink and watercolor bustling comic illustration, crisp black outlines, dozens of quirky mini-stories happening simultaneously, flat bright daylight, zero depth-of-field blur.',
  painterly_oil:
    'Rich impasto oil painting with visible brushwork, warm golden-hour lighting, vibrant pigments, detailed foliage and architecture, crisp focus across the entire canvas.',
  isometric_diorama:
    'Isometric tilt-shift miniature diorama, hyper-detailed handcrafted clay and wood textures, warm studio lighting, packed with tiny colorful props and rooms.',
  editorial_photo:
    'Ultra-sharp 35mm architectural/travel photograph, deep depth of field (f/11, sharp front to back), rich natural textures, balanced daylight, zero bokeh or motion blur.',
};

const COMPLEXITY_PROMPTS = {
  relaxing:
    'Compose with 6-8 clearly distinct, vibrant color zones and bold, recognizable objects. Bright even lighting, sharp focus edge-to-edge, distinct textures in every quadrant, and clear outlines separating subjects.',
  balanced:
    'Dense, richly detailed scene with layered foreground, midground, and background elements. Natural color harmony with abundant small recognizable props, architectural details, and varied surface textures throughout.',
  challenging:
    'Intricate, tightly packed composition with repeating organic or geometric motifs, a cohesive analogous color palette (3-4 closely related hues), fine-grain textures, and subtle tonal shifts across the frame.',
  brutal:
    'Ultra-complex visual labyrinth using a near-monochromatic color palette with micro-variations in shade. Dense, overlapping repeating patterns, intricate symmetry, and minimal distinct landmarks; razor-sharp focus throughout.',
};

const WASGIJ_DIRECTOR_SYSTEM_PROMPT = `You are the Puzzle Director for Tessera AI Wasgij ("Mystery Box" jigsaw puzzles).
Given a user's scene idea (or description of an uploaded photo / rough sketch), a twist mode, and a target language (en or nl), output STRICT JSON with these exact keys:
{
  "title": "Short evocative title (3-6 words, in target language)",
  "box_tagline": "Playful 1-sentence mystery hook shown on the Box Cover without spoiling the solution (in target language)",
  "clue_prompt": "Detailed English visual generation prompt for the Box Cover (if generated from text/sketch)",
  "solution_prompt": "Detailed English visual generation prompt for the Hidden Puzzle Solution that pays off 3-4 visual clues",
  "hints_leaflet": ["Hint 1 (gentle directional clue, in target language)", "Hint 2 (medium clue about a key zone, in target language)", "Hint 3 (specific clue about the punchline without giving away everything, in target language)"]
}

NON-NEGOTIABLE RULES:
1. NO PHOTOREALISM: Lock a dense, vibrant, hand-drawn comic/Wimmelbilder illustration style (crisp ink outlines, rich watercolor/gouache fills, expressive faces, zero empty negative space, no text/speech bubbles, no white borders).
2. WIDE CAMERA PULL-BACK: If the user uploaded a photo or close-up, ALWAYS pull the camera back into a wide establishing shot (over-the-shoulder, across the room, or reverse POV) using the uploaded photo strictly for character likenesses, outfits, and setting.
3. OPPOSITE-WALL RULE (for twist="original" / 180-degree reverse POV): Explicitly describe a COMPLETELY DIFFERENT opposite wall/focal area behind the viewer so the image model never duplicates the Box Cover's background wall.
4. JIGSAW PLAYABILITY: Specify bright even daylight, razor-sharp focus edge-to-edge (f/11 equivalent, zero bokeh/blur), and distinct visual storytelling in every quadrant.
5. NATURAL COPY: Never use em dashes (—) in titles, taglines, or hints. Use plain commas, colons, or periods instead.`;

// =============================================================================
// Quota Persistence (Lightweight JSON file + in-memory cache; ready for Firestore)
// =============================================================================
let quotaState = { users: {}, guests: {}, ips: {} };
try {
  if (fs.existsSync(QUOTA_STORE_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(QUOTA_STORE_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      quotaState = {
        users: parsed.users || {},
        guests: parsed.guests || {},
        ips: parsed.ips || {},
      };
    }
  }
} catch {
  // Fresh state if file unreadable
}

function persistQuotaState() {
  try {
    fs.writeFileSync(QUOTA_STORE_PATH, JSON.stringify(quotaState, null, 2), 'utf8');
  } catch {
    // Non-fatal on read-only containers
  }
}

function getNextMonthResetIso(now = new Date()) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return next.toISOString();
}

function getCurrentMonthKey(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function hashIp(ip) {
  return crypto
    .createHmac('sha256', COOKIE_SECRET)
    .update(ip || 'unknown')
    .digest('hex')
    .slice(0, 24);
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = {};
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    map[k] = decodeURIComponent(v);
  }
  return map;
}

function signGuestToken(guestId) {
  const sig = crypto
    .createHmac('sha256', COOKIE_SECRET)
    .update(guestId)
    .digest('base64url')
    .slice(0, 24);
  return `${guestId}.${sig}`;
}

function verifyGuestToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const guestId = token.slice(0, dot);
  const expected = signGuestToken(guestId);
  if (token.length !== expected.length) return null;
  try {
    const ok = crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
    return ok ? guestId : null;
  } catch {
    return null;
  }
}

// =============================================================================
// Firebase Auth ID Token Verification (RS256 via Google Public x509 Certs)
// =============================================================================
let cachedCerts = { certs: null, expiresAt: 0 };

async function getFirebaseCerts() {
  const now = Date.now();
  if (cachedCerts.certs && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) throw new Error('Could not fetch Firebase signing certificates.');
  const certs = await resp.json();
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = { certs, expiresAt: now + Math.max(60, maxAgeSec - 30) * 1000 };
  return certs;
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

async function verifyFirebaseIdToken(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    if (header.alg !== 'RS256' || !header.kid) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;

    const certs = await getFirebaseCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signature = base64UrlDecode(parts[2]);
    const valid = verifier.verify(cert, signature);
    return valid ? { uid: payload.sub, email: payload.email || '' } : null;
  } catch {
    return null;
  }
}

async function resolveCallerQuota(req, res, clientIp) {
  const liveAiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const verifiedUser = await verifyFirebaseIdToken(req);

  if (verifiedUser) {
    const monthKey = getCurrentMonthKey();
    let rec = quotaState.users[verifiedUser.uid];
    if (!rec || rec.monthKey !== monthKey) {
      rec = {
        userId: verifiedUser.uid,
        tier: 'free',
        monthlyLimit: FREE_MONTHLY_LIMIT,
        usedThisMonth: 0,
        monthKey,
        resetAt: getNextMonthResetIso(),
      };
      quotaState.users[verifiedUser.uid] = rec;
      persistQuotaState();
    }
    const remaining = Math.max(0, rec.monthlyLimit - rec.usedThisMonth);
    return {
      isGuest: false,
      userId: verifiedUser.uid,
      tier: rec.tier,
      limit: rec.monthlyLimit,
      used: rec.usedThisMonth,
      remaining,
      resetAt: rec.resetAt,
      liveAiConfigured,
      consume: () => {
        rec.usedThisMonth += 1;
        persistQuotaState();
        return {
          isGuest: false,
          tier: rec.tier,
          limit: rec.monthlyLimit,
          used: rec.usedThisMonth,
          remaining: Math.max(0, rec.monthlyLimit - rec.usedThisMonth),
          resetAt: rec.resetAt,
          liveAiConfigured,
        };
      },
    };
  }

  // Guest caller: signed HttpOnly cookie + salted IP hash guard
  const cookies = parseCookies(req);
  let guestId = verifyGuestToken(cookies[GUEST_COOKIE_NAME]);
  let needsCookieSet = false;
  if (!guestId) {
    guestId = `g_${crypto.randomBytes(12).toString('hex')}`;
    needsCookieSet = true;
  }
  const ipHash = hashIp(clientIp);
  const guestUsed = Number(quotaState.guests[guestId] || 0);
  // Allow IP-level fallback tracking only for public non-local IPs so multiple local QA browsers stay testable
  const isLocal = !clientIp || clientIp === '127.0.0.1' || clientIp === '::1';
  const ipUsed = isLocal ? 0 : Number(quotaState.ips[ipHash] || 0);
  const used = Math.max(guestUsed, ipUsed);
  const remaining = Math.max(0, GUEST_LIFETIME_LIMIT - used);

  if (needsCookieSet && res) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.K_SERVICE);
    const cookieParts = [
      `${GUEST_COOKIE_NAME}=${encodeURIComponent(signGuestToken(guestId))}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${60 * 60 * 24 * 365}`,
    ];
    if (isHttps) cookieParts.push('Secure');
    res.setHeader('Set-Cookie', cookieParts.join('; '));
  }

  return {
    isGuest: true,
    guestId,
    tier: 'guest',
    limit: GUEST_LIFETIME_LIMIT,
    used,
    remaining,
    resetAt: null,
    liveAiConfigured,
    consume: () => {
      quotaState.guests[guestId] = (quotaState.guests[guestId] || 0) + 1;
      if (!isLocal) {
        quotaState.ips[ipHash] = (quotaState.ips[ipHash] || 0) + 1;
      }
      persistQuotaState();
      const nextUsed = Math.max(quotaState.guests[guestId], isLocal ? 0 : quotaState.ips[ipHash] || 0);
      return {
        isGuest: true,
        tier: 'guest',
        limit: GUEST_LIFETIME_LIMIT,
        used: nextUsed,
        remaining: Math.max(0, GUEST_LIFETIME_LIMIT - nextUsed),
        resetAt: null,
        liveAiConfigured,
      };
    },
  };
}

// =============================================================================
// HTTP Helpers
// =============================================================================
function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(Object.assign(new Error('Request payload too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { status: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

function isSafetyBlockResponse(json) {
  if (json?.promptFeedback?.blockReason) return true;
  const candidates = json?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return false;
  const reason = candidates[0]?.finishReason;
  return (
    reason === 'SAFETY' ||
    reason === 'PROHIBITED_CONTENT' ||
    reason === 'IMAGE_SAFETY' ||
    reason === 'RECITATION' ||
    reason === 'BLOCKLIST'
  );
}

// =============================================================================
// Live Google Gemini REST Calls (Director + Nano Banana Image Models)
// =============================================================================
async function callGeminiRest(model, body) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = json?.error?.message || `Gemini API returned HTTP ${resp.status}`;
    const err = new Error(errMsg);
    err.status = resp.status;
    throw err;
  }
  if (isSafetyBlockResponse(json)) {
    const err = new Error('Safety filter blocked this prompt.');
    err.code = 'SAFETY_BLOCKED';
    err.status = 422;
    throw err;
  }
  return json;
}

function extractInlineImageFromGemini(json) {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    const inline = part.inlineData || part.inline_data;
    if (inline?.data && inline?.mimeType) {
      return `data:${inline.mimeType};base64,${inline.data}`;
    }
  }
  return null;
}

async function generateLiveStudioImage({ subject, styleMasterId, complexityTier, pieceCount }) {
  const resolution = pieceCount > 200 ? '2K' : '1K';
  const styleBlock = STYLE_PROMPTS[styleMasterId] || STYLE_PROMPTS.wimmelbilder;
  const complexityBlock = COMPLEXITY_PROMPTS[complexityTier] || COMPLEXITY_PROMPTS.balanced;
  const fullPrompt = `${subject.trim()}. ${styleBlock} ${complexityBlock} Landscape 4:3 full-bleed jigsaw puzzle artwork with no borders, no frames, no watermarks, and no text.`;

  const json = await callGeminiRest(STUDIO_IMAGE_MODEL, {
    contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: {
        aspectRatio: '4:3',
        imageSize: resolution,
      },
    },
  });

  const imageDataUrl = extractInlineImageFromGemini(json);
  if (!imageDataUrl) {
    const err = new Error('Safety filter or empty response from image model.');
    err.code = 'SAFETY_BLOCKED';
    err.status = 422;
    throw err;
  }
  return { imageDataUrl, modelUsed: STUDIO_IMAGE_MODEL, resolution };
}

async function runLiveWasgijDirector({
  inputMode,
  promptText,
  referenceImageDataUrl,
  twistType,
  locale,
}) {
  const twistGuide =
    twistType === 'original'
      ? 'Original (Classic Reverse POV): "What are they staring at?" Enforce the OPPOSITE-WALL RULE: the solution flips 180 degrees from behind the crowd to reveal a completely different opposite wall/scene.'
      : twistType === 'destiny'
        ? 'Destiny (Time Travel): "30 years later." Same location and recognizable characters aged and transformed in funny, heartwarming ways.'
        : 'Mystery (Comedic Aftermath): "What happens 2 minutes later?" Same location and characters right after all the foreshadowed chaos erupts.';

  const userParts = [
    {
      text: `Target language for title, box_tagline, and hints_leaflet: ${locale === 'nl' ? 'Dutch (Nederlands)' : 'English'}.
Input type: ${inputMode}.
Twist Mode: ${twistGuide}
User scenario / caption: ${promptText || 'A lively scene with characters and visual surprises.'}
Return strict JSON only.`,
    },
  ];
  const parsedImg = parseDataUrl(referenceImageDataUrl);
  if (parsedImg) {
    userParts.push({ inlineData: { mimeType: parsedImg.mimeType, data: parsedImg.base64 } });
  }

  const json = await callGeminiRest(DIRECTOR_MODEL, {
    systemInstruction: { parts: [{ text: WASGIJ_DIRECTOR_SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.85,
    },
  });

  const textPart = json?.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === 'string')?.text;
  if (!textPart) throw new Error('Director returned empty JSON.');
  const plan = JSON.parse(textPart);
  const hints = Array.isArray(plan.hints_leaflet) ? plan.hints_leaflet.slice(0, 3) : [];
  while (hints.length < 3) {
    hints.push(
      locale === 'nl'
        ? 'Let op de blikken en wijzende handen op de doos: elke aanwijzing komt terug in de puzzel!'
        : 'Follow the characters’ eyelines and pointing hands on the box: every clue pays off!'
    );
  }
  return {
    title: String(plan.title || 'Mystery Box Twist').slice(0, 72),
    boxTagline: String(plan.box_tagline || '').slice(0, 220),
    cluePrompt: String(plan.clue_prompt || promptText || ''),
    solutionPrompt: String(plan.solution_prompt || promptText || ''),
    hintsLeaflet: [String(hints[0]), String(hints[1]), String(hints[2])],
  };
}

async function generateLiveWasgijClue({ cluePrompt, sketchDataUrl }) {
  const parts = [
    {
      text: `WASGIJ BOX COVER (CLUE ARTWORK). Hand-drawn vibrant ink-and-watercolor Wimmelbilder comic illustration, crisp black outlines, expressive characters, zero empty negative space, bright even daylight, razor-sharp focus edge-to-edge, no text, no speech bubbles, no border. Scene: ${cluePrompt}`,
    },
  ];
  const sketch = parseDataUrl(sketchDataUrl);
  if (sketch) {
    parts.push({ inlineData: { mimeType: sketch.mimeType, data: sketch.base64 } });
  }
  const json = await callGeminiRest(STUDIO_IMAGE_MODEL, {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '4:3', imageSize: '1K' },
    },
  });
  const imageDataUrl = extractInlineImageFromGemini(json);
  if (!imageDataUrl) {
    const err = new Error('Could not render Box Cover.');
    err.code = 'SAFETY_BLOCKED';
    err.status = 422;
    throw err;
  }
  return { clueImageDataUrl: imageDataUrl, modelUsed: STUDIO_IMAGE_MODEL };
}

async function generateLiveWasgijSolution({
  clueImageDataUrl,
  solutionPrompt,
  twistType,
  pieceCount,
}) {
  const resolution = pieceCount > 200 ? '2K' : '1K';
  const twistDirective =
    twistType === 'original'
      ? 'REVERSE 180-DEGREE POV: Pull back over the shoulders of the crowd from the Box Cover to show WHAT THEY ARE STARING AT on the completely different opposite wall/scene (do NOT duplicate the Box Cover back wall).'
      : twistType === 'destiny'
        ? 'DESTINY TIME-JUMP (30 YEARS LATER): Pull back into a wide establishing shot of the same location and recognizable characters aged and transformed 30 years later.'
        : 'MYSTERY AFTERMATH (2 MINUTES LATER): Pull back into a wide establishing shot showing the hilarious chaotic aftermath 2 minutes after the Box Cover moment.';

  const parts = [
    {
      text: `WASGIJ HIDDEN PUZZLE SOLUTION. ${twistDirective}
Use the attached Box Cover image strictly for character likenesses, outfits, props, and setting continuity, ALWAYS rendered in vibrant hand-drawn ink-and-watercolor Wimmelbilder comic illustration style (NEVER photorealistic).
Scene to illustrate: ${solutionPrompt}
MANDATORY: Wide establishing perspective shift, dense edge-to-edge detail across all four quadrants, sharp focus everywhere (f/11 equivalent, zero blur/bokeh), no borders, no speech bubbles, no text.`,
    },
  ];
  const ref = parseDataUrl(clueImageDataUrl);
  if (ref) {
    parts.push({ inlineData: { mimeType: ref.mimeType, data: ref.base64 } });
  }

  const json = await callGeminiRest(WASGIJ_SOLUTION_MODEL, {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      thinkingConfig: { thinkingLevel: 'HIGH' },
      imageConfig: { aspectRatio: '4:3', imageSize: resolution },
    },
  });

  const imageDataUrl = extractInlineImageFromGemini(json);
  if (!imageDataUrl) {
    const err = new Error('Safety filter or empty response from solution model.');
    err.code = 'SAFETY_BLOCKED';
    err.status = 422;
    throw err;
  }
  return { solutionImageDataUrl: imageDataUrl, modelUsed: WASGIJ_SOLUTION_MODEL, resolution };
}

// =============================================================================
// Built-In Curated Sandbox Fallback (Real Nano Banana Artworks When Unfunded)
// =============================================================================
function readPublicImageAsDataUrl(publicRoot, relPath) {
  const full = path.join(publicRoot, relPath.replace(/^\/+/, ''));
  const bytes = fs.readFileSync(full);
  return `data:image/webp;base64,${bytes.toString('base64')}`;
}

function pickSandboxStudioAsset(styleMasterId, complexityTier, subject) {
  const catByStyle = {
    wimmelbilder: 'comics',
    painterly_oil: 'villages',
    isometric_diorama: 'patterns',
    editorial_photo: 'nature',
  };
  const tier = ['relaxing', 'balanced', 'challenging', 'brutal'].includes(complexityTier)
    ? complexityTier
    : 'balanced';
  const cat = catByStyle[styleMasterId] || 'villages';
  const hash = crypto
    .createHash('sha256')
    .update(`${subject || ''}:${styleMasterId}:${tier}`)
    .digest()[0];
  const variant = (hash % 2) + 1;
  return `/image-bank/${tier}-${cat}-${variant}.webp`;
}

function pickSandboxWasgijPair(twistType, promptText, locale) {
  const isMuseum =
    twistType === 'original' ||
    /museum|gallery|art|painting|statue|crowd|staring|kunst|schilder/i.test(promptText || '');
  if (isMuseum) {
    return {
      cluePath: '/daily-wasgij/museum-clue.webp',
      solutionPath: '/daily-wasgij/museum-solution.webp',
      title:
        locale === 'nl'
          ? 'Paniek in het kunstmuseum'
          : 'Shock at the Grand Gallery',
      boxTagline:
        locale === 'nl'
          ? 'Iedereen schrikt en wijst jouw kant op. Draai de camera 180° en puzzel wat ze zien!'
          : 'Everyone is gasping and pointing past you. Flip the camera 180° and puzzle what they see!',
      hintsLeaflet:
        locale === 'nl'
          ? [
              'Leg eerst de onderrand: daar zie je de ruggen van het meisje in de gele tuinbroek, de bewaker en de kinderen met rode petjes.',
              'De middenwand heeft rode fluwelen gordijnen tussen marmeren zuilen, met een beroemd schilderij.',
              'Kijk rond de houten trap en de marmeren sokkel: twee eigenwijze katten hebben de zaal overgenomen!',
            ]
          : [
              'Build the bottom edge first: spot the backs of the girl in yellow overalls, the blue guard, and the red-cap kids.',
              'The center wall features crimson velvet curtains between marble columns framing a famous portrait.',
              'Look near the stepladder and marble pedestal: two unexpected furry art critics stole the show!',
            ],
    };
  }
  return {
    cluePath: '/daily-wasgij/brunch-clue.webp',
    solutionPath: '/daily-wasgij/brunch-solution.webp',
    title:
      locale === 'nl'
        ? 'Zondagsbrunch aan de gracht'
        : 'Canal-Side Brunch Chaos',
    boxTagline:
      locale === 'nl'
        ? 'Ober, teckel, meeuw & een hoge kaasboot. Puzzel wat er 2 minuten later gebeurt!'
        : 'Waiter, dachshund, seagull & a very tall cheese boat. Puzzle what happens 2 minutes later!',
    hintsLeaflet:
      locale === 'nl'
        ? [
            'Begin bij de gracht rechts: de kaasboot paste net niet onder de brug door, dus zoek gele kazen in het water.',
            'Kijk naar de gestreepte luifel linksboven: de brutale meeuw ging er met een wafel vandoor.',
            'Volg linksonder het rode schort en de vliegende croissants rond de teckel!',
          ]
        : [
            'Start on the canal to the right: the cheese boat clipped the low bridge, so look for yellow wheels floating in the water.',
            'Check the striped awning top-left: that greedy seagull didn’t leave empty-beaked.',
            'Follow the red apron and flying croissants in the lower-left terrace around the excited dachshund!',
          ],
  };
}

// =============================================================================
// Main Router for `/api/ai/*`
// =============================================================================
export async function handleAiApiRequest(req, res, url, normalizedPath, { clientIp, publicDir }) {
  const method = req.method || 'GET';

  try {
    // 1. GET /api/ai/quota
    if (normalizedPath === '/api/ai/quota' && method === 'GET') {
      const q = await resolveCallerQuota(req, res, clientIp);
      sendJson(res, 200, {
        isGuest: q.isGuest,
        tier: q.tier,
        limit: q.limit,
        used: q.used,
        remaining: q.remaining,
        resetAt: q.resetAt,
        liveAiConfigured: q.liveAiConfigured,
      });
      return true;
    }

    // 2. GET /api/ai/daily — Zero-cost cached Daily Featured AI Puzzle
    if (normalizedPath === '/api/ai/daily' && method === 'GET') {
      const utcDay = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
      const idx = Math.abs(utcDay) % 2;
      const featuredId = idx === 0 ? 'daily-wasgij-brunch' : 'daily-wasgij-museum';
      sendJson(res, 200, {
        dateKey: new Date().toISOString().slice(0, 10),
        featuredId,
        quotaCost: 0,
      });
      return true;
    }

    // 3. POST /api/ai/studio — Generate bespoke AI Puzzle Studio image
    if (normalizedPath === '/api/ai/studio' && method === 'POST') {
      const quota = await resolveCallerQuota(req, res, clientIp);
      if (quota.remaining <= 0) {
        sendJson(res, 429, {
          code: 'QUOTA_EXCEEDED',
          error: quota.isGuest
            ? 'Free guest trial used. Sign in to unlock 3 free AI puzzles every month.'
            : 'Monthly AI puzzle limit reached.',
          quota: {
            isGuest: quota.isGuest,
            tier: quota.tier,
            limit: quota.limit,
            used: quota.used,
            remaining: 0,
            resetAt: quota.resetAt,
            liveAiConfigured: quota.liveAiConfigured,
          },
        });
        return true;
      }

      const body = await readJsonBody(req);
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const styleMasterId = typeof body.styleMasterId === 'string' ? body.styleMasterId : 'wimmelbilder';
      const complexityTier = typeof body.complexityTier === 'string' ? body.complexityTier : 'balanced';
      const pieceCount = Number(body.pieceCount) || 100;

      if (subject.length < 3 || subject.length > 320) {
        sendJson(res, 400, { error: 'Please describe your scene in 3 to 320 characters.' });
        return true;
      }

      const resolution = pieceCount > 200 ? '2K' : '1K';
      let result;
      let previewMode = false;

      if (quota.liveAiConfigured) {
        result = await generateLiveStudioImage({
          subject,
          styleMasterId,
          complexityTier,
          pieceCount,
        });
      } else {
        // Curated Nano Banana sandbox preview (zero external API billing)
        await new Promise((r) => setTimeout(r, 900));
        const rel = pickSandboxStudioAsset(styleMasterId, complexityTier, subject);
        result = {
          imageDataUrl: readPublicImageAsDataUrl(publicDir, rel),
          modelUsed: `${STUDIO_IMAGE_MODEL} (preview)`,
          resolution,
        };
        previewMode = true;
      }

      const updatedQuota = quota.consume();
      sendJson(res, 200, {
        title: subject.slice(0, 48),
        imageDataUrl: result.imageDataUrl,
        aiMeta: {
          modelUsed: result.modelUsed,
          resolution: result.resolution,
          styleMasterId,
          complexityTier,
          synthIdPresent: true,
          previewMode,
        },
        quota: updatedQuota,
      });
      return true;
    }

    // 4. POST /api/ai/wasgij/direct — Step 1: Director JSON + Box Cover (no quota charged yet)
    if (normalizedPath === '/api/ai/wasgij/direct' && method === 'POST') {
      const quota = await resolveCallerQuota(req, res, clientIp);
      if (quota.remaining <= 0) {
        sendJson(res, 429, {
          code: 'QUOTA_EXCEEDED',
          error: quota.isGuest
            ? 'Free guest trial used. Sign in to unlock 3 free AI puzzles every month.'
            : 'Monthly AI puzzle limit reached.',
          quota: {
            isGuest: quota.isGuest,
            tier: quota.tier,
            limit: quota.limit,
            used: quota.used,
            remaining: 0,
            resetAt: quota.resetAt,
            liveAiConfigured: quota.liveAiConfigured,
          },
        });
        return true;
      }

      const body = await readJsonBody(req);
      const inputMode = ['text', 'photo', 'sketch'].includes(body.inputMode)
        ? body.inputMode
        : 'text';
      const twistType = ['mystery', 'original', 'destiny'].includes(body.twistType)
        ? body.twistType
        : 'mystery';
      const promptText = typeof body.promptText === 'string' ? body.promptText.trim() : '';
      const locale = body.locale === 'nl' ? 'nl' : 'en';
      const referenceImageDataUrl =
        typeof body.referenceImageDataUrl === 'string' ? body.referenceImageDataUrl : '';

      if (inputMode === 'text' && promptText.length < 3) {
        sendJson(res, 400, { error: 'Please describe your Wasgij scenario first.' });
        return true;
      }
      if ((inputMode === 'photo' || inputMode === 'sketch') && !parseDataUrl(referenceImageDataUrl)) {
        sendJson(res, 400, { error: 'Please provide a valid image or sketch.' });
        return true;
      }

      if (quota.liveAiConfigured) {
        const plan = await runLiveWasgijDirector({
          inputMode,
          promptText,
          referenceImageDataUrl,
          twistType,
          locale,
        });
        let clueImageDataUrl = referenceImageDataUrl;
        if (inputMode !== 'photo') {
          const clueRes = await generateLiveWasgijClue({
            cluePrompt: plan.cluePrompt,
            sketchDataUrl: inputMode === 'sketch' ? referenceImageDataUrl : '',
          });
          clueImageDataUrl = clueRes.clueImageDataUrl;
        }
        sendJson(res, 200, {
          title: plan.title,
          boxTagline: plan.boxTagline,
          solutionPrompt: plan.solutionPrompt,
          hintsLeaflet: plan.hintsLeaflet,
          clueImageDataUrl,
          twistType,
          previewMode: false,
        });
      } else {
        await new Promise((r) => setTimeout(r, 750));
        const pair = pickSandboxWasgijPair(twistType, promptText, locale);
        const clueImageDataUrl =
          inputMode === 'photo' && parseDataUrl(referenceImageDataUrl)
            ? referenceImageDataUrl
            : readPublicImageAsDataUrl(publicDir, pair.cluePath);
        sendJson(res, 200, {
          title: pair.title,
          boxTagline: pair.boxTagline,
          solutionPrompt: pair.solutionPath,
          hintsLeaflet: pair.hintsLeaflet,
          clueImageDataUrl,
          twistType,
          previewMode: true,
        });
      }
      return true;
    }

    // 5. POST /api/ai/wasgij/solution — Step 2: Generate Hidden Solution & deduct 1 quota
    if (normalizedPath === '/api/ai/wasgij/solution' && method === 'POST') {
      const quota = await resolveCallerQuota(req, res, clientIp);
      if (quota.remaining <= 0) {
        sendJson(res, 429, {
          code: 'QUOTA_EXCEEDED',
          error: 'AI generation quota reached.',
          quota: {
            isGuest: quota.isGuest,
            tier: quota.tier,
            limit: quota.limit,
            used: quota.used,
            remaining: 0,
            resetAt: quota.resetAt,
            liveAiConfigured: quota.liveAiConfigured,
          },
        });
        return true;
      }

      const body = await readJsonBody(req);
      const twistType = ['mystery', 'original', 'destiny'].includes(body.twistType)
        ? body.twistType
        : 'mystery';
      const solutionPrompt = typeof body.solutionPrompt === 'string' ? body.solutionPrompt : '';
      const clueImageDataUrl = typeof body.clueImageDataUrl === 'string' ? body.clueImageDataUrl : '';
      const pieceCount = Number(body.pieceCount) || 100;
      const resolution = pieceCount > 200 ? '2K' : '1K';

      let solutionRes;
      let previewMode = false;

      if (quota.liveAiConfigured) {
        solutionRes = await generateLiveWasgijSolution({
          clueImageDataUrl,
          solutionPrompt,
          twistType,
          pieceCount,
        });
      } else {
        await new Promise((r) => setTimeout(r, 1100));
        const safeSolutionPath =
          solutionPrompt === '/daily-wasgij/museum-solution.webp'
            ? '/daily-wasgij/museum-solution.webp'
            : '/daily-wasgij/brunch-solution.webp';
        solutionRes = {
          solutionImageDataUrl: readPublicImageAsDataUrl(publicDir, safeSolutionPath),
          modelUsed: `${WASGIJ_SOLUTION_MODEL} (preview)`,
          resolution,
        };
        previewMode = true;
      }

      const updatedQuota = quota.consume();
      sendJson(res, 200, {
        solutionImageDataUrl: solutionRes.solutionImageDataUrl,
        aiMeta: {
          modelUsed: solutionRes.modelUsed,
          resolution: solutionRes.resolution,
          synthIdPresent: true,
          previewMode,
        },
        quota: updatedQuota,
      });
      return true;
    }

    sendJson(res, 404, { error: 'AI endpoint not found.' });
    return true;
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const code = err?.code || 'AI_ERROR';
    sendJson(res, status, {
      code,
      error:
        code === 'SAFETY_BLOCKED'
          ? 'We could not generate that scene. Try tweaking your description.'
          : err?.message || 'AI generation failed. Your credit was not used.',
    });
    return true;
  }
}
