/* ===================================================================
   lib/auth-routes.js — Google and GitHub OAuth 2.0 flows
   -------------------------------------------------------------------
   /api/auth/<provider>            → redirect to the provider
   /api/auth/<provider>/callback   → exchange code, upsert user, set cookie
   /api/auth/me                    → current user + entitlements
   /api/auth/logout                → clear the cookie

   CSRF is handled with a one-time `state` value persisted in D1 and
   deleted on use.
   =================================================================== */

import {
    createJWT, sessionCookie, clearCookie, json, error,
    randomId, getUser, requireUser
} from './auth.js';

const PROVIDERS = {
    google: {
        authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        userinfo: 'https://www.googleapis.com/oauth2/v3/userinfo',
        scope: 'openid email profile',
        idKey: 'GOOGLE_CLIENT_ID',
        secretKey: 'GOOGLE_CLIENT_SECRET'
    },
    github: {
        authorize: 'https://github.com/login/oauth/authorize',
        token: 'https://github.com/login/oauth/access_token',
        userinfo: 'https://api.github.com/user',
        emails: 'https://api.github.com/user/emails',
        scope: 'read:user user:email',
        idKey: 'GITHUB_CLIENT_ID',
        secretKey: 'GITHUB_CLIENT_SECRET'
    }
};

function redirectUri(env, provider) {
    return `${env.WORKER_URL}/api/auth/${provider}/callback`;
}

/* ------------------------------ step 1: start ------------------------- */

export async function startOAuth(provider, request, env, cors) {
    const cfg = PROVIDERS[provider];
    if (!cfg) return error('Unknown provider', 404, cors);

    const clientId = env[cfg.idKey];
    if (!clientId) {
        return error(
            `${provider} OAuth is not configured. Set ${cfg.idKey} and ${cfg.secretKey} as Worker secrets.`,
            501, cors
        );
    }

    const url = new URL(request.url);
    const after = url.searchParams.get('redirect') || env.SITE_ORIGIN;
    const state = randomId(16);

    await env.DB.prepare(
        'INSERT INTO oauth_states (state, provider, redirect, created_at) VALUES (?, ?, ?, ?)'
    ).bind(state, provider, after, new Date().toISOString()).run();

    const authorize = new URL(cfg.authorize);
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', redirectUri(env, provider));
    authorize.searchParams.set('scope', cfg.scope);
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('response_type', 'code');
    if (provider === 'google') {
        authorize.searchParams.set('access_type', 'online');
        authorize.searchParams.set('prompt', 'select_account');
    }

    return new Response(null, { status: 302, headers: { Location: authorize.toString() } });
}

/* ---------------------------- step 2: callback ------------------------ */

