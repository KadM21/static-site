#!/usr/bin/env node
/* ===================================================================
   Meta-Ω Library builder
   -------------------------------------------------------------------
   Scans   content/<series>/<book-NN>/*.md
   Emits   books/<series>__<book-NN>.html   (one file per book, each
                                             chapter is a <section>)
           data/library.js                  (window.LIBRARY metadata)

   Conventions
   -----------
   * One markdown file = one chapter (a "part" of the book).
   * File names drive order + kind:  NN-kind-or-slug.md
       00-cover.md      → kind: cover
       10-toc.md        → kind: toc      (also mined for chapter titles)
       20-intro.md      → kind: intro
       30-chapter-01.md → kind: chapter, index 1
   * Optional YAML-ish front matter overrides anything inferred:
       ---
       title: ...
       titleEn: ...
       kind: chapter
       index: 3
       ---
   * Chapters listed in the TOC but not yet delivered as .md become
     placeholder chapters with status "upcoming" — so next session you
     only need to drop the .md files in and re-run this script.

   Usage:  node tools/build-books.mjs
   =================================================================== */

import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { markdownToHtml, escapeHtml } from './md.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CONTENT_DIR = path.join(ROOT, 'content');
const BOOKS_DIR = path.join(ROOT, 'books');
const DATA_DIR = path.join(ROOT, 'data');

/* ----------------------------- helpers ----------------------------- */

const AR_ORDINALS = [
    'الْأَوَّل', 'الثَّانِي', 'الثَّالِث', 'الرَّابِع', 'الْخَامِس', 'السَّادِس',
    'السَّابِع', 'الثَّامِن', 'التَّاسِع', 'الْعَاشِر', 'الْحَادِيَ عَشَرَ', 'الثَّانِيَ عَشَرَ'
];

/** Strip Arabic diacritics + tatweel for slugs and matching. */
function stripArabicMarks(s) {
    return s.replace(/[\u064B-\u0652\u0670\u0640\u06D6-\u06ED]/g, '');
}

function slugify(text, fallback = 'part') {
    const base = stripArabicMarks(String(text))
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .trim()
        .replace(/\s+/g, '-')
        .toLowerCase();
    return base || fallback;
}

function parseFrontMatter(src) {
    const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
    if (!m) return { meta: {}, body: src };
    const meta = {};
    m[1].split('\n').forEach((line) => {
        const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
        if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    });
    return { meta, body: src.slice(m[0].length) };
}

/** Infer { kind, index, order, slug } from a filename like 30-chapter-01.md */
function inferFromName(file) {
    const name = file.replace(/\.md$/i, '');
    const orderMatch = name.match(/^(\d+)[-_]?/);
    const order = orderMatch ? parseInt(orderMatch[1], 10) : 999;
    const rest = name.replace(/^\d+[-_]?/, '') || name;

    let kind = 'chapter';
    let index = null;

    if (/^cover$/i.test(rest)) kind = 'cover';
    else if (/^(toc|index|fihris)$/i.test(rest)) kind = 'toc';
    else if (/^(intro|introduction|preface|muqaddima)$/i.test(rest)) kind = 'intro';
    else if (/^(outro|conclusion|khatima|afterword)$/i.test(rest)) kind = 'outro';
    else if (/^appendix/i.test(rest)) kind = 'appendix';

    const chNum = rest.match(/(?:chapter|ch|fasl)[-_]?(\d+)/i);
    if (chNum) {
        kind = 'chapter';
        index = parseInt(chNum[1], 10);
    }

    return { kind, index, order, slug: slugify(rest, kind) };
}

/** First heading text of a markdown body (used as the chapter title). */
function firstHeading(headings) {
    if (!headings.length) return null;
    // Prefer the deepest-but-first meaningful heading: books start with # ... # ... ## ...
    return headings[0].text;
}

