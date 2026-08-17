/* ===================================================================
   lib/admin-auth.js — staff identity, passwords and authorisation
   -------------------------------------------------------------------
   Editors and admins sign in with a username and a password, not with
   OAuth. That is deliberate: the CMS has to be usable on day one,
   before any OAuth application exists, and the people who publish the
   books are not necessarily the people who read them.

   Password storage
   ----------------
   Workers expose no bcrypt/scrypt/argon2 — the only password KDF in
   WebCrypto is PBKDF2. We use PBKDF2-HMAC-SHA256 at 210 000
   iterations (OWASP's 2023 recommendation for this primitive) with a
   16-byte random salt, encoded as

       pbkdf2$<iterations>$<b64url salt>$<b64url key>

   The iteration count lives inside the hash, so it can be raised
   later and old hashes keep verifying until their owner next signs
   in.

   The bootstrap problem
   ---------------------
   Somebody has to be able to log in the first time. On the first
   admin request we seed one account from ADMIN_DEFAULT_USER /
   ADMIN_DEFAULT_PASS (falling back to admin / ChangeMe!2026) with
   must_change_password = 1. That flag makes every admin route except
   the password-change route return 403, so the seeded credentials
   cannot be used to actually do anything until they are replaced.
   =================================================================== */

import {
    b64urlEncode, b64urlDecode, createJWT, verifyJWT, randomId,
    json, error, readCookie, sha256Hex
} from './auth.js';

const enc = new TextEncoder();

export const ADMIN_COOKIE = 'metax_admin';
export const ADMIN_TTL = 60 * 60 * 8;          // 8h — a working day, not a month
export const PBKDF2_ITERATIONS = 210000;
export const MIN_PASSWORD_LENGTH = 12;
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_MINUTES = 15;

/* ------------------------------ passwords ----------------------------- */