export async function oauthCallback(provider, request, env, cors) {
    const cfg = PROVIDERS[provider];
    if (!cfg) return error('Unknown provider', 404, cors);

    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const denied = url.searchParams.get('error');

    if (denied) return redirectBack(env.SITE_ORIGIN, { auth: 'cancelled' });
    if (!code || !state) return error('Missing code or state', 400, cors);

    // one-time state
    const row = await env.DB.prepare(
        'SELECT provider, redirect FROM oauth_states WHERE state = ?'
    ).bind(state).first();
    if (!row || row.provider !== provider) return error('Invalid state', 400, cors);
    await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();

    const after = row.redirect || env.SITE_ORIGIN;

    /* -------- exchange the code for an access token -------- */
    let accessToken;
    try {
        const res = await fetch(cfg.token, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: new URLSearchParams({
                client_id: env[cfg.idKey],
                client_secret: env[cfg.secretKey],
                code,
                redirect_uri: redirectUri(env, provider),
                grant_type: 'authorization_code'
            })
        });
        const payload = await res.json();
        if (!res.ok || !payload.access_token) {
            return redirectBack(after, { auth: 'error', reason: 'token-exchange' });
        }
        accessToken = payload.access_token;
    } catch (_) {
        return redirectBack(after, { auth: 'error', reason: 'token-exchange' });
    }

    /* -------- fetch the profile -------- */
    let profile;
    try {
        const res = await fetch(cfg.userinfo, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
                // GitHub rejects requests without a User-Agent
                'User-Agent': 'metax-academy-worker'
            }
        });
        if (!res.ok) return redirectBack(after, { auth: 'error', reason: 'profile' });
        profile = await res.json();
    } catch (_) {
        return redirectBack(after, { auth: 'error', reason: 'profile' });
    }

    let email = profile.email || null;
    let name = profile.name || profile.login || null;
    let avatar = profile.picture || profile.avatar_url || null;
    const providerId = String(profile.sub || profile.id || '');

    // GitHub hides the address unless it is public — ask the emails endpoint
    if (provider === 'github' && !email) {
        try {
            const res = await fetch(cfg.emails, {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    Accept: 'application/json',
                    'User-Agent': 'metax-academy-worker'
                }
            });
            if (res.ok) {
                const list = await res.json();
                const primary = Array.isArray(list)
                    && (list.find((e) => e.primary && e.verified) || list.find((e) => e.verified));
                if (primary) email = primary.email;
            }
        } catch (_) { /* fall through */ }
    }

    if (!email) return redirectBack(after, { auth: 'error', reason: 'no-email' });

    /* -------- upsert the user -------- */
    const now = new Date().toISOString();
    const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();

    let userId;
    if (existing) {
        userId = existing.id;
        await env.DB.prepare(
            `UPDATE users SET name = COALESCE(?, name), avatar_url = COALESCE(?, avatar_url),
             provider = ?, provider_id = ?, last_login = ? WHERE id = ?`
        ).bind(name, avatar, provider, providerId, now, userId).run();
    } else {
        userId = randomId(16);
        await env.DB.prepare(
            `INSERT INTO users (id, email, name, avatar_url, provider, provider_id, created_at, last_login)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(userId, email, name, avatar, provider, providerId, now, now).run();
    }

    const token = await createJWT({ sub: userId, email, name, avatar }, env.JWT_SECRET);

    return new Response(null, {
        status: 302,
        headers: {
            Location: appendParams(after, { auth: 'ok' }),
            'Set-Cookie': sessionCookie(token, env)
        }
    });
}

function appendParams(base, params) {
    try {
        const u = new URL(base);
        Object.keys(params).forEach((k) => u.searchParams.set(k, params[k]));
        return u.toString();
    } catch (_) {
        return base;
    }
}

function redirectBack(base, params) {
    return new Response(null, { status: 302, headers: { Location: appendParams(base, params) } });
}

/* -------------------------------- /me, /logout ------------------------ */

export async function handleMe(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const [row, ents, sites] = await Promise.all([
        env.DB.prepare('SELECT id, email, name, avatar_url, provider, created_at FROM users WHERE id = ?')
            .bind(user.sub).first(),
        env.DB.prepare('SELECT book_id, mode, detail, created_at FROM entitlements WHERE user_id = ?')
            .bind(user.sub).all(),
        env.DB.prepare('SELECT subdomain, name, created_at FROM sites WHERE user_id = ?')
            .bind(user.sub).all()
    ]);

    if (!row) return error('User no longer exists', 401, cors);

    return json({
        user: {
            id: row.id, email: row.email, name: row.name,
            avatar: row.avatar_url, provider: row.provider, createdAt: row.created_at
        },
        entitlements: (ents.results || []).map((e) => ({
            bookId: e.book_id, mode: e.mode,
            detail: safeJson(e.detail), grantedAt: e.created_at
        })),
        sites: sites.results || [],
        via: user.via
    }, {}, cors);
}

export function handleLogout(request, env, cors) {
    return json({ success: true }, { headers: { 'Set-Cookie': clearCookie(env) } }, cors);
}

function safeJson(str) {
    if (!str) return null;
    try { return JSON.parse(str); } catch (_) { return null; }
}
