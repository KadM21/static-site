/* ===================================================================
   GDPR endpoints — article 15 (access) and article 17 (erasure)
   -------------------------------------------------------------------
   Export hands back everything the account holds, in one JSON file the
   reader can keep. Deletion is irreversible and removes the R2 blobs
   before the D1 rows, so a partial failure leaves a recoverable row
   pointing at a missing object rather than an unreachable orphan blob.
   =================================================================== */

import { getUser, requireUser, json, error, clearCookie } from './auth.js';

/** GET /api/export — download every stored row for this account. */
export async function handleExport(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const [profile, snapshots, files, sites, ents, orders, keys, referrals] = await Promise.all([
        env.DB.prepare('SELECT id, email, name, avatar_url, provider, created_at, last_login FROM users WHERE id = ?')
            .bind(user.sub).first(),
        env.DB.prepare('SELECT id, created_at, synced_at, payload FROM user_data WHERE user_id = ? ORDER BY created_at DESC')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT id, filename, r2_key, size, content_type, uploaded_at FROM uploaded_files WHERE user_id = ?')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT id, subdomain, name, config, created_at FROM sites WHERE user_id = ?')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT book_id, mode, detail, created_at FROM entitlements WHERE user_id = ?')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT merchant_trade_no, book_id, amount, currency, status, created_at, paid_at FROM orders WHERE user_id = ?')
            .bind(user.sub).all(),
        // Never export the hash itself — the prefix is enough to identify a key.
        env.DB.prepare('SELECT id, key_prefix, name, active, created_at, last_used FROM api_keys WHERE user_id = ?')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT code, status, created_at FROM referrals WHERE referrer_id = ?')
            .bind(user.sub).all()
    ]);

    // Snapshots are stored as JSON strings; inline them so the export is
    // one readable document rather than JSON nested inside JSON.
    const data = (snapshots.results || []).map((row) => {
        let payload = row.payload;
        try { payload = JSON.parse(row.payload); } catch (e) { /* keep the raw string */ }
        return { id: row.id, created_at: row.created_at, synced_at: row.synced_at, payload };
    });

    const body = JSON.stringify({
        exportedAt: new Date().toISOString(),
        format: 'metax-academy/user-export@1',
        note: 'Everything metax.academy stores about this account.',
        user: profile || { id: user.sub, email: user.email, name: user.name },
        entitlements: ents.results || [],
        snapshots: data,
        files: files.results || [],
        sites: sites.results || [],
        orders: orders.results || [],
        apiKeys: keys.results || [],
        referrals: referrals.results || []
    }, null, 2);

    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(body, {
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="metax-academy-data-${stamp}.json"`,
            'Cache-Control': 'no-store',
            ...cors
        }
    });
}

/**
 * DELETE /api/account — erase the account and everything attached to it.
 * Requires `{ confirm: "DELETE" }` in the body so a stray fetch cannot
 * wipe an account by accident.
 */
export async function handleDeleteAccount(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    let payload = {};
    try { payload = await request.json(); } catch (e) { payload = {}; }
    if (payload.confirm !== 'DELETE') {
        return error('Send {"confirm":"DELETE"} to erase this account', 400, cors, {
            reason: 'confirmation-required'
        });
    }

    // R2 first (see the header comment for why).
    const files = await env.DB.prepare('SELECT r2_key FROM uploaded_files WHERE user_id = ?')
        .bind(user.sub).all();
    let blobsDeleted = 0;
    const blobErrors = [];
    for (const row of (files.results || [])) {
        try {
            await env.BUCKET.delete(row.r2_key);
            blobsDeleted++;
        } catch (e) {
            blobErrors.push(row.r2_key);
        }
    }

    // One batch, so the account either survives whole or disappears whole.
    await env.DB.batch([
        env.DB.prepare('DELETE FROM user_data WHERE user_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM uploaded_files WHERE user_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM sites WHERE user_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM entitlements WHERE user_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM api_keys WHERE user_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM referrals WHERE referrer_id = ?').bind(user.sub),
        env.DB.prepare('DELETE FROM referral_codes WHERE user_id = ?').bind(user.sub),
        // Orders are kept but unlinked: payment records may be needed for
        // accounting, so the personal identifier goes and the receipt stays.
        env.DB.prepare("UPDATE orders SET user_id = 'deleted' WHERE user_id = ?").bind(user.sub),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.sub)
    ]);

    return json({
        deleted: true,
        blobsDeleted,
        blobErrors: blobErrors.length ? blobErrors : undefined,
        note: 'Local reading data stays in this browser until you clear it.'
    }, { headers: { 'Set-Cookie': clearCookie(env) } }, cors);
}
