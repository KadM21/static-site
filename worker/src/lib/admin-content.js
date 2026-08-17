/* ===================================================================
   lib/admin-content.js — CRUD for series, books, chapters and pages
   -------------------------------------------------------------------
   The public library is a *static* build: content/<series>/<book>/*.md
   is compiled by tools/build-books.mjs into books/*.html and
   data/library.js, both committed to git. A Worker cannot run that
   Node builder, so this module does not try to.

   Instead the CMS owns a parallel, live copy in D1:

       admin edits  ──▶  D1 (cms_*)  ──┬──▶  /api/content/*   (live JSON)
                                       ├──▶  /api/render/*    (live HTML)
                                       └──▶  /api/admin/export (content/ tarball
                                                 → git → static rebuild)

   So an edit is visible immediately through the API, and becomes part
   of the fast static build on the next deploy. Markdown is stored as
   source and rendered on read by the same markdownToHtml the tenant
   pages use — no HTML is ever persisted, so a rendering fix applies
   retroactively.
   =================================================================== */

import { json, error, randomId } from './auth.js';
import { markdownToHtml } from './subdomains.js';
import { audit } from './admin-auth.js';

const MAX_BODY_BYTES = 512 * 1024;      // 512 KB of Markdown per chapter
const MAX_REVISIONS = 20;               // per chapter

/* ------------------------------- helpers ------------------------------ */

/**
 * URL-safe slug. Arabic is transliterated-by-omission rather than
 * mangled: diacritics are stripped, and if nothing ASCII survives the
 * caller's fallback is used, because `%D8%A7%D9%84...` in a path is
 * unreadable in a CMS listing.
 */
export function slugify(text, fallback = 'item') {
    const base = String(text || '')
        .normalize('NFKD')
        .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')  // Arabic marks
        .replace(/[\u0300-\u036f]/g, '')                     // Latin combining
        .toLowerCase()
        .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    return base || fallback;
}

export function countWords(md) {
    return String(md || '').trim().split(/\s+/).filter(Boolean).length;
}

export function readMinutes(md) {
    // 180 wpm: vocalised Arabic prose reads slower than English.
    return Math.max(1, Math.round(countWords(md) / 180));
}

/**
 * Filename the static builder will understand.
 * Its convention is NN-kind[-index].md, where NN drives ordering.
 */
export function chapterFilename(kind, index, slug) {
    const prefixes = { cover: '00', toc: '10', intro: '20', chapter: '30', appendix: '80', outro: '90' };
    const prefix = prefixes[kind] || '30';
    if (kind === 'chapter') {
        const n = String(index || 1).padStart(2, '0');
        return `${prefix}-chapter-${n}.md`;
    }
    if (kind === 'appendix') return `${prefix}-appendix-${slugify(slug, 'a')}.md`;
    return `${prefix}-${kind}.md`;
}

const KINDS = ['cover', 'toc', 'intro', 'chapter', 'appendix', 'outro'];
const STATUSES = ['draft', 'published'];

function nowIso() { return new Date().toISOString(); }

async function readJson(request) {
    try { return await request.json(); } catch (_) { return null; }
}

function str(v, max = 500) {
    if (v === null || v === undefined) return null;
    return String(v).slice(0, max);
}

/* ================================ SERIES ============================== */

export async function listSeries(request, env, cors) {
    const url = new URL(request.url);
    const includeDrafts = url.searchParams.get('drafts') !== '0';

    const sql = includeDrafts
        ? 'SELECT * FROM cms_series ORDER BY position ASC, created_at ASC'
        : "SELECT * FROM cms_series WHERE status = 'published' ORDER BY position ASC, created_at ASC";

    const res = await env.DB.prepare(sql).all();
    const rows = res.results || [];

    // One grouped count instead of N queries — the listing is the most
    // frequently hit admin screen.
    const counts = await env.DB.prepare(
        `SELECT b.series_id AS sid, COUNT(DISTINCT b.id) AS books, COUNT(c.id) AS chapters
         FROM cms_books b LEFT JOIN cms_chapters c ON c.book_id = b.id
         GROUP BY b.series_id`
    ).all();
    const byId = {};
    for (const c of (counts.results || [])) byId[c.sid] = c;

    return json({
        series: rows.map((r) => Object.assign(seriesOut(r), {
            bookCount: (byId[r.id] || {}).books || 0,
            chapterCount: (byId[r.id] || {}).chapters || 0
        }))
    }, {}, cors);
}

export async function getSeries(request, env, cors, seriesId) {
    const row = await env.DB.prepare('SELECT * FROM cms_series WHERE id = ? OR slug = ?')
        .bind(seriesId, seriesId).first();
    if (!row) return error('Series not found', 404, cors);

    const books = await env.DB.prepare(
        'SELECT * FROM cms_books WHERE series_id = ? ORDER BY number ASC'
    ).bind(row.id).all();

    const chapters = await env.DB.prepare(
        `SELECT c.id, c.book_id, c.filename, c.slug, c.kind, c.chapter_index, c.position,
                c.title, c.status, c.words, c.minutes, c.updated_at
         FROM cms_chapters c JOIN cms_books b ON b.id = c.book_id
         WHERE b.series_id = ? ORDER BY c.position ASC`
    ).bind(row.id).all();

    const byBook = {};
    for (const c of (chapters.results || [])) {
        (byBook[c.book_id] = byBook[c.book_id] || []).push(chapterSummaryOut(c));
    }

    return json({
        series: seriesOut(row),
        books: (books.results || []).map((b) => Object.assign(bookOut(b), {
            chapters: byBook[b.id] || []
        }))
    }, {}, cors);
}