/** Derive a PBKDF2-SHA256 key and return the full encoded hash string. */
export async function hashPassword(password, iterations = PBKDF2_ITERATIONS, saltBytes = null) {
    const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey(
        'raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256
    );
    return `pbkdf2$${iterations}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}

/**
 * Verify a password against an encoded hash.
 *
 * The comparison is constant-time: a plain `===` on the base64 would
 * leak, through timing, how many leading characters were correct.
 */
export async function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;

    const iterations = parseInt(parts[1], 10);
    if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 5000000) return false;

    try {
        const salt = b64urlDecode(parts[2]);
        const expected = b64urlDecode(parts[3]);
        const candidate = await hashPassword(password, iterations, salt);
        const got = b64urlDecode(candidate.split('$')[3]);
        return timingSafeEqual(expected, got);
    } catch (_) {
        return false;
    }
}

function timingSafeEqual(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

/**
 * Reject passwords that would make the account trivially guessable.
 * Returns { ok, reason }.
 */
export function checkPasswordStrength(password, username) {
    const pw = String(password || '');
    if (pw.length < MIN_PASSWORD_LENGTH) return { ok: false, reason: `at least ${MIN_PASSWORD_LENGTH} characters` };
    if (pw.length > 200) return { ok: false, reason: 'at most 200 characters' };

    let classes = 0;
    if (/[a-z]/.test(pw)) classes++;
    if (/[A-Z]/.test(pw)) classes++;
    if (/[0-9]/.test(pw)) classes++;
    if (/[^A-Za-z0-9]/.test(pw)) classes++;
    if (classes < 3) return { ok: false, reason: 'mix upper case, lower case, digits and symbols (3 of 4)' };

    if (username && pw.toLowerCase().includes(String(username).toLowerCase())) {
        return { ok: false, reason: 'must not contain the username' };
    }
    // Only the handful that are actually likely here; a real blocklist
    // belongs in a KV namespace, not in the bundle.
    const banned = ['changeme!2026', 'password123', 'administrator', 'letmein12345'];
    if (banned.includes(pw.toLowerCase())) return { ok: false, reason: 'too common' };

    return { ok: true };
}

/* ------------------------------ bootstrap ----------------------------- */

/**
 * Make sure at least one admin exists.
 *
 * Called on every admin request but costs one indexed COUNT once the
 * table is populated, which is cheaper than the alternative of a
 * manual migration step people forget to run.
 */
export async function ensureSeedAdmin(env) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_users').first();
    if (row && row.n > 0) return null;

    const username = String(env.ADMIN_DEFAULT_USER || 'admin').toLowerCase().trim();
    const password = String(env.ADMIN_DEFAULT_PASS || 'ChangeMe!2026');
    const hash = await hashPassword(password);

    await env.DB.prepare(
        `INSERT INTO admin_users (id, username, email, name, password_hash, role,
                                  must_change_password, active, created_by)
         VALUES (?, ?, ?, ?, ?, 'admin', 1, 1, 'system')`
    ).bind(randomId(8), username, env.ADMIN_DEFAULT_EMAIL || null, 'Default administrator', hash).run();

    console.log(`admin: seeded default account "${username}" (must change password on first use)`);
    return { username, seeded: true };
}

/* -------------------------------- session ----------------------------- */

export function adminCookie(token, env, maxAge = ADMIN_TTL) {
    const secure = String(env.WORKER_URL || '').startsWith('https');
    const bits = [
        `${ADMIN_COOKIE}=${token}`,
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

export function clearAdminCookie(env) {
    return adminCookie('', env, 0);
}

/**
 * Resolve the calling staff member.
 *
 * The JWT carries the role, but we re-read the row on every request:
 * a token minted before someone was demoted or suspended must stop
 * working immediately, and an 8-hour TTL is far too long to wait.
 */
export async function getAdmin(request, env) {
    let token = readCookie(request, ADMIN_COOKIE);
    if (!token) {
        const authz = request.headers.get('Authorization') || '';
        if (authz.startsWith('Bearer ')) token = authz.slice(7).trim();
    }
    if (!token) return null;

    const payload = await verifyJWT(token, env.JWT_SECRET);
    if (!payload || payload.kind !== 'admin') return null;

    const row = await env.DB.prepare(
        `SELECT id, username, email, name, role, must_change_password, active, last_login
         FROM admin_users WHERE id = ?`
    ).bind(payload.sub).first();

    if (!row || !row.active) return null;

    return {
        id: row.id,
        username: row.username,
        email: row.email,
        name: row.name,
        role: row.role,
        mustChangePassword: Boolean(row.must_change_password),
        lastLogin: row.last_login
    };
}

/* ----------------------------- authorisation -------------------------- */

export const ROLES = ['editor', 'admin'];

/** Admins can do anything an editor can; editors cannot manage staff. */
export function can(admin, action) {
    if (!admin) return false;
    if (admin.role === 'admin') return true;
    if (admin.role !== 'editor') return false;

    const editorActions = [
        'content.read', 'content.write', 'content.delete', 'content.publish',
        'page.read', 'page.write', 'page.delete', 'page.publish',
        'media.read', 'media.write', 'audit.read'
    ];
    return editorActions.includes(action);
}

/**
 * The single guard used by every admin route.
 * Returns a Response to send back, or null when the caller may proceed.
 */
export function requireAdmin(admin, cors, action = 'content.read', opts = {}) {
    if (!admin) return error('Admin authentication required', 401, cors, { code: 'no_session' });

    // The forced rotation. Everything is closed except the escape hatch
    // that lets the account fix itself.
    if (admin.mustChangePassword && !opts.allowPasswordChange) {
        return error('Password change required before continuing', 403, cors, {
            code: 'must_change_password'
        });
    }

    if (!can(admin, action)) {
        return error(`Your role (${admin.role}) may not perform "${action}"`, 403, cors, {
            code: 'forbidden', required: action, role: admin.role
        });
    }
    return null;
}

/* -------------------------------- routes ------------------------------ */

export async function handleAdminLogin(request, env, cors) {
    await ensureSeedAdmin(env);

    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const username = String(body.username || '').toLowerCase().trim();
    const password = String(body.password || '');
    if (!username || !password) return error('Username and password are required', 400, cors);

    const row = await env.DB.prepare(
        `SELECT id, username, email, name, password_hash, role, must_change_password,
                active, failed_attempts, locked_until
         FROM admin_users WHERE username = ?`
    ).bind(username).first();

    // Same message and roughly the same work whether the user exists or
    // not, so the endpoint cannot be used to enumerate accounts.
    if (!row) {
        await hashPassword(password);
        return error('Invalid username or password', 401, cors);
    }
    if (!row.active) return error('This account has been suspended', 403, cors);

    if (row.locked_until && new Date(row.locked_until) > new Date()) {
        return error('Too many failed attempts — try again later', 429, cors, {
            code: 'locked', until: row.locked_until
        });
    }

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) {
        const attempts = (row.failed_attempts || 0) + 1;
        const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_MINUTES * 60000).toISOString()
            : null;
        await env.DB.prepare(
            'UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?'
        ).bind(attempts, lockedUntil, row.id).run();
        await audit(env, { id: row.id, username: row.username }, 'auth.login_failed', 'admin', row.id,
            { attempts }, request);
        return error('Invalid username or password', 401, cors);
    }

    await env.DB.prepare(
        'UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login = ? WHERE id = ?'
    ).bind(new Date().toISOString(), row.id).run();

    const token = await createJWT(
        { sub: row.id, kind: 'admin', role: row.role, username: row.username },
        env.JWT_SECRET, ADMIN_TTL
    );

    await audit(env, row, 'auth.login', 'admin', row.id, { role: row.role }, request);

    return json({
        ok: true,
        token,
        mustChangePassword: Boolean(row.must_change_password),
        admin: {
            id: row.id, username: row.username, email: row.email,
            name: row.name, role: row.role
        }
    }, { headers: { 'Set-Cookie': adminCookie(token, env) } }, cors);
}

export async function handleAdminLogout(request, env, cors) {
    const admin = await getAdmin(request, env);
    if (admin) await audit(env, admin, 'auth.logout', 'admin', admin.id, null, request);
    return json({ ok: true }, { headers: { 'Set-Cookie': clearAdminCookie(env) } }, cors);
}

export async function handleAdminMe(request, env, cors) {
    await ensureSeedAdmin(env);
    const admin = await getAdmin(request, env);
    if (!admin) return json({ authenticated: false }, {}, cors);
    return json({
        authenticated: true,
        admin,
        permissions: {
            manageStaff: can(admin, 'admin.manage'),
            deleteContent: can(admin, 'content.delete'),
            publish: can(admin, 'content.publish')
        }
    }, {}, cors);
}

/**
 * Change your own password.
 *
 * This is the one route reachable while must_change_password is set,
 * and it is the route that clears the flag. A fresh token is issued so
 * the client is not left holding one minted under the old password.
 */
export async function handleAdminPassword(request, env, cors, admin) {
    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const current = String(body.currentPassword || '');
    const next = String(body.newPassword || '');

    const row = await env.DB.prepare('SELECT password_hash, username FROM admin_users WHERE id = ?')
        .bind(admin.id).first();
    if (!row) return error('Account not found', 404, cors);

    if (!await verifyPassword(current, row.password_hash)) {
        return error('Current password is incorrect', 401, cors);
    }
    if (current === next) {
        return error('The new password must differ from the current one', 400, cors);
    }

    const strength = checkPasswordStrength(next, row.username);
    if (!strength.ok) return error(`Password too weak: ${strength.reason}`, 400, cors);

    const hash = await hashPassword(next);
    const now = new Date().toISOString();
    await env.DB.prepare(
        `UPDATE admin_users
         SET password_hash = ?, must_change_password = 0, password_changed_at = ?,
             failed_attempts = 0, locked_until = NULL
         WHERE id = ?`
    ).bind(hash, now, admin.id).run();

    await audit(env, admin, 'auth.password_change', 'admin', admin.id, null, request);

    const token = await createJWT(
        { sub: admin.id, kind: 'admin', role: admin.role, username: admin.username },
        env.JWT_SECRET, ADMIN_TTL
    );

    return json({ ok: true, token }, { headers: { 'Set-Cookie': adminCookie(token, env) } }, cors);
}

/* --------------------------- staff management ------------------------- */

export async function handleListAdmins(request, env, cors) {
    const res = await env.DB.prepare(
        `SELECT id, username, email, name, role, must_change_password, active,
                created_at, last_login, locked_until
         FROM admin_users ORDER BY created_at ASC`
    ).all();

    return json({
        admins: (res.results || []).map((a) => ({
            id: a.id, username: a.username, email: a.email, name: a.name,
            role: a.role, mustChangePassword: Boolean(a.must_change_password),
            active: Boolean(a.active), createdAt: a.created_at,
            lastLogin: a.last_login, lockedUntil: a.locked_until
        }))
    }, {}, cors);
}

/**
 * Create a colleague.
 *
 * The temporary password is returned exactly once, in this response,
 * and is never recoverable afterwards — only its PBKDF2 hash is kept.
 * The new account starts with must_change_password = 1.
 */
export async function handleCreateAdmin(request, env, cors, admin) {
    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const username = String(body.username || '').toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
        return error('Username must be 3–32 chars: letters, digits, dot, dash, underscore', 400, cors);
    }

    const role = ROLES.includes(body.role) ? body.role : 'editor';

    const exists = await env.DB.prepare('SELECT id FROM admin_users WHERE username = ?')
        .bind(username).first();
    if (exists) return error('That username is taken', 409, cors);

    // Generated rather than chosen: a password someone types into a
    // "create user" form tends to be the one they reuse everywhere.
    const tempPassword = body.password ? String(body.password) : generatePassword();
    if (body.password) {
        const strength = checkPasswordStrength(tempPassword, username);
        if (!strength.ok) return error(`Password too weak: ${strength.reason}`, 400, cors);
    }

    const id = randomId(8);
    await env.DB.prepare(
        `INSERT INTO admin_users (id, username, email, name, password_hash, role,
                                  must_change_password, active, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`
    ).bind(
        id, username, body.email || null, body.name || username,
        await hashPassword(tempPassword), role, admin.id
    ).run();

    await audit(env, admin, 'admin.create', 'admin', id, { username, role }, request);

    return json({
        ok: true,
        admin: { id, username, email: body.email || null, name: body.name || username, role },
        temporaryPassword: tempPassword,
        note: 'Shown once. The account must change this password at first sign-in.'
    }, { status: 201 }, cors);
}

export async function handleUpdateAdmin(request, env, cors, admin, targetId) {
    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const target = await env.DB.prepare(
        'SELECT id, username, role, active FROM admin_users WHERE id = ?'
    ).bind(targetId).first();
    if (!target) return error('Admin not found', 404, cors);

    const sets = [];
    const vals = [];

    if (typeof body.name === 'string') { sets.push('name = ?'); vals.push(body.name.slice(0, 120)); }
    if (typeof body.email === 'string') { sets.push('email = ?'); vals.push(body.email.slice(0, 200)); }

    if (body.role && ROLES.includes(body.role) && body.role !== target.role) {
        // Losing the last admin would lock the whole CMS out permanently.
        if (target.role === 'admin' && body.role !== 'admin' && await isLastAdmin(env, targetId)) {
            return error('This is the last active admin — promote someone else first', 409, cors);
        }
        sets.push('role = ?'); vals.push(body.role);
    }

    if (typeof body.active === 'boolean' && body.active !== Boolean(target.active)) {
        if (!body.active && target.id === admin.id) {
            return error('You cannot suspend your own account', 409, cors);
        }
        if (!body.active && await isLastAdmin(env, targetId)) {
            return error('This is the last active admin — promote someone else first', 409, cors);
        }
        sets.push('active = ?'); vals.push(body.active ? 1 : 0);
    }

    // Reset someone's password without knowing their old one. Necessarily
    // an admin-only power, and it re-arms the forced-change flag.
    let temporaryPassword = null;
    if (body.resetPassword) {
        temporaryPassword = typeof body.resetPassword === 'string' ? body.resetPassword : generatePassword();
        const strength = checkPasswordStrength(temporaryPassword, target.username);
        if (!strength.ok) return error(`Password too weak: ${strength.reason}`, 400, cors);
        sets.push('password_hash = ?', 'must_change_password = 1', 'failed_attempts = 0', 'locked_until = NULL');
        vals.push(await hashPassword(temporaryPassword));
    }

    if (body.unlock) {
        sets.push('failed_attempts = 0', 'locked_until = NULL');
    }

    if (!sets.length) return error('Nothing to update', 400, cors);

    vals.push(targetId);
    await env.DB.prepare(`UPDATE admin_users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();

    await audit(env, admin, 'admin.update', 'admin', targetId, {
        role: body.role, active: body.active, reset: Boolean(body.resetPassword)
    }, request);

    return json({ ok: true, temporaryPassword }, {}, cors);
}

export async function handleDeleteAdmin(request, env, cors, admin, targetId) {
    if (targetId === admin.id) return error('You cannot delete your own account', 409, cors);

    const target = await env.DB.prepare('SELECT id, username, role FROM admin_users WHERE id = ?')
        .bind(targetId).first();
    if (!target) return error('Admin not found', 404, cors);

    if (target.role === 'admin' && await isLastAdmin(env, targetId)) {
        return error('This is the last active admin — promote someone else first', 409, cors);
    }

    await env.DB.prepare('DELETE FROM admin_users WHERE id = ?').bind(targetId).run();
    await audit(env, admin, 'admin.delete', 'admin', targetId, { username: target.username }, request);

    return json({ ok: true }, {}, cors);
}

async function isLastAdmin(env, excludeId) {
    const row = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM admin_users WHERE role = 'admin' AND active = 1 AND id != ?"
    ).bind(excludeId).first();
    return !row || row.n === 0;
}

