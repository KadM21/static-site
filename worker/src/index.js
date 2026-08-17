/* ===================================================================
   Meta-Ω API Worker — entry point & router
   -------------------------------------------------------------------
   One Worker serves three different kinds of hostname:

     api.metax.academy      → the JSON API consumed by the library
     *.metax.academy        → tenant pages (SaaS subdomains from D1)
     books. / apex / www    → not ours; Pages owns them. If a request
                              somehow lands here we redirect to the site
                              instead of returning a confusing 404.

   Everything below is dependency-free: WebCrypto for JWT/HMAC, D1 for
   state, R2 for blobs. No npm packages ship to the edge.
   =================================================================== */

import {
    corsHeaders, json, error, getUser, requireUser
} from './lib/auth.js';

import {
    startOAuth, oauthCallback, handleMe, handleLogout
} from './lib/auth-routes.js';

import {
    handleSync, handleSyncPull, handleEntitlements,
    handleReferralCode, handleReferralClaim, handleReferralStats
} from './lib/sync.js';

import {
    handleRate, handleBinancePay, handleBinanceWebhook, handleOrders
} from './lib/binance.js';

import {
    handleUpload, handleListFiles, handleGetFile, handleDeleteFile
} from './lib/uploads.js';

import {
    handleCreateSite, handleListSites, handleDeleteSite, serveTenant
} from './lib/subdomains.js';

import { handleExport, handleDeleteAccount } from './lib/gdpr.js';
import { handleCreateKey, handleListKeys, handleRevokeKey } from './lib/apikeys.js';

import {
    ensureSeedAdmin, getAdmin, requireAdmin,
    handleAdminLogin, handleAdminLogout, handleAdminMe, handleAdminPassword,
    handleListAdmins, handleCreateAdmin, handleUpdateAdmin, handleDeleteAdmin,
    handleAuditLog
} from './lib/admin-auth.js';

import {
    listSeries, getSeries, createSeries, updateSeries, deleteSeries,
    createBook, getBook, updateBook, deleteBook,
    listChapters, getChapter, createChapter, updateChapter, deleteChapter, reorderChapters,
    listRevisions, restoreRevision,
    listPages, getPage, createPage, updatePage, deletePage,
    publicLibrary, publicChapter, publicPage, publicNav,
    exportContent, importContent, dashboardStats, previewMarkdown
} from './lib/admin-content.js';

/* ------------------------------ helpers ------------------------------ */

/**
 * Work out which "face" of the Worker a request is asking for.
 * Returns { kind: 'api' | 'site' | 'tenant', subdomain }
 */
function classify(url, env) {
    const host = url.hostname.toLowerCase();
    const apex = (env.APEX_DOMAIN || 'metax.academy').toLowerCase();

    // Local dev (`wrangler dev`) and *.workers.dev always behave as the API,
    // otherwise there would be no way to exercise the endpoints before DNS.
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.workers.dev')) {
        return { kind: 'api', subdomain: null };
    }

    if (host === `api.${apex}`) return { kind: 'api', subdomain: null };

    // Paths under /api/ are treated as API wherever they arrive, so a
    // same-origin proxy (Pages Function, redirect rule) keeps working.
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        return { kind: 'api', subdomain: null };
    }

    if (host === apex || host === `www.${apex}` || host === `books.${apex}`) {
        return { kind: 'site', subdomain: null };
    }

    if (host.endsWith(`.${apex}`)) {
        const label = host.slice(0, -(apex.length + 1));
        // Only single-label subdomains are tenants (`a.b.metax.academy` is not).
        if (label && !label.includes('.')) return { kind: 'tenant', subdomain: label };
    }

    return { kind: 'site', subdomain: null };
}

function notFound(cors) {
    return error('Not found', 404, cors);
}

function methodNotAllowed(cors, allow) {
    return error(`Method not allowed (try ${allow})`, 405, cors, { allow });
}

/* ----------------------------- admin router --------------------------- */

/**
 * Everything under /api/admin/.
 *
 * Two things are enforced here rather than inside each handler, so a
 * new route cannot accidentally be born unprotected:
 *
 *   1. requireAdmin(...) runs before every handler, and returns 403
 *      while must_change_password is set — except on the password
 *      route itself, which is the only way to clear the flag.
 *   2. The action string passed to requireAdmin is what separates
 *      'editor' from 'admin'. Staff management asks for 'admin.manage',
 *      which no editor has.
 *
 * Returns null when the path is not an admin route, so the caller can
 * carry on with the public router.
 */