export async function createSeries(request, env, cors, admin) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);
    if (!body.title) return error('A title is required', 400, cors);

    const slug = slugify(body.slug || body.titleEn || body.title, 'series');
    const clash = await env.DB.prepare('SELECT id FROM cms_series WHERE slug = ?').bind(slug).first();
    if (clash) return error(`The slug "${slug}" is already in use`, 409, cors);

    const id = randomId(8);
    const strategy = Array.isArray(body.accessStrategy)
        ? body.accessStrategy
        : [{ mode: 'free' }];

    await env.DB.prepare(
        `INSERT INTO cms_series (id, slug, code, title, title_en, title_fr,
                                 subtitle, subtitle_en, subtitle_fr, language, direction,
                                 publisher, verified, access_strategy, status, position,
                                 created_by, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
        id, slug, str(body.code, 8), str(body.title, 300), str(body.titleEn, 300), str(body.titleFr, 300),
        str(body.subtitle, 500), str(body.subtitleEn, 500), str(body.subtitleFr, 500),
        str(body.language, 8) || 'ar', body.direction === 'ltr' ? 'ltr' : 'rtl',
        str(body.publisher, 200), str(body.verified, 40),
        JSON.stringify(strategy),
        STATUSES.includes(body.status) ? body.status : 'draft',
        Number(body.position) || 0, admin.id, admin.id
    ).run();

    await audit(env, admin, 'series.create', 'series', id, { slug, title: body.title }, request);

    const row = await env.DB.prepare('SELECT * FROM cms_series WHERE id = ?').bind(id).first();
    return json({ ok: true, series: seriesOut(row) }, { status: 201 }, cors);
}

export async function updateSeries(request, env, cors, admin, seriesId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const row = await env.DB.prepare('SELECT * FROM cms_series WHERE id = ? OR slug = ?')
        .bind(seriesId, seriesId).first();
    if (!row) return error('Series not found', 404, cors);

    const map = {
        code: 'code', title: 'title', titleEn: 'title_en', titleFr: 'title_fr',
        subtitle: 'subtitle', subtitleEn: 'subtitle_en', subtitleFr: 'subtitle_fr',
        language: 'language', publisher: 'publisher', verified: 'verified'
    };

    const sets = [];
    const vals = [];
    for (const [key, col] of Object.entries(map)) {
        if (key in body) { sets.push(`${col} = ?`); vals.push(str(body[key], 500)); }
    }
    if ('direction' in body) { sets.push('direction = ?'); vals.push(body.direction === 'ltr' ? 'ltr' : 'rtl'); }
    if ('position' in body) { sets.push('position = ?'); vals.push(Number(body.position) || 0); }
    if ('accessStrategy' in body && Array.isArray(body.accessStrategy)) {
        sets.push('access_strategy = ?'); vals.push(JSON.stringify(body.accessStrategy));
    }
    if ('status' in body && STATUSES.includes(body.status)) {
        sets.push('status = ?'); vals.push(body.status);
    }
    if ('slug' in body) {
        const slug = slugify(body.slug, row.slug);
        if (slug !== row.slug) {
            const clash = await env.DB.prepare('SELECT id FROM cms_series WHERE slug = ? AND id != ?')
                .bind(slug, row.id).first();
            if (clash) return error(`The slug "${slug}" is already in use`, 409, cors);
            sets.push('slug = ?'); vals.push(slug);
        }
    }

    if (!sets.length) return error('Nothing to update', 400, cors);

    sets.push('updated_at = ?', 'updated_by = ?');
    vals.push(nowIso(), admin.id, row.id);

    await env.DB.prepare(`UPDATE cms_series SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    await audit(env, admin, 'series.update', 'series', row.id, { fields: Object.keys(body) }, request);

    const fresh = await env.DB.prepare('SELECT * FROM cms_series WHERE id = ?').bind(row.id).first();
    return json({ ok: true, series: seriesOut(fresh) }, {}, cors);
}

/**
 * Delete a series and everything under it.
 *
 * Guarded by an explicit confirm string. Cascade means one careless
 * click would otherwise take out every book and chapter in it, and
 * D1 Time Travel is a 30-day restore of the *whole database*, not a
 * per-row undo.
 */
export async function deleteSeries(request, env, cors, admin, seriesId) {
    const row = await env.DB.prepare('SELECT * FROM cms_series WHERE id = ? OR slug = ?')
        .bind(seriesId, seriesId).first();
    if (!row) return error('Series not found', 404, cors);

    const url = new URL(request.url);
    let confirm = url.searchParams.get('confirm');
    if (!confirm) {
        const body = await readJson(request);
        confirm = body && body.confirm;
    }

    const counts = await env.DB.prepare(
        `SELECT COUNT(DISTINCT b.id) AS books, COUNT(c.id) AS chapters
         FROM cms_books b LEFT JOIN cms_chapters c ON c.book_id = b.id
         WHERE b.series_id = ?`
    ).bind(row.id).first();

    if (confirm !== row.slug) {
        return error(`To delete this series send confirm="${row.slug}"`, 400, cors, {
            code: 'confirm_required',
            willDelete: { books: counts.books || 0, chapters: counts.chapters || 0 }
        });
    }

    // Explicit children-first deletes: D1 only honours ON DELETE CASCADE
    // when PRAGMA foreign_keys is on, which is not guaranteed per session.
    await env.DB.batch([
        env.DB.prepare(
            'DELETE FROM cms_revisions WHERE chapter_id IN (SELECT c.id FROM cms_chapters c JOIN cms_books b ON b.id = c.book_id WHERE b.series_id = ?)'
        ).bind(row.id),
        env.DB.prepare(
            'DELETE FROM cms_chapters WHERE book_id IN (SELECT id FROM cms_books WHERE series_id = ?)'
        ).bind(row.id),
        env.DB.prepare('DELETE FROM cms_books WHERE series_id = ?').bind(row.id),
        env.DB.prepare('DELETE FROM cms_series WHERE id = ?').bind(row.id)
    ]);

    await audit(env, admin, 'series.delete', 'series', row.id, {
        slug: row.slug, books: counts.books, chapters: counts.chapters
    }, request);

    return json({ ok: true, deleted: { books: counts.books || 0, chapters: counts.chapters || 0 } }, {}, cors);
}

/* ================================ BOOKS =============================== */