/** Random password from a set with no look-alike characters. */
export function generatePassword(length = 18) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+';
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
}

/* --------------------------------- audit ------------------------------ */

/**
 * Append one audit row. Never throws: an audit failure must not turn a
 * successful edit into a 500 for the editor who made it.
 */
export async function audit(env, actor, action, entity, entityId, detail, request) {
    try {
        let ipHash = null;
        if (request) {
            const ip = request.headers.get('CF-Connecting-IP');
            if (ip) ipHash = (await sha256Hex(ip + (env.JWT_SECRET || ''))).slice(0, 32);
        }
        await env.DB.prepare(
            `INSERT INTO cms_audit (id, actor_id, actor_name, action, entity, entity_id, detail, ip_hash)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
            randomId(8),
            actor ? (actor.id || null) : null,
            actor ? (actor.username || actor.name || null) : null,
            action, entity || null, entityId || null,
            detail ? JSON.stringify(detail) : null,
            ipHash
        ).run();
    } catch (e) {
        console.log('audit write failed', action, e && e.message);
    }
}

export async function handleAuditLog(request, env, cors) {
    const url = new URL(request.url);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 500);
    const res = await env.DB.prepare(
        `SELECT id, actor_id, actor_name, action, entity, entity_id, detail, created_at
         FROM cms_audit ORDER BY created_at DESC LIMIT ?`
    ).bind(limit).all();

    return json({
        entries: (res.results || []).map((r) => ({
            id: r.id, actor: r.actor_name, actorId: r.actor_id,
            action: r.action, entity: r.entity, entityId: r.entity_id,
            detail: r.detail ? safeParse(r.detail) : null,
            createdAt: r.created_at
        }))
    }, {}, cors);
}

function safeParse(s) {
    try { return JSON.parse(s); } catch (_) { return null; }
}
