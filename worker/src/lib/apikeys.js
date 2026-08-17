/* ===================================================================
   API keys — programmatic access for CLI tools and integrations
   -------------------------------------------------------------------
   The raw key is shown exactly once, at creation. Only its SHA-256 hash
   is stored, so a leaked database cannot be replayed against the API.
   A short prefix is kept in the clear so the owner can tell two keys
   apart in the account panel.
   =================================================================== */

import {
    getUser, requireUser, json, error, sha256Hex, randomId, sanitizeInput
} from './auth.js';

const MAX_KEYS_PER_USER = 10;
const PREFIX = 'mx_live_';

/** POST /api/keys — mint a key. The plaintext is returned only here. */
export async function handleCreateKey(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    // A key must not be able to mint further keys — that would turn one
    // leaked token into permanent access.
    if (user.via === 'apikey') {
        return error('API keys cannot create other API keys', 403, cors, { reason: 'session-required' });
    }

    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    const name = sanitizeInput(body.name || 'Untitled key', 60) || 'Untitled key';

    const count = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND active = 1'
    ).bind(user.sub).first();
    if (count && count.n >= MAX_KEYS_PER_USER) {
        return error(`Key limit reached (${MAX_KEYS_PER_USER}). Revoke one first.`, 409, cors, {
            reason: 'limit'
        });
    }

    const secret = randomId(24);            // 48 hex chars of entropy
    const raw = PREFIX + secret;
    const hash = await sha256Hex(raw);
    const id = randomId(8);
    const now = new Date().toISOString();

    await env.DB.prepare(
        `INSERT INTO api_keys (id, user_id, key_hash, key_prefix, name, active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
    ).bind(id, user.sub, hash, raw.slice(0, PREFIX.length + 6), name, now).run();

    return json({
        created: true,
        key: raw,
        warning: 'Copy this now — it is never shown again.',
        record: { id, name, keyPrefix: raw.slice(0, PREFIX.length + 6), createdAt: now },
        usage: `curl -H "X-API-Key: ${raw.slice(0, PREFIX.length + 6)}…" ${env.WORKER_URL || ''}/api/entitlements`
    }, { status: 201 }, cors);
}

/** GET /api/keys — list metadata; never the secret. */
export async function handleListKeys(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const rows = await env.DB.prepare(
        `SELECT id, key_prefix, name, active, created_at, last_used
         FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`
    ).bind(user.sub).all();

    return json({
        keys: (rows.results || []).map((r) => ({
            id: r.id,
            name: r.name,
            keyPrefix: r.key_prefix,
            active: r.active === 1,
            createdAt: r.created_at,
            lastUsed: r.last_used
        }))
    }, {}, cors);
}

/**
 * DELETE /api/keys/:id — revoke.
 * The row is deactivated rather than deleted, so `last_used` stays
 * available if the owner needs to work out what a leaked key touched.
 */
export async function handleRevokeKey(request, env, cors, id) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    if (user.via === 'apikey') {
        return error('API keys cannot revoke keys', 403, cors, { reason: 'session-required' });
    }

    const row = await env.DB.prepare(
        'SELECT id FROM api_keys WHERE id = ? AND user_id = ?'
    ).bind(id, user.sub).first();
    if (!row) return error('Key not found', 404, cors);

    await env.DB.prepare('UPDATE api_keys SET active = 0 WHERE id = ?').bind(id).run();
    return json({ revoked: true, id }, {}, cors);
}
