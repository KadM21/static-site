/* ===================================================================
   lib/sync.js — IndexedDB ⇄ D1 sync, entitlements and referrals
   -------------------------------------------------------------------
   The reader stays local-first: IndexedDB remains the fast path and
   works offline. Signing in adds a server-side mirror so that

     · unlocks survive clearing site data
     · unlocks follow the reader to another device
     · affiliate counts cannot be forged by wiping local storage

   Server entitlements are authoritative when present; the client
   merges them into IndexedDB on load.
   =================================================================== */

import { json, error, randomId, getUser, requireUser, sha256Hex, sanitizeInput } from './auth.js';

const MAX_PAYLOAD = 1024 * 1024; // 1 MB of JSON per snapshot
const VALID_MODES = ['quiz', 'affiliate', 'purchase', 'grant'];

/* --------------------------------- /api/sync -------------------------- */

/**
 * POST /api/sync — push a local snapshot up.
 * Body: { payload: <OmegaDB.exportAll() object>, entitlements?: [...] }
 *
 * Entitlements supplied by the client are *claims*, not facts. Quiz
 * results are accepted (the quiz runs client-side by design), while
 * purchase and affiliate unlocks are only ever written by the server
 * paths that can verify them.
 */
export async function handleSync(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    let body;
    try {
        body = await request.json();
    } catch (_) {
        return error('Invalid JSON body', 400, cors);
    }

    const payload = body && body.payload;
    if (!payload || typeof payload !== 'object') return error('Missing payload', 400, cors);

    const serialised = JSON.stringify(payload);
    if (serialised.length > MAX_PAYLOAD) {
        return error('Payload too large (max 1MB)', 413, cors);
    }

    const now = new Date().toISOString();
    const id = randomId(16);

    await env.DB.prepare(
        'INSERT INTO user_data (id, user_id, payload, created_at, synced_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(id, user.sub, serialised, body.createdAt || now, now).run();

    // keep only the 10 most recent snapshots per user
    await env.DB.prepare(
        `DELETE FROM user_data WHERE user_id = ? AND id NOT IN (
             SELECT id FROM user_data WHERE user_id = ? ORDER BY synced_at DESC LIMIT 10
         )`
    ).bind(user.sub, user.sub).run();

    // accept quiz-derived unlocks only
    const claims = Array.isArray(body.entitlements) ? body.entitlements : [];
    let accepted = 0;
    for (const claim of claims.slice(0, 50)) {
        if (!claim || claim.mode !== 'quiz' || !claim.bookId) continue;
        const score = Number(claim.score);
        if (!isFinite(score)) continue;
        await upsertEntitlement(env, user.sub, String(claim.bookId), 'quiz', { score });
        accepted += 1;
    }

    const ents = await listEntitlements(env, user.sub);
    return json({ success: true, syncedAt: now, snapshotId: id, acceptedClaims: accepted, entitlements: ents }, {}, cors);
}

/** GET /api/sync — pull the most recent snapshot back down. */
export async function handleSyncPull(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const row = await env.DB.prepare(
        'SELECT id, payload, created_at, synced_at FROM user_data WHERE user_id = ? ORDER BY synced_at DESC LIMIT 1'
    ).bind(user.sub).first();

    const ents = await listEntitlements(env, user.sub);

    return json({
        snapshot: row ? { id: row.id, payload: safeJson(row.payload), createdAt: row.created_at, syncedAt: row.synced_at } : null,
        entitlements: ents
    }, {}, cors);
}

/* ----------------------------- entitlements --------------------------- */

export async function upsertEntitlement(env, userId, bookId, mode, detail) {
    if (!VALID_MODES.includes(mode)) throw new Error('bad mode');
    const existing = await env.DB.prepare(
        'SELECT id FROM entitlements WHERE user_id = ? AND book_id = ?'
    ).bind(userId, bookId).first();

    if (existing) {
        await env.DB.prepare('UPDATE entitlements SET mode = ?, detail = ? WHERE id = ?')
            .bind(mode, JSON.stringify(detail || {}), existing.id).run();
        return existing.id;
    }
    const id = randomId(16);
    await env.DB.prepare(
        'INSERT INTO entitlements (id, user_id, book_id, mode, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, userId, bookId, mode, JSON.stringify(detail || {}), new Date().toISOString()).run();
    return id;
}

export async function listEntitlements(env, userId) {
    const res = await env.DB.prepare(
        'SELECT book_id, mode, detail, created_at FROM entitlements WHERE user_id = ?'
    ).bind(userId).all();
    return (res.results || []).map((e) => ({
        bookId: e.book_id, mode: e.mode, detail: safeJson(e.detail), grantedAt: e.created_at
    }));
}

/** GET /api/entitlements */
export async function handleEntitlements(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;
    return json({ entitlements: await listEntitlements(env, user.sub) }, {}, cors);
}

/* ------------------------------- referrals ---------------------------- */

/**
 * POST /api/referrals/code — claim/lookup this user's referral code.
 * Body: { code } (the code the device already generated locally)
 */
export async function handleReferralCode(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    let body = {};
    try { body = await request.json(); } catch (_) { /* optional */ }

    const mine = await env.DB.prepare('SELECT code FROM referral_codes WHERE user_id = ?')
        .bind(user.sub).first();
    if (mine) return json({ code: mine.code, existing: true }, {}, cors);

    const wanted = String(body.code || '').toUpperCase().trim();
    const code = /^OMG-[A-Z0-9]{6}$/.test(wanted) ? wanted : `OMG-${randomId(3).toUpperCase()}`;

    const taken = await env.DB.prepare('SELECT user_id FROM referral_codes WHERE code = ?')
        .bind(code).first();
    if (taken && taken.user_id !== user.sub) {
        return error('That code is already registered to another reader', 409, cors, { code: null });
    }

    await env.DB.prepare('INSERT INTO referral_codes (code, user_id, created_at) VALUES (?, ?, ?)')
        .bind(code, user.sub, new Date().toISOString()).run();
    return json({ code, existing: false }, {}, cors);
}

/**
 * POST /api/referrals/claim — register a referred visitor.
 * Body: { code, visitorId }
 *
 * Called by the *referred* visitor's browser. No auth required: the
 * visitor may not have an account. Dedupe is by (referrer, visitorId),
 * and self-referral is blocked when the visitor is signed in as the
 * owner of the code.
 */
export async function handleReferralClaim(request, env, cors) {
    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const code = String(body.code || '').toUpperCase().trim();
    const visitorId = sanitizeInput(String(body.visitorId || ''), 64);
    if (!/^OMG-[A-Z0-9]{6}$/.test(code)) return error('Malformed code', 400, cors, { reason: 'malformed' });
    if (!visitorId) return error('Missing visitorId', 400, cors, { reason: 'malformed' });

    const owner = await env.DB.prepare('SELECT user_id FROM referral_codes WHERE code = ?')
        .bind(code).first();
    if (!owner) return json({ ok: false, reason: 'unknown-code' }, { status: 404 }, cors);

    // a signed-in visitor cannot refer themselves
    const visitor = await getUser(request, env);
    if (visitor && visitor.sub === owner.user_id) {
        return json({ ok: false, reason: 'own-code' }, { status: 409 }, cors);
    }

    const dupe = await env.DB.prepare(
        'SELECT id FROM referrals WHERE referrer_id = ? AND visitor_id = ?'
    ).bind(owner.user_id, visitorId).first();
    if (dupe) return json({ ok: false, reason: 'duplicate' }, { status: 409 }, cors);

    const ipHash = await sha256Hex(
        (request.headers.get('CF-Connecting-IP') || '') + '|' + code
    );

    await env.DB.prepare(
        `INSERT INTO referrals (id, referrer_id, code, visitor_id, status, ip_hash, created_at)
         VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`
    ).bind(randomId(16), owner.user_id, code, visitorId, ipHash, new Date().toISOString()).run();

    const count = await countReferrals(env, owner.user_id);
    return json({ ok: true, reason: 'credited', confirmed: count }, {}, cors);
}

export async function countReferrals(env, userId) {
    const row = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = ? AND status = 'confirmed'"
    ).bind(userId).first();
    return row ? Number(row.n) : 0;
}

/**
 * GET /api/referrals — the signed-in reader's ledger, and an unlock
 * if the confirmed count now satisfies a book's requirement.
 * Query: ?need=3&bookId=…
 */
export async function handleReferralStats(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const url = new URL(request.url);
    const need = Math.max(1, Math.min(50, Number(url.searchParams.get('need')) || 3));
    const bookId = url.searchParams.get('bookId');

    const [codeRow, rows, confirmed] = await Promise.all([
        env.DB.prepare('SELECT code FROM referral_codes WHERE user_id = ?').bind(user.sub).first(),
        env.DB.prepare(
            'SELECT code, visitor_id, status, created_at FROM referrals WHERE referrer_id = ? ORDER BY created_at DESC LIMIT 100'
        ).bind(user.sub).all(),
        countReferrals(env, user.sub)
    ]);

    let unlocked = null;
    if (bookId && confirmed >= need) {
        await upsertEntitlement(env, user.sub, bookId, 'affiliate', { confirmed, need });
        unlocked = bookId;
    }

    return json({
        code: codeRow ? codeRow.code : null,
        confirmed,
        need,
        satisfied: confirmed >= need,
        unlocked,
        ledger: (rows.results || []).map((r) => ({
            code: r.code,
            // never expose another device's raw id
            visitor: String(r.visitor_id).slice(0, 6) + '…',
            status: r.status,
            at: r.created_at
        }))
    }, {}, cors);
}

function safeJson(str) {
    if (!str) return null;
    try { return JSON.parse(str); } catch (_) { return null; }
}
