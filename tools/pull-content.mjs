#!/usr/bin/env node
/* ===================================================================
   tools/pull-content.mjs — CMS (D1) → content/ on disk
   -------------------------------------------------------------------
   Closes the loop between the two halves of the system.

       Content Studio ──▶ D1 ──▶ [this script] ──▶ content/
                                                      │
                                      tools/build-books.mjs
                                                      │
                                         books/*.html + data/library.js

   The Worker cannot run the Node builder, so it exposes the whole CMS
   as a file tree at /api/admin/export and this script writes that tree
   to disk. Run build-books.mjs afterwards and commit; Pages redeploys.

   Usage
   -----
     node tools/pull-content.mjs --token <admin token>
     node tools/pull-content.mjs --api https://api.metax.academy --token …
     node tools/pull-content.mjs --from export.json     # offline, no API
     node tools/pull-content.mjs --token … --dry-run
     node tools/pull-content.mjs --token … --prune

   Getting a token
   ---------------
   Sign in to the studio, open the browser console and run:
       sessionStorage.getItem('omega_admin_token')
   Or set ADMIN_TOKEN in the environment instead of passing --token.
   =================================================================== */

import { readFile, writeFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/* ------------------------------ arguments ----------------------------- */

function parseArgs(argv) {
    const args = {
        api: process.env.METAX_API || 'https://api.metax.academy',
        token: process.env.ADMIN_TOKEN || '',
        from: null,
        dryRun: false,
        prune: false,
        help: false
    };

    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--api')          args.api = argv[++i];
        else if (a === '--token')   args.token = argv[++i];
        else if (a === '--from')    args.from = argv[++i];
        else if (a === '--dry-run') args.dryRun = true;
        else if (a === '--prune')   args.prune = true;
        else if (a === '--help' || a === '-h') args.help = true;
        else {
            console.error(`Unknown argument: ${a}`);
            args.help = true;
        }
    }
    return args;
}

const HELP = `
pull-content.mjs — write the CMS content tree to content/

  --api <url>     API origin            (default $METAX_API or https://api.metax.academy)
  --token <jwt>   admin bearer token    (default $ADMIN_TOKEN)
  --from <file>   read a saved export instead of calling the API
  --dry-run       report what would change, write nothing
  --prune         delete local files the export no longer contains
  --help          this text

Typical run:
  node tools/pull-content.mjs --token "$ADMIN_TOKEN"
  node tools/build-books.mjs
  git add content data books && git commit -m "content: sync from studio"
`;

/* ------------------------------- fetching ----------------------------- */

async function fetchExport(api, token) {
    if (!token) {
        throw new Error(
            'No admin token. Pass --token, or set ADMIN_TOKEN.\n' +
            "  In the studio's browser console: sessionStorage.getItem('omega_admin_token')"
        );
    }

    const url = api.replace(/\/+$/, '') + '/api/admin/export';
    process.stdout.write(`▸ GET ${url}\n`);

    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });

    if (res.status === 401) throw new Error('401 — the token is invalid or has expired.');
    if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        if (body.code === 'must_change_password') {
            throw new Error('403 — this account must change its password before it can export.');
        }
        throw new Error(`403 — ${body.error || 'forbidden'}`);
    }
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

    return res.json();
}

/* -------------------------------- writing ----------------------------- */

/** Refuse anything that escapes content/ — an export is remote input. */
function safeTarget(relPath) {
    if (!relPath.startsWith('content/')) return null;
    if (relPath.includes('..')) return null;

    const abs = path.resolve(ROOT, relPath);
    const base = path.resolve(ROOT, 'content');
    if (abs !== base && !abs.startsWith(base + path.sep)) return null;
    return abs;
}

async function writeTree(files, opts) {
    const report = { written: 0, unchanged: 0, created: 0, rejected: 0, bytes: 0 };
    const seen = new Set();

    for (const [relPath, contents] of Object.entries(files)) {
        const abs = safeTarget(relPath);
        if (!abs) {
            console.warn(`  ! rejected path outside content/: ${relPath}`);
            report.rejected++;
            continue;
        }
        seen.add(abs);

        const body = String(contents);
        const existed = existsSync(abs);

        // Skip identical files so the git diff shows only real edits.
        if (existed) {
            const current = await readFile(abs, 'utf8');
            if (current === body) { report.unchanged++; continue; }
        }

        if (!opts.dryRun) {
            await mkdir(path.dirname(abs), { recursive: true });
            await writeFile(abs, body, 'utf8');
        }

        report.bytes += Buffer.byteLength(body);
        if (existed) { report.written++; console.log(`  ~ ${relPath}`); }
        else { report.created++; console.log(`  + ${relPath}`); }
    }

    if (opts.prune) report.pruned = await prune(seen, opts);
    return report;
}

/**
 * Remove local .md / series.json files the export no longer lists.
 *
 * Opt-in, because a token scoped to a half-populated CMS would
 * otherwise silently wipe content that only exists on disk.
 */
async function prune(seen, opts) {
    const base = path.resolve(ROOT, 'content');
    if (!existsSync(base)) return 0;

    let removed = 0;
    async function walk(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) { await walk(abs); continue; }
            if (!/\.(md|json)$/i.test(entry.name)) continue;
            if (seen.has(abs)) continue;

            console.log(`  - ${path.relative(ROOT, abs)}`);
            if (!opts.dryRun) await rm(abs);
            removed++;
        }
    }
    await walk(base);
    return removed;
}

/* --------------------------------- main ------------------------------- */

async function main() {
    const args = parseArgs(process.argv);
    if (args.help) { console.log(HELP); process.exit(0); }

    let payload;
    if (args.from) {
        const abs = path.resolve(process.cwd(), args.from);
        if (!existsSync(abs)) { console.error(`No such file: ${abs}`); process.exit(1); }
        console.log(`▸ reading ${args.from}`);
        payload = JSON.parse(await readFile(abs, 'utf8'));
    } else {
        payload = await fetchExport(args.api, args.token);
    }

    const files = payload.files || payload;
    if (!files || typeof files !== 'object') {
        console.error('The export contained no "files" object.');
        process.exit(1);
    }

    const count = Object.keys(files).length;
    console.log(`▸ ${count} file(s) in the export${args.dryRun ? '  (dry run)' : ''}\n`);

    const report = await writeTree(files, args);

    console.log(`
─────────────────────────────────────────
  created    ${report.created}
  updated    ${report.written}
  unchanged  ${report.unchanged}${report.rejected ? `\n  rejected   ${report.rejected}` : ''}${
      report.pruned !== undefined ? `\n  pruned     ${report.pruned}` : ''}
  bytes      ${report.bytes.toLocaleString()}
─────────────────────────────────────────`);

    if (args.dryRun) {
        console.log('\nDry run — nothing was written.');
        return;
    }

    if (report.created || report.written || report.pruned) {
        console.log(`
Next:
  node tools/build-books.mjs
  git add content data books && git commit -m "content: sync from studio"
  git push`);
    } else {
        console.log('\nAlready up to date.');
    }
}

main().catch((err) => {
    console.error(`\n✗ ${err.message}`);
    process.exit(1);
});