async function routeAdmin(request, env, url, cors, path, method) {
    if (path !== '/api/admin' && !path.startsWith('/api/admin/')) return null;

    // Bootstrap on the way in: the very first request creates the
    // default account so /login has something to check against.
    await ensureSeedAdmin(env);

    /* ---- unauthenticated ---- */

    if (path === '/api/admin/login') {
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return handleAdminLogin(request, env, cors);
    }

    if (path === '/api/admin/me') {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleAdminMe(request, env, cors);
    }

    if (path === '/api/admin/logout') {
        if (method !== 'POST' && method !== 'GET') return methodNotAllowed(cors, 'POST');
        return handleAdminLogout(request, env, cors);
    }

    /* ---- authenticated ---- */

    const admin = await getAdmin(request, env);

    // The escape hatch. Reachable while must_change_password is set.
    if (path === '/api/admin/password') {
        if (method !== 'POST' && method !== 'PUT') return methodNotAllowed(cors, 'POST');
        const guard = requireAdmin(admin, cors, 'content.read', { allowPasswordChange: true });
        if (guard) return guard;
        return handleAdminPassword(request, env, cors, admin);
    }

    const gate = (action) => requireAdmin(admin, cors, action);

    /* ---- dashboard & tooling ---- */

    if (path === '/api/admin/stats') {
        const g = gate('content.read'); if (g) return g;
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return dashboardStats(request, env, cors);
    }

    if (path === '/api/admin/preview') {
        const g = gate('content.read'); if (g) return g;
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return previewMarkdown(request, env, cors);
    }

    if (path === '/api/admin/audit') {
        const g = gate('audit.read'); if (g) return g;
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleAuditLog(request, env, cors);
    }

    if (path === '/api/admin/export') {
        const g = gate('content.read'); if (g) return g;
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return exportContent(request, env, cors);
    }

    if (path === '/api/admin/import') {
        const g = gate('content.write'); if (g) return g;
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return importContent(request, env, cors, admin);
    }

    /* ---- series ---- */

    if (path === '/api/admin/series') {
        if (method === 'GET') {
            const g = gate('content.read'); if (g) return g;
            return listSeries(request, env, cors);
        }
        if (method === 'POST') {
            const g = gate('content.write'); if (g) return g;
            return createSeries(request, env, cors, admin);
        }
        return methodNotAllowed(cors, 'GET, POST');
    }

    let m = path.match(/^\/api\/admin\/series\/([^/]+)$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
            const g = gate('content.read'); if (g) return g;
            return getSeries(request, env, cors, id);
        }
        if (method === 'PUT' || method === 'PATCH') {
            const g = gate('content.write'); if (g) return g;
            return updateSeries(request, env, cors, admin, id);
        }
        if (method === 'DELETE') {
            const g = gate('content.delete'); if (g) return g;
            return deleteSeries(request, env, cors, admin, id);
        }
        return methodNotAllowed(cors, 'GET, PUT, DELETE');
    }

    m = path.match(/^\/api\/admin\/series\/([^/]+)\/books$/);
    if (m) {
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        const g = gate('content.write'); if (g) return g;
        return createBook(request, env, cors, admin, decodeURIComponent(m[1]));
    }

    /* ---- books ---- */

    m = path.match(/^\/api\/admin\/books\/([^/]+)$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
            const g = gate('content.read'); if (g) return g;
            return getBook(request, env, cors, id);
        }
        if (method === 'PUT' || method === 'PATCH') {
            const g = gate('content.write'); if (g) return g;
            return updateBook(request, env, cors, admin, id);
        }
        if (method === 'DELETE') {
            const g = gate('content.delete'); if (g) return g;
            return deleteBook(request, env, cors, admin, id);
        }
        return methodNotAllowed(cors, 'GET, PUT, DELETE');
    }

    m = path.match(/^\/api\/admin\/books\/([^/]+)\/chapters$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
            const g = gate('content.read'); if (g) return g;
            return listChapters(request, env, cors, id);
        }
        if (method === 'POST') {
            const g = gate('content.write'); if (g) return g;
            return createChapter(request, env, cors, admin, id);
        }
        return methodNotAllowed(cors, 'GET, POST');
    }

    m = path.match(/^\/api\/admin\/books\/([^/]+)\/reorder$/);
    if (m) {
        if (method !== 'POST' && method !== 'PUT') return methodNotAllowed(cors, 'POST');
        const g = gate('content.write'); if (g) return g;
        return reorderChapters(request, env, cors, admin, decodeURIComponent(m[1]));
    }

    /* ---- chapters ---- */

    m = path.match(/^\/api\/admin\/chapters\/([^/]+)$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
            const g = gate('content.read'); if (g) return g;
            return getChapter(request, env, cors, id);
        }
        if (method === 'PUT' || method === 'PATCH') {
            const g = gate('content.write'); if (g) return g;
            return updateChapter(request, env, cors, admin, id);
        }
        if (method === 'DELETE') {
            const g = gate('content.delete'); if (g) return g;
            return deleteChapter(request, env, cors, admin, id);
        }
        return methodNotAllowed(cors, 'GET, PUT, DELETE');
    }

    m = path.match(/^\/api\/admin\/chapters\/([^/]+)\/revisions$/);
    if (m) {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        const g = gate('content.read'); if (g) return g;
        return listRevisions(request, env, cors, decodeURIComponent(m[1]));
    }

    m = path.match(/^\/api\/admin\/revisions\/([^/]+)\/restore$/);
    if (m) {
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        const g = gate('content.write'); if (g) return g;
        return restoreRevision(request, env, cors, admin, decodeURIComponent(m[1]));
    }

    /* ---- pages ---- */

    if (path === '/api/admin/pages') {
        if (method === 'GET') {
            const g = gate('page.read'); if (g) return g;
            return listPages(request, env, cors);
        }
        if (method === 'POST') {
            const g = gate('page.write'); if (g) return g;
            return createPage(request, env, cors, admin);
        }
        return methodNotAllowed(cors, 'GET, POST');
    }

    m = path.match(/^\/api\/admin\/pages\/([^/]+)$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
            const g = gate('page.read'); if (g) return g;
            return getPage(request, env, cors, id);
        }
        if (method === 'PUT' || method === 'PATCH') {
            const g = gate('page.write'); if (g) return g;
            return updatePage(request, env, cors, admin, id);
        }
        if (method === 'DELETE') {
            const g = gate('page.delete'); if (g) return g;
            return deletePage(request, env, cors, admin, id);
        }
        return methodNotAllowed(cors, 'GET, PUT, DELETE');
    }

    /* ---- staff (admin role only) ---- */

    if (path === '/api/admin/users') {
        const g = gate('admin.manage'); if (g) return g;
        if (method === 'GET') return handleListAdmins(request, env, cors);
        if (method === 'POST') return handleCreateAdmin(request, env, cors, admin);
        return methodNotAllowed(cors, 'GET, POST');
    }

    m = path.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (m) {
        const g = gate('admin.manage'); if (g) return g;
        const id = decodeURIComponent(m[1]);
        if (method === 'PUT' || method === 'PATCH') return handleUpdateAdmin(request, env, cors, admin, id);
        if (method === 'DELETE') return handleDeleteAdmin(request, env, cors, admin, id);
        return methodNotAllowed(cors, 'PUT, DELETE');
    }

    return notFound(cors);
}