export async function createBook(request, env, cors, admin, seriesId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const series = await env.DB.prepare('SELECT id, slug FROM cms_series WHERE id = ? OR slug = ?')
        .bind(seriesId, seriesId).first();
    if (!series) return error('Series not found', 404, cors);

    // Next free number, so the editor never has to think about it.
    let number = Number(body.number);
    if (!Number.isFinite(number) || number < 1) {
        const max = await env.DB.prepare(
            'SELECT MAX(number) AS n FROM cms_books WHERE series_id = ?'
        ).bind(series.id).first();
        number = ((max && max.n) || 0) + 1;
    }

    const dirName = body.dirName || `book-${String(number).padStart(2, '0')}`;
    const clash = await env.DB.prepare('SELECT id FROM cms_books WHERE series_id = ? AND dir_name = ?')
        .bind(series.id, dirName).first();
    if (clash) return error(`"${dirName}" already exists in this series`, 409, cors);

    const id = randomId(8);
    await env.DB.prepare(
        `INSERT INTO cms_books (id, series_id, dir_name, number, slug, title, title_en, title_fr,
                                subtitle, summary, track, hours, status, created_by, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
        id, series.id, dirName, number,
        slugify(body.slug || `${series.slug}-${dirName}`, dirName),
        str(body.title, 300), str(body.titleEn, 300), str(body.titleFr, 300),
        str(body.subtitle, 500), str(body.summary, 2000), str(body.track, 60),
        Number(body.hours) || 0,
        STATUSES.includes(body.status) ? body.status : 'draft',
        admin.id, admin.id
    ).run();

    await audit(env, admin, 'book.create', 'book', id, { seriesId: series.id, dirName }, request);

    const row = await env.DB.prepare('SELECT * FROM cms_books WHERE id = ?').bind(id).first();
    return json({ ok: true, book: bookOut(row) }, { status: 201 }, cors);
}

export async function getBook(request, env, cors, bookId) {
    const row = await env.DB.prepare('SELECT * FROM cms_books WHERE id = ?').bind(bookId).first();
    if (!row) return error('Book not found', 404, cors);

    const chapters = await env.DB.prepare(
        `SELECT id, book_id, filename, slug, kind, chapter_index, position, title,
                status, words, minutes, updated_at
         FROM cms_chapters WHERE book_id = ? ORDER BY position ASC`
    ).bind(bookId).all();

    return json({
        book: bookOut(row),
        chapters: (chapters.results || []).map(chapterSummaryOut)
    }, {}, cors);
}

export async function updateBook(request, env, cors, admin, bookId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const row = await env.DB.prepare('SELECT * FROM cms_books WHERE id = ?').bind(bookId).first();
    if (!row) return error('Book not found', 404, cors);

    const map = {
        title: 'title', titleEn: 'title_en', titleFr: 'title_fr',
        subtitle: 'subtitle', summary: 'summary', track: 'track'
    };
    const sets = [];
    const vals = [];
    for (const [key, col] of Object.entries(map)) {
        if (key in body) { sets.push(`${col} = ?`); vals.push(str(body[key], 2000)); }
    }
    if ('hours' in body) { sets.push('hours = ?'); vals.push(Number(body.hours) || 0); }
    if ('number' in body) { sets.push('number = ?'); vals.push(Number(body.number) || row.number); }
    if ('slug' in body) { sets.push('slug = ?'); vals.push(slugify(body.slug, row.slug)); }
    if ('status' in body && STATUSES.includes(body.status)) { sets.push('status = ?'); vals.push(body.status); }

    if (!sets.length) return error('Nothing to update', 400, cors);

    sets.push('updated_at = ?', 'updated_by = ?');
    vals.push(nowIso(), admin.id, bookId);

    await env.DB.prepare(`UPDATE cms_books SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    await audit(env, admin, 'book.update', 'book', bookId, { fields: Object.keys(body) }, request);

    const fresh = await env.DB.prepare('SELECT * FROM cms_books WHERE id = ?').bind(bookId).first();
    return json({ ok: true, book: bookOut(fresh) }, {}, cors);
}

export async function deleteBook(request, env, cors, admin, bookId) {
    const row = await env.DB.prepare('SELECT * FROM cms_books WHERE id = ?').bind(bookId).first();
    if (!row) return error('Book not found', 404, cors);

    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM cms_chapters WHERE book_id = ?')
        .bind(bookId).first();

    const url = new URL(request.url);
    let confirm = url.searchParams.get('confirm');
    if (!confirm) {
        const body = await readJson(request);
        confirm = body && body.confirm;
    }
    if ((count.n || 0) > 0 && confirm !== row.dir_name) {
        return error(`This book has ${count.n} chapter(s) — send confirm="${row.dir_name}"`, 400, cors, {
            code: 'confirm_required', chapters: count.n
        });
    }

    await env.DB.batch([
        env.DB.prepare(
            'DELETE FROM cms_revisions WHERE chapter_id IN (SELECT id FROM cms_chapters WHERE book_id = ?)'
        ).bind(bookId),
        env.DB.prepare('DELETE FROM cms_chapters WHERE book_id = ?').bind(bookId),
        env.DB.prepare('DELETE FROM cms_books WHERE id = ?').bind(bookId)
    ]);

    await audit(env, admin, 'book.delete', 'book', bookId, {
        dirName: row.dir_name, chapters: count.n
    }, request);

    return json({ ok: true, deleted: { chapters: count.n || 0 } }, {}, cors);
}

/* ============================== CHAPTERS ============================== */

export async function listChapters(request, env, cors, bookId) {
    const res = await env.DB.prepare(
        `SELECT id, book_id, filename, slug, kind, chapter_index, position, title,
                status, words, minutes, updated_at
         FROM cms_chapters WHERE book_id = ? ORDER BY position ASC`
    ).bind(bookId).all();
    return json({ chapters: (res.results || []).map(chapterSummaryOut) }, {}, cors);
}

export async function getChapter(request, env, cors, chapterId) {
    const row = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?').bind(chapterId).first();
    if (!row) return error('Chapter not found', 404, cors);

    const url = new URL(request.url);
    const out = chapterOut(row);
    // The editor asks for HTML only when the preview pane is open, so
    // rendering stays off the hot path of simply opening a file.
    if (url.searchParams.get('render') === '1') out.html = markdownToHtml(row.body || '');

    return json({ chapter: out }, {}, cors);
}

export async function createChapter(request, env, cors, admin, bookId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const book = await env.DB.prepare('SELECT id FROM cms_books WHERE id = ?').bind(bookId).first();
    if (!book) return error('Book not found', 404, cors);

    const kind = KINDS.includes(body.kind) ? body.kind : 'chapter';
    const md = String(body.body || '');
    if (md.length > MAX_BODY_BYTES) return error('Markdown body is too large (max 512 KB)', 413, cors);

    let index = Number(body.index);
    if (kind === 'chapter' && (!Number.isFinite(index) || index < 1)) {
        const max = await env.DB.prepare(
            "SELECT MAX(chapter_index) AS n FROM cms_chapters WHERE book_id = ? AND kind = 'chapter'"
        ).bind(bookId).first();
        index = ((max && max.n) || 0) + 1;
    }

    const filename = body.filename || chapterFilename(kind, index, body.slug || body.title);
    const clash = await env.DB.prepare('SELECT id FROM cms_chapters WHERE book_id = ? AND filename = ?')
        .bind(bookId, filename).first();
    if (clash) return error(`"${filename}" already exists in this book`, 409, cors);

    let position = Number(body.position);
    if (!Number.isFinite(position)) {
        const max = await env.DB.prepare('SELECT MAX(position) AS n FROM cms_chapters WHERE book_id = ?')
            .bind(bookId).first();
        position = ((max && max.n) || 0) + 10;
    }

    const title = str(body.title, 300) || firstHeading(md) || filename.replace(/\.md$/, '');
    const id = randomId(8);

    await env.DB.prepare(
        `INSERT INTO cms_chapters (id, book_id, filename, slug, kind, chapter_index, position,
                                   title, title_en, title_fr, summary, body, words, minutes,
                                   status, created_by, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
        id, bookId, filename,
        slugify(body.slug || title, kind),
        kind, kind === 'chapter' ? index : null, position,
        title, str(body.titleEn, 300), str(body.titleFr, 300), str(body.summary, 2000),
        md, countWords(md), readMinutes(md),
        STATUSES.includes(body.status) ? body.status : 'draft',
        admin.id, admin.id
    ).run();

    await touchBook(env, bookId, admin.id);
    await audit(env, admin, 'chapter.create', 'chapter', id, { bookId, filename, kind }, request);

    const row = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?').bind(id).first();
    return json({ ok: true, chapter: chapterOut(row) }, { status: 201 }, cors);
}

/**
 * Update a chapter.
 *
 * When the Markdown body changes, the previous body is copied into
 * cms_revisions first. That is the only automatic safety net an editor
 * gets against pasting over an hour of work.
 */
export async function updateChapter(request, env, cors, admin, chapterId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const row = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?').bind(chapterId).first();
    if (!row) return error('Chapter not found', 404, cors);

    const sets = [];
    const vals = [];
    let bodyChanged = false;

    if ('body' in body) {
        const md = String(body.body || '');
        if (md.length > MAX_BODY_BYTES) return error('Markdown body is too large (max 512 KB)', 413, cors);
        if (md !== row.body) {
            bodyChanged = true;
            await saveRevision(env, row, admin);
            sets.push('body = ?', 'words = ?', 'minutes = ?');
            vals.push(md, countWords(md), readMinutes(md));
        }
    }

    const map = { title: 'title', titleEn: 'title_en', titleFr: 'title_fr', summary: 'summary' };
    for (const [key, col] of Object.entries(map)) {
        if (key in body) { sets.push(`${col} = ?`); vals.push(str(body[key], 2000)); }
    }
    if ('slug' in body) { sets.push('slug = ?'); vals.push(slugify(body.slug, row.slug)); }
    if ('position' in body) { sets.push('position = ?'); vals.push(Number(body.position) || 0); }
    if ('status' in body && STATUSES.includes(body.status)) { sets.push('status = ?'); vals.push(body.status); }
    if ('kind' in body && KINDS.includes(body.kind)) { sets.push('kind = ?'); vals.push(body.kind); }
    if ('index' in body) { sets.push('chapter_index = ?'); vals.push(Number(body.index) || null); }

    if ('filename' in body && body.filename !== row.filename) {
        const clash = await env.DB.prepare(
            'SELECT id FROM cms_chapters WHERE book_id = ? AND filename = ? AND id != ?'
        ).bind(row.book_id, body.filename, chapterId).first();
        if (clash) return error(`"${body.filename}" already exists in this book`, 409, cors);
        sets.push('filename = ?'); vals.push(str(body.filename, 200));
    }

    if (!sets.length) return json({ ok: true, unchanged: true, chapter: chapterOut(row) }, {}, cors);

    sets.push('updated_at = ?', 'updated_by = ?');
    vals.push(nowIso(), admin.id, chapterId);

    await env.DB.prepare(`UPDATE cms_chapters SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    await touchBook(env, row.book_id, admin.id);
    await audit(env, admin, 'chapter.update', 'chapter', chapterId, {
        fields: Object.keys(body), bodyChanged
    }, request);

    const fresh = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?').bind(chapterId).first();
    const out = chapterOut(fresh);
    if (body.render) out.html = markdownToHtml(fresh.body || '');
    return json({ ok: true, chapter: out }, {}, cors);
}

export async function deleteChapter(request, env, cors, admin, chapterId) {
    const row = await env.DB.prepare('SELECT id, book_id, filename FROM cms_chapters WHERE id = ?')
        .bind(chapterId).first();
    if (!row) return error('Chapter not found', 404, cors);

    await env.DB.batch([
        env.DB.prepare('DELETE FROM cms_revisions WHERE chapter_id = ?').bind(chapterId),
        env.DB.prepare('DELETE FROM cms_chapters WHERE id = ?').bind(chapterId)
    ]);

    await touchBook(env, row.book_id, admin.id);
    await audit(env, admin, 'chapter.delete', 'chapter', chapterId, { filename: row.filename }, request);

    return json({ ok: true }, {}, cors);
}

/** Bulk reorder: [{id, position}] applied in one batch. */
export async function reorderChapters(request, env, cors, admin, bookId) {
    const body = await readJson(request);
    if (!body || !Array.isArray(body.order)) return error('Expected { order: [{id, position}] }', 400, cors);

    const stmts = body.order
        .filter((o) => o && o.id)
        .map((o, i) => env.DB.prepare(
            'UPDATE cms_chapters SET position = ?, updated_at = ? WHERE id = ? AND book_id = ?'
        ).bind(Number.isFinite(Number(o.position)) ? Number(o.position) : i * 10, nowIso(), o.id, bookId));

    if (!stmts.length) return error('Nothing to reorder', 400, cors);

    await env.DB.batch(stmts);
    await audit(env, admin, 'chapter.reorder', 'book', bookId, { count: stmts.length }, request);
    return json({ ok: true, reordered: stmts.length }, {}, cors);
}

/* ------------------------------ revisions ----------------------------- */

async function saveRevision(env, chapter, admin) {
    try {
        await env.DB.prepare(
            `INSERT INTO cms_revisions (id, chapter_id, body, title, words, created_by)
             VALUES (?,?,?,?,?,?)`
        ).bind(randomId(8), chapter.id, chapter.body || '', chapter.title,
            chapter.words || 0, admin.id).run();

        // Trim the tail. Keeping every revision of a 500 KB chapter would
        // burn through the D1 storage limit surprisingly fast.
        await env.DB.prepare(
            `DELETE FROM cms_revisions WHERE chapter_id = ? AND id NOT IN (
               SELECT id FROM cms_revisions WHERE chapter_id = ? ORDER BY created_at DESC LIMIT ?
             )`
        ).bind(chapter.id, chapter.id, MAX_REVISIONS).run();
    } catch (e) {
        console.log('revision save failed', chapter.id, e && e.message);
    }
}

export async function listRevisions(request, env, cors, chapterId) {
    const res = await env.DB.prepare(
        `SELECT id, chapter_id, title, words, created_at, created_by
         FROM cms_revisions WHERE chapter_id = ? ORDER BY created_at DESC`
    ).bind(chapterId).all();
    return json({
        revisions: (res.results || []).map((r) => ({
            id: r.id, chapterId: r.chapter_id, title: r.title, words: r.words,
            createdAt: r.created_at, createdBy: r.created_by
        }))
    }, {}, cors);
}

/** Restore a revision. The body being replaced is itself snapshotted. */
export async function restoreRevision(request, env, cors, admin, revisionId) {
    const rev = await env.DB.prepare('SELECT * FROM cms_revisions WHERE id = ?').bind(revisionId).first();
    if (!rev) return error('Revision not found', 404, cors);

    const chapter = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?')
        .bind(rev.chapter_id).first();
    if (!chapter) return error('Chapter no longer exists', 404, cors);

    await saveRevision(env, chapter, admin);

    await env.DB.prepare(
        `UPDATE cms_chapters SET body = ?, words = ?, minutes = ?, updated_at = ?, updated_by = ?
         WHERE id = ?`
    ).bind(rev.body, countWords(rev.body), readMinutes(rev.body), nowIso(), admin.id, chapter.id).run();

    await audit(env, admin, 'chapter.restore', 'chapter', chapter.id, { revisionId }, request);

    const fresh = await env.DB.prepare('SELECT * FROM cms_chapters WHERE id = ?').bind(chapter.id).first();
    return json({ ok: true, chapter: chapterOut(fresh) }, {}, cors);
}

/* ================================ PAGES =============================== */

export async function listPages(request, env, cors) {
    const res = await env.DB.prepare(
        `SELECT id, slug, title, title_en, title_fr, description, layout, nav_label,
                nav_position, status, noindex, updated_at
         FROM cms_pages ORDER BY nav_position ASC, slug ASC`
    ).all();
    return json({ pages: (res.results || []).map(pageSummaryOut) }, {}, cors);
}

export async function getPage(request, env, cors, pageId) {
    const row = await env.DB.prepare('SELECT * FROM cms_pages WHERE id = ? OR slug = ?')
        .bind(pageId, pageId).first();
    if (!row) return error('Page not found', 404, cors);

    const url = new URL(request.url);
    const out = pageOut(row);
    if (url.searchParams.get('render') === '1') out.html = markdownToHtml(row.body || '');
    return json({ page: out }, {}, cors);
}

export async function createPage(request, env, cors, admin) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);
    if (!body.title) return error('A title is required', 400, cors);

    const slug = slugify(body.slug || body.titleEn || body.title, 'page');
    // Reserved so a page can never shadow a real route on the site.
    const reserved = ['api', 'admin', 'books', 'assets', 'js', 'css', 'data', 'index', 'library'];
    if (reserved.includes(slug)) return error(`"${slug}" is a reserved path`, 400, cors);

    const clash = await env.DB.prepare('SELECT id FROM cms_pages WHERE slug = ?').bind(slug).first();
    if (clash) return error(`The slug "${slug}" is already in use`, 409, cors);

    const md = String(body.body || '');
    if (md.length > MAX_BODY_BYTES) return error('Markdown body is too large (max 512 KB)', 413, cors);

    const id = randomId(8);
    await env.DB.prepare(
        `INSERT INTO cms_pages (id, slug, title, title_en, title_fr, description, body,
                                layout, nav_label, nav_position, status, noindex,
                                created_by, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
        id, slug, str(body.title, 300), str(body.titleEn, 300), str(body.titleFr, 300),
        str(body.description, 500), md,
        ['page', 'wide', 'bare'].includes(body.layout) ? body.layout : 'page',
        str(body.navLabel, 60), Number(body.navPosition) || 0,
        STATUSES.includes(body.status) ? body.status : 'draft',
        body.noindex ? 1 : 0, admin.id, admin.id
    ).run();

    await audit(env, admin, 'page.create', 'page', id, { slug }, request);

    const row = await env.DB.prepare('SELECT * FROM cms_pages WHERE id = ?').bind(id).first();
    return json({ ok: true, page: pageOut(row) }, { status: 201 }, cors);
}

export async function updatePage(request, env, cors, admin, pageId) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);

    const row = await env.DB.prepare('SELECT * FROM cms_pages WHERE id = ? OR slug = ?')
        .bind(pageId, pageId).first();
    if (!row) return error('Page not found', 404, cors);

    const sets = [];
    const vals = [];

    if ('body' in body) {
        const md = String(body.body || '');
        if (md.length > MAX_BODY_BYTES) return error('Markdown body is too large (max 512 KB)', 413, cors);
        sets.push('body = ?'); vals.push(md);
    }
    const map = {
        title: 'title', titleEn: 'title_en', titleFr: 'title_fr',
        description: 'description', navLabel: 'nav_label'
    };
    for (const [key, col] of Object.entries(map)) {
        if (key in body) { sets.push(`${col} = ?`); vals.push(str(body[key], 500)); }
    }
    if ('layout' in body && ['page', 'wide', 'bare'].includes(body.layout)) {
        sets.push('layout = ?'); vals.push(body.layout);
    }
    if ('navPosition' in body) { sets.push('nav_position = ?'); vals.push(Number(body.navPosition) || 0); }
    if ('status' in body && STATUSES.includes(body.status)) { sets.push('status = ?'); vals.push(body.status); }
    if ('noindex' in body) { sets.push('noindex = ?'); vals.push(body.noindex ? 1 : 0); }
    if ('slug' in body) {
        const slug = slugify(body.slug, row.slug);
        if (slug !== row.slug) {
            const clash = await env.DB.prepare('SELECT id FROM cms_pages WHERE slug = ? AND id != ?')
                .bind(slug, row.id).first();
            if (clash) return error(`The slug "${slug}" is already in use`, 409, cors);
            sets.push('slug = ?'); vals.push(slug);
        }
    }

    if (!sets.length) return error('Nothing to update', 400, cors);

    sets.push('updated_at = ?', 'updated_by = ?');
    vals.push(nowIso(), admin.id, row.id);

    await env.DB.prepare(`UPDATE cms_pages SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    await audit(env, admin, 'page.update', 'page', row.id, { fields: Object.keys(body) }, request);

    const fresh = await env.DB.prepare('SELECT * FROM cms_pages WHERE id = ?').bind(row.id).first();
    return json({ ok: true, page: pageOut(fresh) }, {}, cors);
}

export async function deletePage(request, env, cors, admin, pageId) {
    const row = await env.DB.prepare('SELECT id, slug FROM cms_pages WHERE id = ? OR slug = ?')
        .bind(pageId, pageId).first();
    if (!row) return error('Page not found', 404, cors);

    await env.DB.prepare('DELETE FROM cms_pages WHERE id = ?').bind(row.id).run();
    await audit(env, admin, 'page.delete', 'page', row.id, { slug: row.slug }, request);
    return json({ ok: true }, {}, cors);
}

/* ============================ PUBLIC READ ============================= */

/**
 * Public library JSON, shaped exactly like window.LIBRARY in
 * data/library.js so the same client code can consume either source.
 * Drafts are filtered out here, not in the client.
 */
export async function publicLibrary(request, env, cors) {
    const series = await env.DB.prepare(
        "SELECT * FROM cms_series WHERE status = 'published' ORDER BY position ASC"
    ).all();

    const out = [];
    for (const s of (series.results || [])) {
        const books = await env.DB.prepare(
            "SELECT * FROM cms_books WHERE series_id = ? AND status = 'published' ORDER BY number ASC"
        ).bind(s.id).all();

        const bookList = [];
        for (const b of (books.results || [])) {
            const chapters = await env.DB.prepare(
                `SELECT id, filename, slug, kind, chapter_index, position, title, title_en,
                        title_fr, summary, minutes, status
                 FROM cms_chapters WHERE book_id = ? AND status = 'published' ORDER BY position ASC`
            ).bind(b.id).all();

            bookList.push({
                id: `${s.slug}__${b.dir_name}`,
                slug: b.slug,
                seriesId: s.slug,
                number: b.number,
                code: `${s.code || ''}${b.number}`,
                title: b.title,
                titleEn: b.title_en,
                titleFr: b.title_fr,
                subtitle: b.subtitle,
                summary: b.summary,
                track: b.track,
                hours: b.hours,
                access: accessFor(s, b.number),
                status: 'available',
                source: 'cms',
                chapters: (chapters.results || []).map((c) => ({
                    id: c.slug, slug: c.slug, kind: c.kind, index: c.chapter_index,
                    order: c.position, title: c.title, titleEn: c.title_en, titleFr: c.title_fr,
                    summary: c.summary, minutes: c.minutes, status: 'available'
                }))
            });
        }

        out.push(Object.assign(seriesOut(s), { books: bookList }));
    }

    return json({
        generatedAt: new Date().toISOString(),
        version: '3.0',
        source: 'cms',
        series: out
    }, { headers: { 'Cache-Control': 'public, max-age=60' } }, cors);
}

/**
 * The access mode a given book number gets, from the series strategy
 * array. Index N of accessStrategy applies to book N; anything past
 * the end of the array inherits the last entry — which is how the
 * static builder behaves, and the two must not disagree.
 */
function accessFor(seriesRow, number) {
    let strategy = [];
    try { strategy = JSON.parse(seriesRow.access_strategy || '[]'); } catch (_) { }
    if (!strategy.length) return { mode: 'free' };
    return strategy[Math.min(Math.max(number, 1) - 1, strategy.length - 1)];
}

/** Rendered HTML for one published chapter. */
export async function publicChapter(request, env, cors, seriesSlug, bookDir, chapterSlug) {
    const row = await env.DB.prepare(
        `SELECT c.*, b.dir_name, s.slug AS series_slug, s.direction
         FROM cms_chapters c
         JOIN cms_books b ON b.id = c.book_id
         JOIN cms_series s ON s.id = b.series_id
         WHERE s.slug = ? AND b.dir_name = ? AND (c.slug = ? OR c.filename = ?)
           AND c.status = 'published' AND b.status = 'published' AND s.status = 'published'`
    ).bind(seriesSlug, bookDir, chapterSlug, chapterSlug).first();

    if (!row) return error('Chapter not found', 404, cors);

    return json({
        chapter: {
            id: row.id, slug: row.slug, kind: row.kind, index: row.chapter_index,
            title: row.title, titleEn: row.title_en, titleFr: row.title_fr,
            summary: row.summary, minutes: row.minutes, words: row.words,
            direction: row.direction,
            html: markdownToHtml(row.body || ''),
            markdown: row.body || ''
        }
    }, { headers: { 'Cache-Control': 'public, max-age=60' } }, cors);
}

/** Rendered HTML for one published page. */
export async function publicPage(request, env, cors, slug) {
    const row = await env.DB.prepare(
        "SELECT * FROM cms_pages WHERE slug = ? AND status = 'published'"
    ).bind(slug).first();
    if (!row) return error('Page not found', 404, cors);

    return json({
        page: {
            slug: row.slug, title: row.title, titleEn: row.title_en, titleFr: row.title_fr,
            description: row.description, layout: row.layout, noindex: Boolean(row.noindex),
            html: markdownToHtml(row.body || ''),
            updatedAt: row.updated_at
        }
    }, { headers: { 'Cache-Control': 'public, max-age=60' } }, cors);
}

/** Published pages flagged for the navigation bar. */
export async function publicNav(request, env, cors) {
    const res = await env.DB.prepare(
        `SELECT slug, title, nav_label, nav_position FROM cms_pages
         WHERE status = 'published' AND nav_label IS NOT NULL AND nav_label != ''
         ORDER BY nav_position ASC`
    ).all();
    return json({
        nav: (res.results || []).map((p) => ({
            slug: p.slug, label: p.nav_label || p.title, position: p.nav_position
        }))
    }, { headers: { 'Cache-Control': 'public, max-age=300' } }, cors);
}

/* ================================ EXPORT ============================== */

/**
 * Export the whole CMS as the file tree the static builder expects.
 *
 * Returned as JSON `{ files: { "<path>": "<contents>" } }` rather than
 * a real archive: Workers have no zip/tar primitive, and the consumer
 * (tools/pull-content.mjs) has a filesystem anyway. Round-tripping
 * through here is what lets CMS content re-enter the static build.
 */
export async function exportContent(request, env, cors) {
    const files = {};

    const series = await env.DB.prepare('SELECT * FROM cms_series ORDER BY position ASC').all();

    for (const s of (series.results || [])) {
        const books = await env.DB.prepare(
            'SELECT * FROM cms_books WHERE series_id = ? ORDER BY number ASC'
        ).bind(s.id).all();

        const bookMap = {};
        for (const b of (books.results || [])) {
            bookMap[b.dir_name] = {
                number: b.number,
                titleEn: b.title_en,
                titleFr: b.title_fr,
                track: b.track,
                hours: b.hours
            };

            const chapters = await env.DB.prepare(
                'SELECT * FROM cms_chapters WHERE book_id = ? ORDER BY position ASC'
            ).bind(b.id).all();

            for (const c of (chapters.results || [])) {
                // Front matter first so the builder's parseFrontMatter picks
                // up the metadata the filename alone cannot carry.
                const fm = ['---'];
                if (c.title) fm.push(`title: ${c.title}`);
                if (c.title_en) fm.push(`titleEn: ${c.title_en}`);
                if (c.title_fr) fm.push(`titleFr: ${c.title_fr}`);
                fm.push(`kind: ${c.kind}`);
                if (c.chapter_index) fm.push(`index: ${c.chapter_index}`);
                fm.push(`order: ${c.position}`);
                if (c.slug) fm.push(`slug: ${c.slug}`);
                if (c.summary) fm.push(`summary: ${String(c.summary).replace(/\n/g, ' ')}`);
                fm.push('---', '');

                files[`content/${s.slug}/${b.dir_name}/${c.filename}`] = fm.join('\n') + (c.body || '');
            }
        }

        let strategy = [];
        try { strategy = JSON.parse(s.access_strategy || '[]'); } catch (_) { }

        files[`content/${s.slug}/series.json`] = JSON.stringify({
            id: s.slug, slug: s.slug, code: s.code,
            title: s.title, titleEn: s.title_en, titleFr: s.title_fr,
            subtitle: s.subtitle, subtitleEn: s.subtitle_en, subtitleFr: s.subtitle_fr,
            language: s.language, direction: s.direction,
            publisher: s.publisher, verified: s.verified,
            accessStrategy: strategy,
            books: bookMap
        }, null, 2) + '\n';
    }

    const pages = await env.DB.prepare('SELECT * FROM cms_pages ORDER BY nav_position ASC').all();
    for (const p of (pages.results || [])) {
        const fm = ['---', `title: ${p.title}`];
        if (p.title_en) fm.push(`titleEn: ${p.title_en}`);
        if (p.title_fr) fm.push(`titleFr: ${p.title_fr}`);
        if (p.description) fm.push(`description: ${String(p.description).replace(/\n/g, ' ')}`);
        fm.push(`layout: ${p.layout}`, `status: ${p.status}`);
        if (p.nav_label) fm.push(`navLabel: ${p.nav_label}`, `navPosition: ${p.nav_position}`);
        if (p.noindex) fm.push('noindex: true');
        fm.push('---', '');
        files[`content/pages/${p.slug}.md`] = fm.join('\n') + (p.body || '');
    }

    return json({
        exportedAt: new Date().toISOString(),
        fileCount: Object.keys(files).length,
        files
    }, { headers: { 'Content-Disposition': 'attachment; filename="metax-content.json"' } }, cors);
}

/**
 * Import a file tree back into the CMS (the inverse of exportContent).
 *
 * This is how the three books that already live in content/ get into
 * D1 in the first place — otherwise the CMS would start empty while
 * the site shows books nobody can edit.
 */
export async function importContent(request, env, cors, admin) {
    const body = await readJson(request);
    if (!body || !body.files || typeof body.files !== 'object') {
        return error('Expected { files: { path: contents } }', 400, cors);
    }

    const overwrite = body.overwrite === true;
    const report = { series: 0, books: 0, chapters: 0, pages: 0, skipped: 0 };

    // series.json first: chapters need their book, books need their series.
    const paths = Object.keys(body.files).sort((a, b) => {
        const aMeta = a.endsWith('series.json') ? 0 : 1;
        const bMeta = b.endsWith('series.json') ? 0 : 1;
        return aMeta - bMeta || a.localeCompare(b);
    });

    const seriesIds = {};

    for (const p of paths) {
        const contents = String(body.files[p] || '');

        const meta = p.match(/^content\/([^/]+)\/series\.json$/);
        if (meta) {
            const id = await upsertSeries(env, meta[1], contents, admin, overwrite, report);
            if (id) seriesIds[meta[1]] = id;
            continue;
        }

        const page = p.match(/^content\/pages\/([^/]+)\.md$/);
        if (page) {
            await upsertPage(env, page[1], contents, admin, overwrite, report);
            continue;
        }

        const ch = p.match(/^content\/([^/]+)\/(book-\d+)\/(.+\.md)$/);
        if (ch) {
            const [, seriesSlug, dirName, filename] = ch;
            let sid = seriesIds[seriesSlug];
            if (!sid) {
                const row = await env.DB.prepare('SELECT id FROM cms_series WHERE slug = ?')
                    .bind(seriesSlug).first();
                if (!row) { report.skipped++; continue; }
                sid = seriesIds[seriesSlug] = row.id;
            }
            await upsertChapter(env, sid, dirName, filename, contents, admin, overwrite, report);
            continue;
        }

        report.skipped++;
    }

    await audit(env, admin, 'content.import', 'content', null, report, request);
    return json({ ok: true, imported: report }, {}, cors);
}

async function upsertSeries(env, slug, contents, admin, overwrite, report) {
    let meta;
    try { meta = JSON.parse(contents); } catch (_) { report.skipped++; return null; }

    const existing = await env.DB.prepare('SELECT id FROM cms_series WHERE slug = ?').bind(slug).first();
    if (existing && !overwrite) return existing.id;

    const id = existing ? existing.id : randomId(8);
    const strategy = JSON.stringify(meta.accessStrategy || [{ mode: 'free' }]);

    if (existing) {
        await env.DB.prepare(
            `UPDATE cms_series SET code=?, title=?, title_en=?, title_fr=?, subtitle=?,
                    subtitle_en=?, subtitle_fr=?, language=?, direction=?, publisher=?,
                    verified=?, access_strategy=?, updated_at=?, updated_by=? WHERE id=?`
        ).bind(
            meta.code || null, meta.title || slug, meta.titleEn || null, meta.titleFr || null,
            meta.subtitle || null, meta.subtitleEn || null, meta.subtitleFr || null,
            meta.language || 'ar', meta.direction || 'rtl', meta.publisher || null,
            meta.verified || null, strategy, nowIso(), admin.id, id
        ).run();
    } else {
        await env.DB.prepare(
            `INSERT INTO cms_series (id, slug, code, title, title_en, title_fr, subtitle,
                    subtitle_en, subtitle_fr, language, direction, publisher, verified,
                    access_strategy, status, created_by, updated_by)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'published',?,?)`
        ).bind(
            id, slug, meta.code || null, meta.title || slug, meta.titleEn || null, meta.titleFr || null,
            meta.subtitle || null, meta.subtitleEn || null, meta.subtitleFr || null,
            meta.language || 'ar', meta.direction || 'rtl', meta.publisher || null,
            meta.verified || null, strategy, admin.id, admin.id
        ).run();
        report.series++;
    }

    // The books map inside series.json carries the per-book metadata.
    for (const [dirName, info] of Object.entries(meta.books || {})) {
        const has = await env.DB.prepare('SELECT id FROM cms_books WHERE series_id = ? AND dir_name = ?')
            .bind(id, dirName).first();
        if (has && !overwrite) continue;

        if (has) {
            await env.DB.prepare(
                `UPDATE cms_books SET number=?, title_en=?, title_fr=?, track=?, hours=?,
                        updated_at=?, updated_by=? WHERE id=?`
            ).bind(info.number || 1, info.titleEn || null, info.titleFr || null,
                info.track || null, info.hours || 0, nowIso(), admin.id, has.id).run();
        } else {
            await env.DB.prepare(
                `INSERT INTO cms_books (id, series_id, dir_name, number, slug, title_en, title_fr,
                        track, hours, status, created_by, updated_by)
                 VALUES (?,?,?,?,?,?,?,?,?,'published',?,?)`
            ).bind(randomId(8), id, dirName, info.number || 1, `${slug}-${dirName}`,
                info.titleEn || null, info.titleFr || null, info.track || null,
                info.hours || 0, admin.id, admin.id).run();
            report.books++;
        }
    }

    return id;
}

async function upsertChapter(env, seriesId, dirName, filename, contents, admin, overwrite, report) {
    const book = await env.DB.prepare('SELECT id FROM cms_books WHERE series_id = ? AND dir_name = ?')
        .bind(seriesId, dirName).first();
    if (!book) { report.skipped++; return; }

    const { meta, body } = parseFrontMatter(contents);
    const inferred = inferFromName(filename);
    const title = meta.title || firstHeading(body) || filename.replace(/\.md$/, '');

    const existing = await env.DB.prepare('SELECT id FROM cms_chapters WHERE book_id = ? AND filename = ?')
        .bind(book.id, filename).first();
    if (existing && !overwrite) { report.skipped++; return; }

    const kind = meta.kind || inferred.kind;
    const index = meta.index ? Number(meta.index) : inferred.index;
    const position = meta.order ? Number(meta.order) : inferred.order;

    if (existing) {
        await env.DB.prepare(
            `UPDATE cms_chapters SET kind=?, chapter_index=?, position=?, title=?, title_en=?,
                    title_fr=?, summary=?, body=?, words=?, minutes=?, updated_at=?, updated_by=?
             WHERE id=?`
        ).bind(kind, index, position, title, meta.titleEn || null, meta.titleFr || null,
            meta.summary || null, body, countWords(body), readMinutes(body),
            nowIso(), admin.id, existing.id).run();
    } else {
        await env.DB.prepare(
            `INSERT INTO cms_chapters (id, book_id, filename, slug, kind, chapter_index, position,
                    title, title_en, title_fr, summary, body, words, minutes, status,
                    created_by, updated_by)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'published',?,?)`
        ).bind(randomId(8), book.id, filename, slugify(meta.slug || title, kind),
            kind, index, position, title, meta.titleEn || null, meta.titleFr || null,
            meta.summary || null, body, countWords(body), readMinutes(body),
            admin.id, admin.id).run();
        report.chapters++;
    }
}

async function upsertPage(env, slug, contents, admin, overwrite, report) {
    const { meta, body } = parseFrontMatter(contents);
    const existing = await env.DB.prepare('SELECT id FROM cms_pages WHERE slug = ?').bind(slug).first();
    if (existing && !overwrite) { report.skipped++; return; }

    const title = meta.title || firstHeading(body) || slug;

    if (existing) {
        await env.DB.prepare(
            `UPDATE cms_pages SET title=?, title_en=?, title_fr=?, description=?, body=?,
                    layout=?, nav_label=?, nav_position=?, updated_at=?, updated_by=? WHERE id=?`
        ).bind(title, meta.titleEn || null, meta.titleFr || null, meta.description || null,
            body, meta.layout || 'page', meta.navLabel || null, Number(meta.navPosition) || 0,
            nowIso(), admin.id, existing.id).run();
    } else {
        await env.DB.prepare(
            `INSERT INTO cms_pages (id, slug, title, title_en, title_fr, description, body,
                    layout, nav_label, nav_position, status, noindex, created_by, updated_by)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(randomId(8), slug, title, meta.titleEn || null, meta.titleFr || null,
            meta.description || null, body, meta.layout || 'page', meta.navLabel || null,
            Number(meta.navPosition) || 0, meta.status === 'published' ? 'published' : 'draft',
            meta.noindex === 'true' ? 1 : 0, admin.id, admin.id).run();
        report.pages++;
    }
}

/* --------------------------- parsing helpers -------------------------- */

/** Same minimal front-matter dialect as tools/build-books.mjs. */
export function parseFrontMatter(src) {
    const m = String(src || '').match(/^---\n([\s\S]*?)\n---\n?/);
    if (!m) return { meta: {}, body: String(src || '') };
    const meta = {};
    m[1].split('\n').forEach((line) => {
        const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
        if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    });
    return { meta, body: String(src).slice(m[0].length) };
}

/** Derive kind/index/order from the NN-name.md convention. */
export function inferFromName(filename) {
    const base = String(filename).replace(/\.md$/i, '');
    const m = base.match(/^(\d+)-(.*)$/);
    const order = m ? parseInt(m[1], 10) : 50;
    const rest = m ? m[2] : base;

    if (/^cover/i.test(rest)) return { kind: 'cover', index: null, order };
    if (/^toc|fihris/i.test(rest)) return { kind: 'toc', index: null, order };
    if (/^intro|muqaddima/i.test(rest)) return { kind: 'intro', index: null, order };
    if (/^appendix/i.test(rest)) return { kind: 'appendix', index: null, order };
    if (/^outro|conclusion/i.test(rest)) return { kind: 'outro', index: null, order };

    const ch = rest.match(/chapter[-_]?(\d+)/i);
    return { kind: 'chapter', index: ch ? parseInt(ch[1], 10) : null, order };
}

export function firstHeading(md) {
    const m = String(md || '').match(/^#{1,3}\s+(.+)$/m);
    return m ? m[1].trim() : null;
}

async function touchBook(env, bookId, adminId) {
    try {
        await env.DB.prepare('UPDATE cms_books SET updated_at = ?, updated_by = ? WHERE id = ?')
            .bind(nowIso(), adminId, bookId).run();
    } catch (_) { /* cosmetic only */ }
}

/* ------------------------------ shaping ------------------------------- */

function seriesOut(r) {
    let strategy = [];
    try { strategy = JSON.parse(r.access_strategy || '[]'); } catch (_) { }
    return {
        id: r.id, slug: r.slug, code: r.code,
        title: r.title, titleEn: r.title_en, titleFr: r.title_fr,
        subtitle: r.subtitle, subtitleEn: r.subtitle_en, subtitleFr: r.subtitle_fr,
        language: r.language, direction: r.direction,
        publisher: r.publisher, verified: r.verified,
        accessStrategy: strategy,
        status: r.status, position: r.position,
        createdAt: r.created_at, updatedAt: r.updated_at
    };
}

function bookOut(r) {
    return {
        id: r.id, seriesId: r.series_id, dirName: r.dir_name, number: r.number,
        slug: r.slug, title: r.title, titleEn: r.title_en, titleFr: r.title_fr,
        subtitle: r.subtitle, summary: r.summary, track: r.track, hours: r.hours,
        status: r.status, createdAt: r.created_at, updatedAt: r.updated_at
    };
}

function chapterSummaryOut(r) {
    return {
        id: r.id, bookId: r.book_id, filename: r.filename, slug: r.slug,
        kind: r.kind, index: r.chapter_index, position: r.position,
        title: r.title, status: r.status, words: r.words, minutes: r.minutes,
        updatedAt: r.updated_at
    };
}

function chapterOut(r) {
    return Object.assign(chapterSummaryOut(r), {
        titleEn: r.title_en, titleFr: r.title_fr, summary: r.summary,
        body: r.body, createdAt: r.created_at
    });
}

function pageSummaryOut(r) {
    return {
        id: r.id, slug: r.slug, title: r.title, titleEn: r.title_en, titleFr: r.title_fr,
        description: r.description, layout: r.layout, navLabel: r.nav_label,
        navPosition: r.nav_position, status: r.status, noindex: Boolean(r.noindex),
        updatedAt: r.updated_at
    };
}

function pageOut(r) {
    return Object.assign(pageSummaryOut(r), { body: r.body, createdAt: r.created_at });
}

/* ------------------------------ dashboard ----------------------------- */

export async function dashboardStats(request, env, cors) {
    const [series, books, chapters, pages, words, recent] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS n, SUM(status='published') AS pub FROM cms_series").first(),
        env.DB.prepare("SELECT COUNT(*) AS n, SUM(status='published') AS pub FROM cms_books").first(),
        env.DB.prepare("SELECT COUNT(*) AS n, SUM(status='published') AS pub FROM cms_chapters").first(),
        env.DB.prepare("SELECT COUNT(*) AS n, SUM(status='published') AS pub FROM cms_pages").first(),
        env.DB.prepare('SELECT SUM(words) AS n FROM cms_chapters').first(),
        env.DB.prepare(
            `SELECT action, actor_name, entity, created_at FROM cms_audit
             ORDER BY created_at DESC LIMIT 10`
        ).all()
    ]);

    return json({
        stats: {
            series: { total: series.n || 0, published: series.pub || 0 },
            books: { total: books.n || 0, published: books.pub || 0 },
            chapters: { total: chapters.n || 0, published: chapters.pub || 0 },
            pages: { total: pages.n || 0, published: pages.pub || 0 },
            words: words.n || 0
        },
        recent: (recent.results || []).map((r) => ({
            action: r.action, actor: r.actor_name, entity: r.entity, at: r.created_at
        }))
    }, {}, cors);
}

/** Server-side Markdown preview, so the editor matches production exactly. */
export async function previewMarkdown(request, env, cors) {
    const body = await readJson(request);
    if (!body) return error('Invalid JSON body', 400, cors);
    const md = String(body.markdown || body.body || '');
    if (md.length > MAX_BODY_BYTES) return error('Markdown body is too large (max 512 KB)', 413, cors);
    return json({
        html: markdownToHtml(md),
        words: countWords(md),
        minutes: readMinutes(md)
    }, {}, cors);
}