/** Mine "### الْفَصْلُ ...: title" entries out of a TOC markdown body. */
function mineTocChapters(md) {
    const found = [];
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
        const h = lines[i].match(/^###\s+(.*)$/);
        if (!h) continue;
        const heading = h[1].trim();
        const bare = stripArabicMarks(heading);
        if (!/الفصل/.test(bare)) continue;

        // Description = following non-empty, non-heading lines
        const desc = [];
        let j = i + 1;
        while (j < lines.length && lines[j].trim() && !/^#/.test(lines[j])) desc.push(lines[j].trim()), j++;

        // Resolve the chapter number from its Arabic ordinal.
        // Iterate high → low so "الثاني عشر" (12) wins over "الثاني" (2).
        let index = found.length + 1;
        for (let k = AR_ORDINALS.length - 1; k >= 0; k--) {
            const ord = stripArabicMarks(AR_ORDINALS[k]).replace(/\s+/g, ' ');
            if (bare.replace(/\s+/g, ' ').includes(`الفصل ${ord}`)) {
                index = k + 1;
                break;
            }
        }

        // Title after the colon, if present
        const colon = heading.indexOf(':');
        const title = colon >= 0 ? heading.slice(colon + 1).trim() : heading;

        found.push({ index, heading, title, summary: desc.join(' ') });
    }
    return found.sort((a, b) => a.index - b.index);
}

function estimateReadMinutes(text) {
    const words = stripArabicMarks(text).split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 180));
}

/* ------------------------------ build ------------------------------ */