/* -------------------------------- router ------------------------------ */

async function routeApi(request, env, ctx, url, cors) {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    // The CMS has its own identity (admin_users), its own cookie and its
    // own guard, so it is dispatched before the reader routes rather than
    // sharing their getUser()/requireUser() pipeline.
    const adminResponse = await routeAdmin(request, env, url, cors, path, method);
    if (adminResponse) return adminResponse;

    /* ---- unauthenticated ---- */

    /* ---- public CMS content (published rows only) ---- */

    if (path === '/api/content/library') {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return publicLibrary(request, env, cors);
    }

    if (path === '/api/content/nav') {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return publicNav(request, env, cors);
    }

    let pm = path.match(/^\/api\/content\/pages\/([^/]+)$/);
    if (pm) {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return publicPage(request, env, cors, decodeURIComponent(pm[1]));
    }

    pm = path.match(/^\/api\/content\/([^/]+)\/([^/]+)\/([^/]+)$/);
    if (pm) {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return publicChapter(
            request, env, cors,
            decodeURIComponent(pm[1]), decodeURIComponent(pm[2]), decodeURIComponent(pm[3])
        );
    }

    if (path === '/api/health' || path === '/health' || path === '/') {
        return json({
            ok: true,
            service: 'metax-api',
            time: new Date().toISOString(),
            bindings: {
                db: Boolean(env.DB),
                bucket: Boolean(env.BUCKET),
                jwt: Boolean(env.JWT_SECRET),
                google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
                github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
                binance: Boolean(env.BINANCE_API_KEY && env.BINANCE_API_SECRET)
            }
        }, {}, cors);
    }

    // OAuth entry points and callbacks.
    let m = path.match(/^\/api\/auth\/(google|github)$/);
    if (m) {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return startOAuth(m[1], request, env, cors);
    }

    m = path.match(/^\/api\/auth\/(google|github)\/callback$/);
    if (m) {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return oauthCallback(m[1], request, env, cors);
    }

    // Live BTC/USDT quote, proxied so the browser never hits a geo-blocked
    // Binance host (api.binance.com answers 451 with no CORS header).
    if (path === '/api/rate') {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleRate(request, env, cors, ctx);
    }

    // A referred visitor has no account yet, so this one stays open.
    if (path === '/api/referrals/claim') {
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return handleReferralClaim(request, env, cors);
    }

    // Binance calls this server-to-server; it is signature-verified inside.
    if (path === '/api/binance-webhook') {
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return handleBinanceWebhook(request, env, cors);
    }

    /* ---- session-aware ---- */

    const user = await getUser(request, env);

    if (path === '/api/auth/me') {
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleMe(request, env, cors);
    }

    if (path === '/api/auth/logout') {
        if (method !== 'POST' && method !== 'GET') return methodNotAllowed(cors, 'POST');
        return handleLogout(request, env, cors);
    }

    /* ---- authenticated ---- */

    const guard = requireUser(user, cors);
    const needUser = () => guard;

    if (path === '/api/sync') {
        if (guard) return needUser();
        if (method === 'POST') return handleSync(request, env, cors);
        if (method === 'GET') return handleSyncPull(request, env, cors);
        return methodNotAllowed(cors, 'GET, POST');
    }

    if (path === '/api/entitlements') {
        if (guard) return needUser();
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleEntitlements(request, env, cors);
    }

    if (path === '/api/referrals/code') {
        if (guard) return needUser();
        if (method !== 'GET' && method !== 'POST') return methodNotAllowed(cors, 'GET');
        return handleReferralCode(request, env, cors);
    }

    if (path === '/api/referrals') {
        if (guard) return needUser();
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleReferralStats(request, env, cors);
    }

    if (path === '/api/binance-pay') {
        if (guard) return needUser();
        if (method !== 'POST') return methodNotAllowed(cors, 'POST');
        return handleBinancePay(request, env, cors);
    }

    if (path === '/api/orders') {
        if (guard) return needUser();
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleOrders(request, env, cors);
    }

    if (path === '/api/upload') {
        if (guard) return needUser();
        if (method !== 'POST' && method !== 'PUT') return methodNotAllowed(cors, 'POST');
        return handleUpload(request, env, cors);
    }

    if (path === '/api/files') {
        if (guard) return needUser();
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleListFiles(request, env, cors);
    }

    m = path.match(/^\/api\/files\/(.+)$/);
    if (m) {
        if (guard) return needUser();
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') return handleGetFile(request, env, cors, id);
        if (method === 'DELETE') return handleDeleteFile(request, env, cors, id);
        return methodNotAllowed(cors, 'GET, DELETE');
    }

    if (path === '/api/sites') {
        if (guard) return needUser();
        if (method === 'POST') return handleCreateSite(request, env, cors);
        if (method === 'GET') return handleListSites(request, env, cors);
        return methodNotAllowed(cors, 'GET, POST');
    }

    m = path.match(/^\/api\/sites\/([^/]+)$/);
    if (m) {
        if (guard) return needUser();
        if (method !== 'DELETE') return methodNotAllowed(cors, 'DELETE');
        return handleDeleteSite(request, env, cors, decodeURIComponent(m[1]));
    }

    if (path === '/api/keys') {
        if (guard) return needUser();
        if (method === 'POST') return handleCreateKey(request, env, cors);
        if (method === 'GET') return handleListKeys(request, env, cors);
        return methodNotAllowed(cors, 'GET, POST');
    }

    m = path.match(/^\/api\/keys\/([^/]+)$/);
    if (m) {
        if (guard) return needUser();
        if (method !== 'DELETE') return methodNotAllowed(cors, 'DELETE');
        return handleRevokeKey(request, env, cors, decodeURIComponent(m[1]));
    }

    // GDPR: article 15 (access) and article 17 (erasure).
    if (path === '/api/export') {
        if (guard) return needUser();
        if (method !== 'GET') return methodNotAllowed(cors, 'GET');
        return handleExport(request, env, cors);
    }

    if (path === '/api/account') {
        if (guard) return needUser();
        if (method !== 'DELETE') return methodNotAllowed(cors, 'DELETE');
        return handleDeleteAccount(request, env, cors);
    }

    return notFound(cors);
}

