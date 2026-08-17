/* ===================================================================
   lib/auth.js — JWT, CORS, sessions and request helpers
   -------------------------------------------------------------------
   Tokens are HS256 JWTs signed with env.JWT_SECRET using WebCrypto
   (no dependencies). The token is delivered as an HttpOnly, Secure,
   SameSite=None cookie so the API on api.metax.academy can be called
   from the site on books.metax.academy, with a Bearer fallback for
   non-browser clients.
   =================================================================== */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const COOKIE_NAME = 'metax_session';
export const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days

/* ------------------------------- base64url ---------------------------- */

export function b64urlEncode(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(str) {
    const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
}

function b64urlJson(obj) {
    return b64urlEncode(enc.encode(JSON.stringify(obj)));
}

/* ---------------------------------- JWT ------------------------------- */

async function hmacKey(secret) {
    return crypto.subtle.importKey(
        'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
    );
}

/** Sign a payload as a compact HS256 JWT. */
export async function createJWT(payload, secret, ttlSeconds = SESSION_TTL) {
    const now = Math.floor(Date.now() / 1000);
    const body = Object.assign({ iat: now, exp: now + ttlSeconds }, payload);
    const head = { alg: 'HS256', typ: 'JWT' };
    const data = `${b64urlJson(head)}.${b64urlJson(body)}`;
    const key = await hmacKey(secret);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
    return `${data}.${b64urlEncode(sig)}`;
}

/**
 * Verify a JWT. Returns the payload, or null when the token is
 * malformed, tampered with, or expired. Signature comparison is done
 * by WebCrypto's verify, which is constant-time.
 */
export async function verifyJWT(token, secret) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
        const key = await hmacKey(secret);
        const ok = await crypto.subtle.verify(
            'HMAC', key, b64urlDecode(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`)
        );
        if (!ok) return null;
        const payload = JSON.parse(dec.decode(b64urlDecode(parts[1])));
        if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch (_) {
        return null;
    }
}

/* --------------------------------- hashing ---------------------------- */

export async function sha256Hex(input) {
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomId(bytes = 16) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------------------------------- CORS ------------------------------ */

/**
 * Build CORS headers for a request.
 *
 * Credentials are required (the session is a cookie), and the CORS spec
 * forbids `Access-Control-Allow-Origin: *` together with credentials —
 * so we echo the caller's origin only when it is on the allow-list.
 */
export function corsHeaders(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '')
        .split(',').map((s) => s.trim()).filter(Boolean);

    const headers = {
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-API-Key',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin'
    };

    if (origin && allowed.includes(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Credentials'] = 'true';
    } else if (allowed.length) {
        headers['Access-Control-Allow-Origin'] = allowed[0];
        headers['Access-Control-Allow-Credentials'] = 'true';
    }
    return headers;
}

/* -------------------------------- responses --------------------------- */

export function json(data, init = {}, cors = {}) {
    return new Response(JSON.stringify(data), {
        status: init.status || 200,
        headers: Object.assign(
            { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
            cors,
            init.headers || {}
        )
    });
}

export function error(message, status = 400, cors = {}, extra = {}) {
    return json(Object.assign({ error: message }, extra), { status }, cors);
}

/* --------------------------------- cookies ---------------------------- */

export function sessionCookie(token, env, maxAge = SESSION_TTL) {
    const secure = String(env.WORKER_URL || '').startsWith('https');
    // SameSite=None is required: books.metax.academy and api.metax.academy
    // are different hosts, so the session cookie is cross-site.
    const bits = [
        `${COOKIE_NAME}=${token}`,
        'Path=/',
        'HttpOnly',
        `Max-Age=${maxAge}`,
        secure ? 'SameSite=None' : 'SameSite=Lax'
    ];
    if (secure) {
        bits.push('Secure');
        const apex = env.APEX_DOMAIN;
        if (apex && apex !== 'localhost') bits.push(`Domain=.${apex}`);
    }
    return bits.join('; ');
}

export function clearCookie(env) {
    return sessionCookie('', env, 0);
}

export function readCookie(request, name) {
    const raw = request.headers.get('Cookie') || '';
    for (const part of raw.split(';')) {
        const idx = part.indexOf('=');
        if (idx < 0) continue;
        if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
    }
    return null;
}

/* ------------------------------ current user -------------------------- */

/**
 * Resolve the caller. Order: session cookie → Bearer token → API key.
 * Returns a normalised { sub, email, name, via } or null.
 */
export async function getUser(request, env) {
    const cookie = readCookie(request, COOKIE_NAME);
    if (cookie) {
        const payload = await verifyJWT(cookie, env.JWT_SECRET);
        if (payload) return Object.assign({}, payload, { via: 'cookie' });
    }

    const authz = request.headers.get('Authorization') || '';
    if (authz.startsWith('Bearer ')) {
        const payload = await verifyJWT(authz.slice(7).trim(), env.JWT_SECRET);
        if (payload) return Object.assign({}, payload, { via: 'bearer' });
    }

    const apiKey = request.headers.get('X-API-Key');
    if (apiKey) {
        const hash = await sha256Hex(apiKey);
        const row = await env.DB.prepare(
            `SELECT k.user_id, u.email, u.name FROM api_keys k
             JOIN users u ON u.id = k.user_id
             WHERE k.key_hash = ? AND k.active = 1`
        ).bind(hash).first();
        if (row) {
            // best-effort usage stamp; never blocks the request
            try {
                await env.DB.prepare('UPDATE api_keys SET last_used = ? WHERE key_hash = ?')
                    .bind(new Date().toISOString(), hash).run();
            } catch (_) { /* ignore */ }
            return { sub: row.user_id, email: row.email, name: row.name, via: 'apikey' };
        }
    }

    return null;
}

/** Guard for protected routes. Returns a 401 Response, or null when OK. */
export function requireUser(user, cors) {
    if (!user) return error('Not authenticated', 401, cors);
    return null;
}

/* ------------------------------ sanitising ---------------------------- */

export function sanitizeInput(input, maxLength = 1000) {
    if (typeof input !== 'string') return '';
    return input.slice(0, maxLength).replace(/[<>]/g, '');
}

export function validateEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

/**
 * Normalise and validate a requested subdomain.
 * Returns { ok, value, reason }.
 */
export function validateSubdomain(subdomain, env) {
    const clean = String(subdomain || '').toLowerCase().trim().replace(/[^a-z0-9-]/g, '');
    if (clean.length < 3 || clean.length > 63) return { ok: false, reason: 'length' };
    if (clean.startsWith('-') || clean.endsWith('-')) return { ok: false, reason: 'hyphen' };
    const reserved = String(env.RESERVED_SUBDOMAINS || '').split(',').map((s) => s.trim());
    if (reserved.includes(clean)) return { ok: false, reason: 'reserved' };
    return { ok: true, value: clean };
}
