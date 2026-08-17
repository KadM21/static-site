/* ===================================================================
   lib/subdomains.js — SaaS wildcard subdomains (<sub>.metax.academy)
   -------------------------------------------------------------------
   Provisioning is instant: a row in `sites` is all it takes, because
   the wildcard DNS record plus the wildcard Worker route already send
   every subdomain here. No per-tenant DNS calls.

   Rendered pages reuse the same Arabic/RTL typography as the main
   library (Cairo, logical properties, diacritic-safe line-height).
   =================================================================== */

import { json, error, randomId, getUser, requireUser, sanitizeInput, validateSubdomain } from './auth.js';

/* ------------------------------ provisioning -------------------------- */

/** POST /api/sites  Body: { subdomain, name } */
export async function handleCreateSite(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const check = validateSubdomain(body.subdomain, env);
    if (!check.ok) {
        const messages = {
            length: 'Subdomain must be 3–63 characters (a–z, 0–9, hyphen)',
            hyphen: 'Subdomain cannot start or end with a hyphen',
            reserved: 'That subdomain is reserved'
        };
        return error(messages[check.reason] || 'Invalid subdomain', 400, cors, { reason: check.reason });
    }

    const subdomain = check.value;
    const name = sanitizeInput(body.name || subdomain, 120);

    const taken = await env.DB.prepare('SELECT user_id FROM sites WHERE subdomain = ?')
        .bind(subdomain).first();
    if (taken) {
        return error('That subdomain is already taken', 409, cors, { reason: 'taken' });
    }

    const id = randomId(16);
    await env.DB.prepare(
        'INSERT INTO sites (id, user_id, subdomain, name, config, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(
        id, user.sub, subdomain, name,
        JSON.stringify(body.config && typeof body.config === 'object' ? body.config : {}),
        new Date().toISOString()
    ).run();

    return json({
        success: true,
        site: { id, subdomain, name, url: `https://${subdomain}.${env.APEX_DOMAIN}` }
    }, { status: 201 }, cors);
}

/** GET /api/sites */
export async function handleListSites(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const res = await env.DB.prepare(
        'SELECT id, subdomain, name, created_at FROM sites WHERE user_id = ? ORDER BY created_at DESC'
    ).bind(user.sub).all();

    return json({
        sites: (res.results || []).map((s) => ({
            id: s.id, subdomain: s.subdomain, name: s.name,
            url: `https://${s.subdomain}.${env.APEX_DOMAIN}`, createdAt: s.created_at
        }))
    }, {}, cors);
}

/** DELETE /api/sites/:subdomain */
export async function handleDeleteSite(request, env, cors, subdomain) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const row = await env.DB.prepare(
        'SELECT id FROM sites WHERE subdomain = ? AND user_id = ?'
    ).bind(String(subdomain).toLowerCase(), user.sub).first();
    if (!row) return error('Not found', 404, cors);

    await env.DB.prepare('DELETE FROM sites WHERE id = ?').bind(row.id).run();
    return json({ success: true }, {}, cors);
}

/* --------------------------- tenant page serving ---------------------- */

/**
 * Serve <sub>.metax.academy. Called from the router when the hostname
 * is a subdomain that is neither the API nor the main site.
 */
export async function serveTenant(subdomain, request, env, ctx) {
    const site = await env.DB.prepare(
        'SELECT id, user_id, subdomain, name, config FROM sites WHERE subdomain = ?'
    ).bind(subdomain).first();

    if (!site) return notFoundPage(subdomain, env);

    const url = new URL(request.url);

    // simple per-tenant routing: / = index, /<slug> = one document
    const slug = url.pathname.replace(/^\/+|\/+$/g, '');

    const files = await env.DB.prepare(
        'SELECT id, filename, r2_key, uploaded_at FROM uploaded_files WHERE user_id = ? ORDER BY filename ASC LIMIT 200'
    ).bind(site.user_id).all();
    const list = files.results || [];

    if (!slug) return tenantIndex(site, list, env);

    const wanted = list.find((f) => slugify(f.filename) === slug || f.id === slug);
    if (!wanted) return notFoundPage(subdomain, env, site.name);

    const object = await env.BUCKET.get(wanted.r2_key);
    if (!object) return notFoundPage(subdomain, env, site.name);

    const md = await object.text();
    return htmlResponse(tenantDocument(site, wanted, md, list, env));
}