/* ------------------------------ scheduled ----------------------------- */

async function cleanup(env) {
    const report = { staleSnapshots: 0, orphanFiles: 0, oauthStates: 0, staleOrders: 0 };
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    // Snapshots that were written but never acknowledged.
    const stale = await env.DB.prepare(
        'DELETE FROM user_data WHERE synced_at IS NULL AND created_at < ?'
    ).bind(cutoff).run();
    report.staleSnapshots = (stale.meta && stale.meta.changes) || 0;

    // R2 objects whose owner no longer exists. Delete the blob first: a
    // half-finished pass should leave a recoverable row, not a dangling blob.
    const orphans = await env.DB.prepare(
        'SELECT r2_key FROM uploaded_files WHERE user_id NOT IN (SELECT id FROM users)'
    ).all();
    for (const row of (orphans.results || [])) {
        try {
            await env.BUCKET.delete(row.r2_key);
            report.orphanFiles++;
        } catch (e) {
            console.log('cleanup: R2 delete failed', row.r2_key, e.message);
        }
    }
    await env.DB.prepare(
        'DELETE FROM uploaded_files WHERE user_id NOT IN (SELECT id FROM users)'
    ).run();

    // CSRF states are single-use; anything older than an hour is dead.
    const states = await env.DB.prepare(
        'DELETE FROM oauth_states WHERE created_at < ?'
    ).bind(new Date(Date.now() - 60 * 60 * 1000).toISOString()).run();
    report.oauthStates = (states.meta && states.meta.changes) || 0;

    // Binance Pay links expire in an hour; mark abandoned orders so the
    // account page stops showing a "waiting for payment" that never lands.
    const orders = await env.DB.prepare(
        "UPDATE orders SET status = 'expired' WHERE status = 'pending' AND created_at < ?"
    ).bind(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).run();
    report.staleOrders = (orders.meta && orders.meta.changes) || 0;

    // Lift brute-force lockouts whose cooloff has passed, so a locked
    // editor is never waiting on a human to unlock them.
    try {
        const unlocked = await env.DB.prepare(
            'UPDATE admin_users SET failed_attempts = 0, locked_until = NULL WHERE locked_until < ?'
        ).bind(new Date().toISOString()).run();
        report.adminUnlocked = (unlocked.meta && unlocked.meta.changes) || 0;

        // Audit retention: 180 days. Long enough to investigate, short
        // enough that the table never dominates the D1 storage limit.
        const audits = await env.DB.prepare(
            'DELETE FROM cms_audit WHERE created_at < ?'
        ).bind(new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString()).run();
        report.auditPruned = (audits.meta && audits.meta.changes) || 0;
    } catch (e) {
        // admin-schema.sql may not have been applied yet; the reader-side
        // cleanup above must still count as a success.
        console.log('cleanup: CMS tables unavailable —', e && e.message);
    }

    return report;
}

/* -------------------------------- export ------------------------------ */

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const cors = corsHeaders(request, env);
        const route = classify(url, env);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: cors });
        }

        try {
            if (route.kind === 'api') {
                if (!env.DB && !url.pathname.endsWith('/health')) {
                    return error('D1 binding "DB" is missing — run the schema step', 503, cors);
                }
                return await routeApi(request, env, ctx, url, cors);
            }

            if (route.kind === 'tenant') {
                return await serveTenant(route.subdomain, request, env, ctx);
            }

            // A hostname Pages owns. Send the visitor to the real site.
            const site = env.SITE_ORIGIN || 'https://books.metax.academy';
            return Response.redirect(site + url.pathname + url.search, 302);
        } catch (err) {
            console.log('unhandled', request.method, url.pathname, err && err.stack);
            return error('Internal error', 500, cors, {
                detail: env.DEBUG === '1' ? String(err && err.message) : undefined
            });
        }
    },

    async scheduled(event, env, ctx) {
        ctx.waitUntil((async () => {
            try {
                const report = await cleanup(env);
                console.log('cron cleanup', event.cron, JSON.stringify(report));
            } catch (err) {
                console.log('cron cleanup failed', err && err.stack);
            }
        })());
    }
};