async function buildBook(seriesMeta, seriesDir, bookDirName) {
    const bookDir = path.join(seriesDir, bookDirName);
    const files = (await readdir(bookDir)).filter((f) => /\.md$/i.test(f)).sort();
    if (!files.length) return null;

    const bookCfg = (seriesMeta.books && seriesMeta.books[bookDirName]) || {};
    const bookNumber = bookCfg.number || parseInt(bookDirName.replace(/\D/g, ''), 10) || 1;

    const parts = [];
    let tocChapters = [];
    let coverTitle = null;
    let coverSubtitle = null;
    let coverSummary = null;

    for (const file of files) {
        const src = await readFile(path.join(bookDir, file), 'utf8');
        const { meta, body } = parseFrontMatter(src);
        const inferred = inferFromName(file);
        const { html, headings } = markdownToHtml(body);

        const kind = meta.kind || inferred.kind;
        const index = meta.index ? parseInt(meta.index, 10) : inferred.index;

        if (kind === 'toc') tocChapters = mineTocChapters(body);

        // Titles
        let title = meta.title || null;
        if (!title) {
            if (kind === 'cover') {
                // Cover: use the most specific of the leading H1s (the book title line)
                const h1s = headings.filter((h) => h.level === 1);
                title = h1s.length >= 3 ? h1s[2].text : firstHeading(headings) || bookDirName;
                coverTitle = title;
                coverSubtitle = (headings.find((h) => h.level === 2) || {}).text || null;
            } else {
                title = firstHeading(headings) || `${kind} ${index || ''}`.trim();
            }
        }
        if (kind === 'cover') {
            coverTitle = coverTitle || title;
            const firstPara = body.match(/\n\n([^\n#>-][^\n]{40,})/);
            coverSummary = firstPara ? firstPara[1].replace(/\*\*/g, '').trim() : null;
        }

        const id =
            meta.id ||
            (kind === 'chapter' && index
                ? `ch-${String(index).padStart(2, '0')}`
                : kind === 'cover'
                  ? 'cover'
                  : kind === 'toc'
                    ? 'toc'
                    : `${kind}${index ? '-' + index : ''}`);

        parts.push({
            id,
            slug: meta.slug || (kind === 'chapter' && index ? `chapter-${index}` : inferred.slug),
            kind,
            index,
            order: meta.order ? parseInt(meta.order, 10) : inferred.order,
            title,
            titleEn: meta.titleEn || null,
            titleFr: meta.titleFr || null,
            summary: meta.summary || null,
            minutes: estimateReadMinutes(body),
            status: 'available',
            source: `content/${path.basename(seriesDir)}/${bookDirName}/${file}`,
            html,
            headings: headings.filter((h) => h.level >= 2 && h.level <= 3)
        });
    }

    parts.sort((a, b) => a.order - b.order || (a.index || 0) - (b.index || 0));

    // Merge TOC-declared chapters that have no markdown yet → upcoming placeholders
    const haveChapter = new Set(parts.filter((p) => p.kind === 'chapter').map((p) => p.index));
    const upcoming = tocChapters
        .filter((c) => !haveChapter.has(c.index))
        .map((c) => ({
            id: `ch-${String(c.index).padStart(2, '0')}`,
            slug: `chapter-${c.index}`,
            kind: 'chapter',
            index: c.index,
            order: 100 + c.index,
            title: c.title,
            titleEn: null,
            titleFr: null,
            summary: c.summary || null,
            minutes: estimateReadMinutes(c.summary || ''),
            status: 'upcoming',
            source: null,
            html: null,
            headings: []
        }));

    const all = [...parts, ...upcoming].sort(
        (a, b) => a.order - b.order || (a.index || 0) - (b.index || 0)
    );

    /* ---------- emit the book HTML ---------- */
    const kindLabel = {
        cover: 'الْغِلَاف',
        toc: 'الْفِهْرِس',
        intro: 'الْمُقَدِّمَة',
        chapter: 'فَصْل',
        outro: 'الْخَاتِمَة',
        appendix: 'مُلْحَق'
    };

    const htmlParts = all
        .filter((p) => p.html)
        .map((p) => {
            const label = kindLabel[p.kind] || p.kind;
            const badge =
                p.kind === 'chapter' && p.index ? `${label} ${p.index}` : label;
            return [
                `    <section class="chapter" id="${p.id}" data-kind="${p.kind}"${
                    p.index ? ` data-index="${p.index}"` : ''
                }>`,
                `        <p class="chapter-eyebrow">${escapeHtml(badge)} · <span class="chapter-minutes">${p.minutes}</span> د</p>`,
                p.html
                    .split('\n')
                    .map((l) => (l ? '        ' + l : l))
                    .join('\n'),
                '    </section>'
            ].join('\n');
        })
        .join('\n\n');

    const bookTitle = bookCfg.title || coverTitle || `الْكِتَابُ ${bookNumber}`;
    const fileName = `${seriesMeta.slug}__${bookDirName}.html`;

    const doc = [
        '<!-- GENERATED by tools/build-books.mjs — do not edit by hand.',
        `     Source: content/${path.basename(seriesDir)}/${bookDirName}/*.md -->`,
        '<article dir="rtl" lang="ar" class="prose-omega">',
        htmlParts,
        '</article>',
        ''
    ].join('\n');

    await mkdir(BOOKS_DIR, { recursive: true });
    await writeFile(path.join(BOOKS_DIR, fileName), doc, 'utf8');

    /* ---------- metadata ---------- */
    const accessIdx = Math.min(bookNumber, seriesMeta.accessStrategy.length) - 1;
    const access = seriesMeta.accessStrategy[accessIdx] || seriesMeta.accessStrategy.at(-1);

    return {
        id: `${seriesMeta.slug}-${bookDirName}`,
        slug: `${bookDirName}`,
        seriesId: seriesMeta.slug,
        number: bookNumber,
        code: `${seriesMeta.code}${bookNumber}`,
        title: bookTitle,
        titleEn: bookCfg.titleEn || null,
        titleFr: bookCfg.titleFr || null,
        subtitle: coverSubtitle,
        summary: coverSummary,
        track: bookCfg.track || 'foundation',
        hours: bookCfg.hours || null,
        file: `books/${fileName}`,
        access: { ...access },
        status: all.some((p) => p.status === 'available') ? 'available' : 'upcoming',
        chapters: all.map(({ html, ...rest }) => rest)
    };
}

async function buildSeries(seriesDirName) {
    const seriesDir = path.join(CONTENT_DIR, seriesDirName);
    const metaPath = path.join(seriesDir, 'series.json');
    if (!existsSync(metaPath)) return null;
    const seriesMeta = JSON.parse(await readFile(metaPath, 'utf8'));

    const entries = await readdir(seriesDir, { withFileTypes: true });
    const bookDirs = entries
        .filter((e) => e.isDirectory() && /^book-\d+$/i.test(e.name))
        .map((e) => e.name)
        .sort();

    const books = [];
    for (const b of bookDirs) {
        const built = await buildBook(seriesMeta, seriesDir, b);
        if (built) books.push(built);
        else console.log(`  · ${b} — no markdown yet, skipped`);
    }

    return {
        id: seriesMeta.slug,
        code: seriesMeta.code,
        title: seriesMeta.title,
        titleEn: seriesMeta.titleEn || null,
        titleFr: seriesMeta.titleFr || null,
        subtitle: seriesMeta.subtitle || null,
        subtitleEn: seriesMeta.subtitleEn || null,
        subtitleFr: seriesMeta.subtitleFr || null,
        language: seriesMeta.language || 'ar',
        direction: seriesMeta.direction || 'rtl',
        publisher: seriesMeta.publisher || null,
        verified: seriesMeta.verified || null,
        accessStrategy: seriesMeta.accessStrategy,
        books: books.sort((a, b) => a.number - b.number)
    };
}

async function main() {
    if (!existsSync(CONTENT_DIR)) {
        console.error('No content/ directory found.');
        process.exit(1);
    }
    const entries = await readdir(CONTENT_DIR, { withFileTypes: true });
    const series = [];
    for (const e of entries) {
        if (!e.isDirectory()) continue;
        console.log(`▸ series: ${e.name}`);
        const s = await buildSeries(e.name);
        if (s) {
            series.push(s);
            s.books.forEach((b) =>
                console.log(
                    `  ✓ ${b.code} ${b.title} — ${b.chapters.filter((c) => c.status === 'available').length}/${
                        b.chapters.length
                    } parts ready → ${b.file}`
                )
            );
        }
    }

    const library = {
        generatedAt: new Date().toISOString(),
        version: '3.0',
        series
    };

    await mkdir(DATA_DIR, { recursive: true });
    const js = [
        '/* ===================================================================',
        '   GENERATED FILE — do not edit by hand.',
        '   Produced by:  node tools/build-books.mjs',
        '   Source:       content/<series>/<book-NN>/*.md + series.json',
        '   Consumed by:  js/library.js, js/reader.js, js/main.js',
        '   =================================================================== */',
        '',
        'window.LIBRARY = ' + JSON.stringify(library, null, 4) + ';',
        '',
        '/* -------- lookup helpers used across the app -------- */',
        'window.LIBRARY.getSeries = function (id) {',
        '    return window.LIBRARY.series.find((s) => s.id === id) || null;',
        '};',
        'window.LIBRARY.allBooks = function () {',
        '    return window.LIBRARY.series.flatMap((s) => s.books.map((b) => ({ ...b, series: s })));',
        '};',
        'window.LIBRARY.getBook = function (id) {',
        '    return window.LIBRARY.allBooks().find((b) => b.id === id || b.slug === id) || null;',
        '};',
        'window.LIBRARY.getChapter = function (bookId, chapterId) {',
        '    const b = window.LIBRARY.getBook(bookId);',
        '    if (!b) return null;',
        '    return b.chapters.find((c) => c.id === chapterId || c.slug === chapterId) || null;',
        '};',
        ''
    ].join('\n');

    await writeFile(path.join(DATA_DIR, 'library.js'), js, 'utf8');
    console.log(`\n✓ data/library.js written (${series.length} series)`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
