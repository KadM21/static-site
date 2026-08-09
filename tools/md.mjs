/* ===================================================================
   Minimal, dependency-free Markdown → HTML converter.
   Purpose-built for the Meta-Ω Arabic book sources:
     headings, paragraphs, hr, ul/ol, blockquote, fenced code,
     tables, bold / italic / inline-code / links.
   Arabic-safe: never rewrites text direction, never strips diacritics.
   =================================================================== */

const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ESCAPE_MAP[c]);
}

/** Inline formatting: code → links → bold → italic. */
export function inline(src) {
    let out = escapeHtml(src);

    // `code`
    out = out.replace(/`([^`]+)`/g, (_m, code) => `<code>${code}</code>`);
    // [text](href)
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text, href) => {
        const safe = /^(https?:|mailto:|#|\.|\/)/.test(href) ? href : '#';
        const ext = /^https?:/.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<a href="${safe}"${ext}>${text}</a>`;
    });
    // **bold**  /  __bold__
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    // *italic*  (avoid touching **)
    out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    return out;
}

function isTableDivider(line) {
    return /^\s*\|?[\s:-]*-[-\s:|]*\|?\s*$/.test(line) && line.includes('-');
}

function splitRow(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
}

/**
 * Convert Markdown to an HTML fragment.
 * @param {string} md
 * @returns {{ html: string, headings: Array<{level:number,text:string,id:string}> }}
 */
export function markdownToHtml(md) {
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    const headings = [];
    const idSeen = new Map();

    let i = 0;
    const listStack = []; // 'ul' | 'ol'

    const closeLists = (toDepth = 0) => {
        while (listStack.length > toDepth) out.push(`</${listStack.pop()}>`);
    };

    const slugify = (text) => {
        const base =
            text
                .replace(/<[^>]+>/g, '')
                .replace(/[^\p{L}\p{N}\s-]/gu, '')
                .trim()
                .replace(/\s+/g, '-')
                .toLowerCase() || 'section';
        const n = (idSeen.get(base) || 0) + 1;
        idSeen.set(base, n);
        return n === 1 ? base : `${base}-${n}`;
    };

    while (i < lines.length) {
        const raw = lines[i];
        const line = raw.trimEnd();

        // ---- blank
        if (!line.trim()) {
            closeLists();
            i++;
            continue;
        }

        // ---- fenced code
        const fence = line.match(/^\s*```+\s*([\w-]*)\s*$/);
        if (fence) {
            closeLists();
            const lang = fence[1] || '';
            const buf = [];
            i++;
            while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) buf.push(lines[i++]);
            i++; // closing fence
            out.push(
                `<pre dir="ltr"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(
                    buf.join('\n')
                )}</code></pre>`
            );
            continue;
        }

        // ---- horizontal rule
        if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
            closeLists();
            out.push('<hr>');
            i++;
            continue;
        }

        // ---- heading
        const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
        if (h) {
            closeLists();
            const level = h[1].length;
            const text = h[2].replace(/\s+#+\s*$/, '').trim();
            const id = slugify(text);
            headings.push({ level, text, id });
            out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
            i++;
            continue;
        }

        // ---- blockquote (consecutive)
        if (/^\s*>\s?/.test(line)) {
            closeLists();
            const buf = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
                buf.push(lines[i].replace(/^\s*>\s?/, ''));
                i++;
            }
            const innerFragment = markdownToHtml(buf.join('\n')).html;
            out.push(`<blockquote>${innerFragment}</blockquote>`);
            continue;
        }

        // ---- table
        if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
            closeLists();
            const head = splitRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
                rows.push(splitRow(lines[i]));
                i++;
            }
            out.push('<div class="table-scroll"><table>');
            out.push(`<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>`);
            out.push('<tbody>');
            rows.forEach((r) => out.push(`<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`));
            out.push('</tbody></table></div>');
            continue;
        }

        // ---- list item
        const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (li) {
            const indent = li[1].replace(/\t/g, '    ').length;
            const ordered = /\d/.test(li[2]);
            const depth = Math.floor(indent / 2) + 1;
            const tag = ordered ? 'ol' : 'ul';

            if (depth > listStack.length) {
                while (listStack.length < depth) {
                    out.push(`<${tag}>`);
                    listStack.push(tag);
                }
            } else if (depth < listStack.length) {
                closeLists(depth);
            }
            if (listStack.length && listStack[listStack.length - 1] !== tag) {
                out.push(`</${listStack.pop()}>`);
                out.push(`<${tag}>`);
                listStack.push(tag);
            }
            out.push(`<li>${inline(li[3])}</li>`);
            i++;
            continue;
        }

        // ---- paragraph (join soft-wrapped lines)
        closeLists();
        const buf = [line.trim()];
        i++;
        while (
            i < lines.length &&
            lines[i].trim() &&
            !/^\s*(#{1,6}\s|>|```|\|)/.test(lines[i]) &&
            !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i]) &&
            !/^\s*([-*_])\s*(\1\s*){2,}$/.test(lines[i])
        ) {
            buf.push(lines[i].trim());
            i++;
        }
        out.push(`<p>${inline(buf.join(' '))}</p>`);
    }

    closeLists();
    return { html: out.join('\n'), headings };
}

export default markdownToHtml;