function slugify(filename) {
    return String(filename)
        .replace(/\.(md|markdown|txt)$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'doc';
}

/* --------------------------------- markdown --------------------------- */

const AR = /[\u0600-\u06FF]/;

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

/**
 * Markdown → HTML. Block-aware (fenced code, headings, lists, quotes,
 * tables are passed through as paragraphs) and escapes first, so user
 * content cannot inject HTML.
 */
export function markdownToHtml(md) {
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let inCode = false;
    let listType = null;
    let paragraph = [];

    const flushParagraph = () => {
        if (!paragraph.length) return;
        const text = paragraph.join(' ');
        out.push(`<p${dirAttr(text)}>${inline(text)}</p>`);
        paragraph = [];
    };
    const closeList = () => {
        if (listType) { out.push(`</${listType}>`); listType = null; }
    };

    for (const raw of lines) {
        const line = raw.replace(/\s+$/, '');

        // fenced code
        const fence = line.match(/^```(.*)$/);
        if (fence) {
            flushParagraph(); closeList();
            if (inCode) { out.push('</code></pre>'); inCode = false; }
            else { out.push('<pre dir="ltr"><code>'); inCode = true; }
            continue;
        }
        if (inCode) { out.push(esc(raw)); continue; }

        if (!line.trim()) { flushParagraph(); closeList(); continue; }

        // headings
        const h = line.match(/^(#{1,6})\s+(.*)$/);
        if (h) {
            flushParagraph(); closeList();
            const level = h[1].length;
            out.push(`<h${level}${dirAttr(h[2])}>${inline(h[2])}</h${level}>`);
            continue;
        }

        // horizontal rule
        if (/^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/.test(line)) {
            flushParagraph(); closeList();
            out.push('<hr>');
            continue;
        }

        // blockquote
        const q = line.match(/^>\s?(.*)$/);
        if (q) {
            flushParagraph(); closeList();
            out.push(`<blockquote${dirAttr(q[1])}>${inline(q[1])}</blockquote>`);
            continue;
        }

        // lists
        const ul = line.match(/^\s*[-*+]\s+(.*)$/);
        const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (ul || ol) {
            flushParagraph();
            const want = ul ? 'ul' : 'ol';
            if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
            const text = (ul ? ul[1] : ol[1]);
            out.push(`<li${dirAttr(text)}>${inline(text)}</li>`);
            continue;
        }

        paragraph.push(line.trim());
    }

    flushParagraph();
    closeList();
    if (inCode) out.push('</code></pre>');
    return out.join('\n');
}

function dirAttr(text) {
    return AR.test(text) ? ' dir="rtl" lang="ar"' : '';
}

function inline(text) {
    let s = esc(text);
    // code spans first so their contents are not further formatted
    const spans = [];
    s = s.replace(/`([^`]+)`/g, (m, code) => {
        spans.push(code);
        return `\u0000${spans.length - 1}\u0000`;
    });
    s = s
        .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g,
            (m, alt, src) => `<img src="${safeUrl(src)}" alt="${alt}" loading="lazy">`)
        .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g,
            (m, label, href) => `<a href="${safeUrl(href)}" rel="noopener nofollow">${label}</a>`)
        .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code dir="ltr">${spans[Number(i)]}</code>`);
}

/** Only http(s), mailto and relative links survive — blocks javascript:. */
function safeUrl(url) {
    const raw = String(url).trim();
    if (/^(https?:|mailto:|\/|#|\.)/i.test(raw)) return esc(raw);
    return '#';
}

/* ---------------------------------- pages ----------------------------- */

function shell(title, body, env, opts = {}) {
    const rtl = AR.test(title) || opts.rtl;
    return `<!DOCTYPE html>
<html lang="${rtl ? 'ar' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(opts.description || title)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&family=Inter:wght@400;600;700&display=swap">
<style>
  :root{--ink:#0b0b1a;--brand:#6328ff;--line:#e2e8f0;--muted:#64748b}
  *{box-sizing:border-box}
  body{margin:0;background:#fff;color:var(--ink);
       font-family:${rtl ? "'Cairo'" : "'Inter'"},system-ui,sans-serif;
       line-height:${rtl ? '2.05' : '1.75'}}
  [lang='ar'],[dir='rtl']{font-family:'Cairo',system-ui,sans-serif;line-height:2.05}
  header{border-block-end:1px solid var(--line);padding:1.25rem 1.5rem}
  header a{color:inherit;text-decoration:none;font-weight:800}
  main{max-width:74ch;margin:0 auto;padding:2rem 1.5rem 4rem}
  h1,h2,h3{line-height:1.35;margin-block:1.6em .6em}
  h1{font-size:1.9rem}h2{font-size:1.45rem}h3{font-size:1.2rem}
  p{margin-block:1em}
  ul,ol{padding-inline-start:1.5rem}
  blockquote{margin-inline:0;padding-inline-start:1rem;
             border-inline-start:3px solid var(--brand);color:var(--muted)}
  pre{background:#0b0b1a;color:#e8eaf6;padding:1rem;border-radius:12px;overflow:auto}
  code{font-family:ui-monospace,monospace;font-size:.92em}
  img{max-width:100%;height:auto;border-radius:12px}
  hr{border:0;border-block-start:1px solid var(--line);margin-block:2rem}
  .list{list-style:none;padding:0}
  .list li{border-block-end:1px solid var(--line)}
  .list a{display:block;padding:.9rem .2rem;color:inherit;text-decoration:none;font-weight:600}
  .list a:hover{color:var(--brand)}
  footer{border-block-start:1px solid var(--line);padding:1.5rem;text-align:center;
         color:var(--muted);font-size:.85rem}
  footer a{color:var(--brand)}
  .empty{color:var(--muted);text-align:center;padding:3rem 0}
</style>
</head>
<body>
${body}
<footer>
  <a href="https://books.${esc(env.APEX_DOMAIN)}">Meta-Ω</a> ·
  hosted on ${esc(env.APEX_DOMAIN)}
</footer>
</body>
</html>`;
}

function tenantIndex(site, files, env) {
    const items = files.length
        ? `<ul class="list">${files.map((f) => {
            const label = f.filename.replace(/\.(md|markdown|txt)$/i, '');
            return `<li><a href="/${esc(slugify(f.filename))}"${dirAttr(label)}>${esc(label)}</a></li>`;
        }).join('')}</ul>`
        : '<p class="empty">No documents published yet.</p>';

    return htmlResponse(shell(site.name, `
<header><a href="/">${esc(site.name)}</a></header>
<main>
  <h1${dirAttr(site.name)}>${esc(site.name)}</h1>
  ${items}
</main>`, env));
}

function tenantDocument(site, file, md, files, env) {
    const label = file.filename.replace(/\.(md|markdown|txt)$/i, '');
    const rtl = AR.test(md.slice(0, 400));
    return shell(`${label} — ${site.name}`, `
<header><a href="/">${esc(site.name)}</a></header>
<main>
  <article>${markdownToHtml(md)}</article>
</main>`, env, { rtl, description: label });
}

function notFoundPage(subdomain, env, siteName) {
    return new Response(shell(siteName || 'Not found', `
<header><a href="https://books.${esc(env.APEX_DOMAIN)}">Meta-Ω</a></header>
<main>
  <h1>404</h1>
  <p>Nothing is published at <code>${esc(subdomain)}.${esc(env.APEX_DOMAIN)}</code> yet.</p>
  <p><a href="https://books.${esc(env.APEX_DOMAIN)}">Go to the library →</a></p>
</main>`, env), {
        status: 404,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
}

function htmlResponse(html, status = 200) {
    return new Response(html, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'strict-origin-when-cross-origin'
        }
    });
}
