/* ===================================================================
   lib/uploads.js — Markdown uploads to R2
   -------------------------------------------------------------------
   Accepts the same .md files the book pipeline consumes, so a reader
   can publish their own content on a SaaS subdomain.

   Keys are namespaced per user:  markdown/<userId>/<id>-<filename>
   =================================================================== */

import { json, error, randomId, getUser, requireUser, sanitizeInput } from './auth.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_FILES_PER_USER = 500;
const ALLOWED_TYPES = ['text/markdown', 'text/plain', 'text/x-markdown', 'application/octet-stream', ''];
const ALLOWED_EXT = ['.md', '.markdown', '.txt'];

function safeFilename(name) {
    const base = String(name || 'untitled.md').split(/[\\/]/).pop();
    return sanitizeInput(base, 180).replace(/[^A-Za-z0-9._\u0600-\u06FF -]/g, '_') || 'untitled.md';
}

function hasAllowedExt(name) {
    const lower = String(name || '').toLowerCase();
    return ALLOWED_EXT.some((ext) => lower.endsWith(ext));
}

/* --------------------------------- upload ----------------------------- */

/**
 * POST /api/upload  (multipart/form-data, field name "file")
 * Also accepts a raw text/markdown body with ?filename=…
 */
export async function handleUpload(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const count = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM uploaded_files WHERE user_id = ?'
    ).bind(user.sub).first();
    if (count && Number(count.n) >= MAX_FILES_PER_USER) {
        return error(`File limit reached (max ${MAX_FILES_PER_USER})`, 409, cors);
    }

    const contentType = request.headers.get('Content-Type') || '';
    let filename;
    let body;
    let size;
    let type;

    if (contentType.includes('multipart/form-data')) {
        let form;
        try { form = await request.formData(); } catch (_) { return error('Malformed form data', 400, cors); }
        const file = form.get('file');
        if (!file || typeof file === 'string') return error('Missing "file" field', 400, cors);

        filename = safeFilename(file.name);
        type = file.type || '';
        size = file.size;

        if (size > MAX_FILE_SIZE) return error('File too large (max 10MB)', 413, cors);
        if (!hasAllowedExt(filename)) return error('Only .md, .markdown or .txt files are accepted', 415, cors);
        if (type && !ALLOWED_TYPES.includes(type)) return error(`Unsupported content type: ${type}`, 415, cors);

        body = await file.arrayBuffer();
    } else {
        const url = new URL(request.url);
        filename = safeFilename(url.searchParams.get('filename') || 'untitled.md');
        if (!hasAllowedExt(filename)) return error('Only .md, .markdown or .txt files are accepted', 415, cors);
        body = await request.arrayBuffer();
        size = body.byteLength;
        type = contentType.split(';')[0] || 'text/markdown';
        if (size > MAX_FILE_SIZE) return error('File too large (max 10MB)', 413, cors);
        if (size === 0) return error('Empty body', 400, cors);
    }

    const id = randomId(16);
    const key = `markdown/${user.sub}/${id}-${filename}`;

    await env.BUCKET.put(key, body, {
        httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        customMetadata: { userId: user.sub, originalName: filename }
    });

    await env.DB.prepare(
        `INSERT INTO uploaded_files (id, user_id, filename, r2_key, size, content_type, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, user.sub, filename, key, size, type || 'text/markdown', new Date().toISOString()).run();

    return json({ success: true, id, filename, key, size }, { status: 201 }, cors);
}

/* ---------------------------------- list ------------------------------ */

/** GET /api/files */
export async function handleListFiles(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const res = await env.DB.prepare(
        `SELECT id, filename, r2_key, size, uploaded_at FROM uploaded_files
         WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 500`
    ).bind(user.sub).all();

    return json({
        files: (res.results || []).map((f) => ({
            id: f.id, filename: f.filename, size: f.size, uploadedAt: f.uploaded_at
        }))
    }, {}, cors);
}

/* ---------------------------------- get ------------------------------- */

/**
 * GET /api/files/:id — returns the Markdown itself.
 * Ownership is enforced: the id must belong to the caller.
 */
export async function handleGetFile(request, env, cors, id) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const row = await env.DB.prepare(
        'SELECT filename, r2_key FROM uploaded_files WHERE id = ? AND user_id = ?'
    ).bind(id, user.sub).first();
    if (!row) return error('Not found', 404, cors);

    const object = await env.BUCKET.get(row.r2_key);
    if (!object) return error('File missing from storage', 410, cors);

    return new Response(object.body, {
        headers: Object.assign({
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `inline; filename="${row.filename.replace(/"/g, '')}"`,
            'Cache-Control': 'private, max-age=60'
        }, cors)
    });
}

/* --------------------------------- delete ----------------------------- */

/** DELETE /api/files/:id */
export async function handleDeleteFile(request, env, cors, id) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const row = await env.DB.prepare(
        'SELECT r2_key FROM uploaded_files WHERE id = ? AND user_id = ?'
    ).bind(id, user.sub).first();
    if (!row) return error('Not found', 404, cors);

    await env.BUCKET.delete(row.r2_key);
    await env.DB.prepare('DELETE FROM uploaded_files WHERE id = ? AND user_id = ?')
        .bind(id, user.sub).run();

    return json({ success: true }, {}, cors);
}
