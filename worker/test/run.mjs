/* ===================================================================
   Worker unit tests — `npm test`
   -------------------------------------------------------------------
   Plain Node, no test framework. Everything under test is pure or uses
   WebCrypto, both of which Node 18+ provides natively, so these run in
   milliseconds without spinning up workerd.

   What is covered: the parts where a mistake is silent and expensive —
   Markdown escaping (XSS), URL filtering, subdomain validation, JWT
   signing/verification, and the CORS credential rules.
   =================================================================== */

import { markdownToHtml } from '../src/lib/subdomains.js';
import {
    createJWT, verifyJWT, validateSubdomain, validateEmail,
    sanitizeInput, corsHeaders, sessionCookie, readCookie, sha256Hex, b64urlEncode, b64urlDecode
} from '../src/lib/auth.js';
import {
    hashPassword, verifyPassword, checkPasswordStrength, generatePassword,
    can, requireAdmin
} from '../src/lib/admin-auth.js';
import {
    slugify, chapterFilename, inferFromName, parseFrontMatter,
    countWords, readMinutes, firstHeading
} from '../src/lib/admin-content.js';

let passed = 0;
const failures = [];

function check(name, condition, detail) {
    if (condition) {
        passed++;
        console.log(`  ok   ${name}`);
    } else {
        failures.push({ name, detail });
        console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
    }
}

function group(title) {
    console.log(`\n${title}`);
}

const ENV = {
    ALLOWED_ORIGINS: 'https://books.metax.academy,https://metax.academy',
    RESERVED_SUBDOMAINS: 'api,www,books,admin',
    APEX_DOMAIN: 'metax.academy',
    WORKER_URL: 'https://api.metax.academy'
};

/* ------------------------- Markdown: escaping ------------------------- */

group('markdownToHtml — untrusted input must not become markup');

const xss = markdownToHtml('<script>alert(1)</script>');
check('raw <script> is escaped', !xss.includes('<script>') && xss.includes('&lt;script&gt;'), xss);

const imgTag = markdownToHtml('Hello <img src=x onerror=alert(1)>');
check('inline HTML tag is escaped', !imgTag.includes('<img'), imgTag);

const jsLink = markdownToHtml('[click](javascript:alert(1))');
check('javascript: URL is rejected', !jsLink.includes('javascript:'), jsLink);

const dataLink = markdownToHtml('[x](data:text/html;base64,PHNjcmlwdD4=)');
check('data: URL is rejected', !dataLink.includes('data:text/html'), dataLink);

const okLink = markdownToHtml('[docs](https://metax.academy/guide)');
check('https link is kept', okLink.includes('href="https://metax.academy/guide"'), okLink);

const relLink = markdownToHtml('[home](/index.html)');
check('root-relative link is kept', relLink.includes('href="/index.html"'), relLink);

const mailLink = markdownToHtml('[mail](mailto:info@metax.academy)');
check('mailto link is kept', mailLink.includes('mailto:info@metax.academy'), mailLink);

/* ------------------------- Markdown: structure ------------------------ */

group('markdownToHtml — block structure');

check('h1', markdownToHtml('# Title').includes('<h1'), markdownToHtml('# Title'));
check('h3', markdownToHtml('### Deep').includes('<h3'), markdownToHtml('### Deep'));
check('bold', markdownToHtml('**loud**').includes('<strong>loud</strong>'));
check('italic', markdownToHtml('*soft*').includes('<em>soft</em>'));
// Code spans carry dir="ltr" so identifiers stay readable inside Arabic prose.
const codeSpan = markdownToHtml('use `env.DB` here');
check('inline code', /<code[^>]*>env\.DB<\/code>/.test(codeSpan), codeSpan);
check('code spans are forced LTR', codeSpan.includes('dir="ltr"'), codeSpan);

const fenced = markdownToHtml('```\n<b>not bold</b>\n```');
check('fenced code is preserved and escaped',
    fenced.includes('<pre') && fenced.includes('&lt;b&gt;') && !fenced.includes('<b>not bold</b>'),
    fenced);

const codeSpanLink = markdownToHtml('`[not](a-link)`');
check('markdown inside a code span is inert',
    !codeSpanLink.includes('<a href'), codeSpanLink);

const list = markdownToHtml('- one\n- two');
check('unordered list', list.includes('<ul>') && (list.match(/<li>/g) || []).length === 2, list);

const ordered = markdownToHtml('1. first\n2. second');
check('ordered list', ordered.includes('<ol>'), ordered);

check('blockquote', markdownToHtml('> quoted').includes('<blockquote>'));
check('horizontal rule', markdownToHtml('---').includes('<hr'));
check('paragraph', markdownToHtml('just text').includes('<p>just text</p>'));
check('empty input is safe', markdownToHtml('') === '' || markdownToHtml('').length < 20);
check('null input does not throw', typeof markdownToHtml(null) === 'string');

/* ---------------------------- subdomains ----------------------------- */

group('validateSubdomain');

check('accepts a normal label', validateSubdomain('myblog', ENV).ok);
check('lowercases input', validateSubdomain('MyBlog', ENV).value === 'myblog');
check('strips illegal characters', validateSubdomain('my_blog!', ENV).value === 'myblog');
check('rejects short labels', validateSubdomain('ab', ENV).reason === 'length');
check('rejects long labels', validateSubdomain('a'.repeat(64), ENV).reason === 'length');
check('rejects leading hyphen', validateSubdomain('-blog', ENV).reason === 'hyphen');
check('rejects trailing hyphen', validateSubdomain('blog-', ENV).reason === 'hyphen');
check('rejects reserved: api', validateSubdomain('api', ENV).reason === 'reserved');
check('rejects reserved: books', validateSubdomain('books', ENV).reason === 'reserved');
check('rejects reserved: admin', validateSubdomain('ADMIN', ENV).reason === 'reserved');
check('keeps interior hyphens', validateSubdomain('my-blog', ENV).value === 'my-blog');

/* -------------------------------- JWT -------------------------------- */

group('JWT — HS256 over WebCrypto');

const SECRET = 'test-secret-do-not-use-in-production';
const token = await createJWT({ sub: 'u1', email: 'a@b.c', name: 'A' }, SECRET, 60);
const decoded = await verifyJWT(token, SECRET);

check('round-trips the subject', decoded && decoded.sub === 'u1', JSON.stringify(decoded));
check('round-trips the email', decoded && decoded.email === 'a@b.c');
check('sets iat and exp', decoded && decoded.iat && decoded.exp > decoded.iat);
check('three dot-separated segments', token.split('.').length === 3);
check('is base64url (no +, /, =)', !/[+/=]/.test(token), token);

check('rejects the wrong secret', (await verifyJWT(token, 'other-secret')) === null);
check('rejects a tampered payload',
    (await verifyJWT(token.split('.')[0] + '.eyJzdWIiOiJoYWNrZXIifQ.' + token.split('.')[2], SECRET)) === null);
check('rejects garbage', (await verifyJWT('not.a.token', SECRET)) === null);
check('rejects an empty token', (await verifyJWT('', SECRET)) === null);

const expired = await createJWT({ sub: 'u2' }, SECRET, -10);
check('rejects an expired token', (await verifyJWT(expired, SECRET)) === null);

/* ------------------------------ base64url ---------------------------- */

group('base64url');

const bytes = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
const roundTrip = b64urlDecode(b64urlEncode(bytes));
check('encode/decode round-trip',
    roundTrip.length === bytes.length && bytes.every((b, i) => roundTrip[i] === b));

/* -------------------------------- CORS ------------------------------- */

group('corsHeaders — credentials forbid a wildcard origin');

function req(origin) {
    return new Request('https://api.metax.academy/api/auth/me', {
        headers: origin ? { Origin: origin } : {}
    });
}

const allowedCors = corsHeaders(req('https://books.metax.academy'), ENV);
check('echoes an allow-listed origin',
    allowedCors['Access-Control-Allow-Origin'] === 'https://books.metax.academy');
check('allows credentials', allowedCors['Access-Control-Allow-Credentials'] === 'true');
check('never answers with *',
    Object.values(corsHeaders(req('https://evil.example'), ENV)).every((v) => v !== '*'));
check('unknown origin is not echoed',
    corsHeaders(req('https://evil.example'), ENV)['Access-Control-Allow-Origin'] !== 'https://evil.example');
check('varies on Origin', allowedCors.Vary === 'Origin');

/* ------------------------------- cookies ----------------------------- */

group('sessionCookie — cross-host session');

const cookie = sessionCookie('abc', ENV);
check('HttpOnly', cookie.includes('HttpOnly'));
check('Secure', cookie.includes('Secure'));
check('SameSite=None for cross-host use', cookie.includes('SameSite=None'));
check('scoped to the apex domain', cookie.includes('Domain=.metax.academy'));

const localCookie = sessionCookie('abc', { WORKER_URL: 'http://localhost:8787', APEX_DOMAIN: 'localhost' });
check('local dev falls back to SameSite=Lax', localCookie.includes('SameSite=Lax'));
check('local dev sets no Domain', !localCookie.includes('Domain='));

check('readCookie finds the value',
    readCookie(new Request('https://x/', { headers: { Cookie: 'a=1; metax_session=tok; b=2' } }), 'metax_session') === 'tok');
check('readCookie returns null when absent',
    readCookie(new Request('https://x/'), 'metax_session') === null);

/* ----------------------------- sanitising ---------------------------- */

group('sanitizeInput / validateEmail / sha256Hex');

check('strips angle brackets', sanitizeInput('<b>hi</b>') === 'bhi/b');
check('truncates to the limit', sanitizeInput('x'.repeat(50), 10).length === 10);
check('non-strings become empty', sanitizeInput(null) === '' && sanitizeInput(42) === '');

check('accepts a normal address', validateEmail('info@metax.academy'));
check('rejects a missing domain', !validateEmail('info@'));
check('rejects a missing @', !validateEmail('metax.academy'));
check('rejects whitespace', !validateEmail('a b@c.d'));

const h1 = await sha256Hex('mx_live_abc');
check('sha256 is 64 hex chars', /^[0-9a-f]{64}$/.test(h1));
check('sha256 is stable', h1 === (await sha256Hex('mx_live_abc')));
check('sha256 differs per input', h1 !== (await sha256Hex('mx_live_abd')));

/* ========================== admin: passwords ========================== */

group('hashPassword / verifyPassword (PBKDF2-SHA256)');

// A low iteration count keeps the suite fast; the algorithm under test
// is identical, only the work factor differs.
const FAST = 1000;

const hash = await hashPassword('Correct-Horse-42!', FAST);
check('hash uses the pbkdf2$iterations$salt$key format',
    /^pbkdf2\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/.test(hash), hash.slice(0, 40));
check('the iteration count is embedded', hash.split('$')[1] === String(FAST));

check('the correct password verifies', await verifyPassword('Correct-Horse-42!', hash));
check('a wrong password does not', !await verifyPassword('Correct-Horse-43!', hash));
check('an empty password does not', !await verifyPassword('', hash));

// Two hashes of the same password must differ, or the salt is not random
// and identical passwords become visibly identical in the database.
const hash2 = await hashPassword('Correct-Horse-42!', FAST);
check('the salt is random (two hashes differ)', hash !== hash2);
check('both hashes still verify', await verifyPassword('Correct-Horse-42!', hash2));

check('rejects a malformed hash', !await verifyPassword('x', 'not-a-hash'));
check('rejects a non-string hash', !await verifyPassword('x', null));
check('rejects an unknown algorithm', !await verifyPassword('x', 'bcrypt$10$salt$key'));
check('rejects an absurd iteration count',
    !await verifyPassword('x', 'pbkdf2$99999999$c2FsdA$a2V5'));

// A hash written at a higher work factor must keep verifying after the
// default is raised, which is the whole point of storing it inline.
const legacy = await hashPassword('Correct-Horse-42!', 2000);
check('verifies across differing iteration counts',
    await verifyPassword('Correct-Horse-42!', legacy));

group('checkPasswordStrength');

check('rejects anything under 12 characters', !checkPasswordStrength('Ab3!efgh').ok);
check('rejects fewer than 3 character classes', !checkPasswordStrength('abcdefghijklmnop').ok);
check('rejects a password containing the username',
    !checkPasswordStrength('Rayan-Secret-99!', 'rayan').ok);
check('rejects the seeded default', !checkPasswordStrength('ChangeMe!2026').ok);
check('accepts a strong password', checkPasswordStrength('Tr0ubadour-Kite!').ok);
check('rejects over 200 characters', !checkPasswordStrength('Aa1!'.repeat(60)).ok);
check('gives a reason when it refuses',
    typeof checkPasswordStrength('short').reason === 'string');

group('generatePassword');

const generated = generatePassword(18);
check('honours the requested length', generated.length === 18);
check('avoids look-alike characters (0/O/1/l/I)', !/[0O1lI]/.test(generated));
check('two calls differ', generatePassword(18) !== generatePassword(18));
check('the generated password passes the strength rule',
    checkPasswordStrength(generatePassword(24)).ok);

/* ======================== admin: authorisation ======================== */

group('can() — role matrix');

const adminUser  = { role: 'admin' };
const editorUser = { role: 'editor' };

check('admin may write content',  can(adminUser, 'content.write'));
check('admin may delete content', can(adminUser, 'content.delete'));
check('admin may manage staff',   can(adminUser, 'admin.manage'));

check('editor may read content',   can(editorUser, 'content.read'));
check('editor may write content',  can(editorUser, 'content.write'));
check('editor may publish',        can(editorUser, 'content.publish'));
check('editor may write pages',    can(editorUser, 'page.write'));
check('editor may NOT manage staff', !can(editorUser, 'admin.manage'));

check('an unknown role may do nothing', !can({ role: 'viewer' }, 'content.read'));
check('a null caller may do nothing',   !can(null, 'content.read'));
check('an unknown action is refused for editors', !can(editorUser, 'billing.write'));

group('requireAdmin() — the forced password gate');

const CORS = {};
check('no session gives 401', requireAdmin(null, CORS, 'content.read').status === 401);

const mustChange = { role: 'admin', mustChangePassword: true };
check('the flag blocks a normal route',
    requireAdmin(mustChange, CORS, 'content.read').status === 403);
check('the flag does NOT block the password route',
    requireAdmin(mustChange, CORS, 'content.read', { allowPasswordChange: true }) === null);

const ready = { role: 'editor', mustChangePassword: false };
check('a cleared flag lets an editor through',
    requireAdmin(ready, CORS, 'content.write') === null);
check('an editor is still refused staff management',
    requireAdmin(ready, CORS, 'admin.manage').status === 403);

// The response body carries the machine-readable code the client keys on.
const gateBody = await requireAdmin(mustChange, CORS, 'content.read').json();
check('the 403 carries code=must_change_password', gateBody.code === 'must_change_password');

/* ========================= admin: content helpers ===================== */

group('slugify');

check('lowercases and hyphenates', slugify('Hello World') === 'hello-world');
check('strips punctuation', slugify('What is Computation?') === 'what-is-computation');
check('collapses repeated separators', slugify('a---b   c') === 'a-b-c');
check('trims leading/trailing hyphens', slugify('--edge--') === 'edge');
check('falls back when nothing survives', slugify('!!!', 'fallback') === 'fallback');
check('falls back on empty input', slugify('', 'item') === 'item');
check('caps the length at 80', slugify('x'.repeat(200)).length <= 80);

// Arabic must survive: the primary titles in this library are Arabic, and
// dropping them would make every slug the fallback.
const arabicSlug = slugify('فَلْسَفَةُ الْعِلْمِ');
check('keeps Arabic letters', /[\u0600-\u06FF]/.test(arabicSlug), arabicSlug);
check('strips Arabic diacritics', !/[\u064B-\u065F]/.test(arabicSlug), arabicSlug);

group('chapterFilename');

check('cover → 00-cover.md',   chapterFilename('cover') === '00-cover.md');
check('toc → 10-toc.md',       chapterFilename('toc') === '10-toc.md');
check('intro → 20-intro.md',   chapterFilename('intro') === '20-intro.md');
check('chapter 1 → 30-chapter-01.md',  chapterFilename('chapter', 1) === '30-chapter-01.md');
check('chapter 12 → 30-chapter-12.md', chapterFilename('chapter', 12) === '30-chapter-12.md');
check('outro → 90-outro.md',   chapterFilename('outro') === '90-outro.md');
check('an unknown kind still yields a filename',
    /\.md$/.test(chapterFilename('mystery')));

group('inferFromName — round-trips chapterFilename');

check('00-cover.md → cover', inferFromName('00-cover.md').kind === 'cover');
check('10-toc.md → toc',     inferFromName('10-toc.md').kind === 'toc');
check('20-intro.md → intro', inferFromName('20-intro.md').kind === 'intro');

const inferred = inferFromName('30-chapter-07.md');
check('30-chapter-07.md → chapter', inferred.kind === 'chapter');
check('the chapter index is recovered', inferred.index === 7);
check('the order prefix is recovered',  inferred.order === 30);

// The two functions are inverses; if they drift, an export stops
// round-tripping through the static builder.
for (const n of [1, 5, 12, 99]) {
    const round = inferFromName(chapterFilename('chapter', n));
    check(`chapter ${n} survives filename → infer`, round.index === n && round.kind === 'chapter');
}

group('parseFrontMatter');

const fm = parseFrontMatter('---\ntitle: A Title\nkind: chapter\nindex: 3\n---\n# Body here\n');
check('extracts a key', fm.meta.title === 'A Title');
check('extracts several keys', fm.meta.kind === 'chapter' && fm.meta.index === '3');
check('the body excludes the front matter', fm.body.trim() === '# Body here');

const noFm = parseFrontMatter('# Just a heading\n');
check('no front matter yields an empty meta', Object.keys(noFm.meta).length === 0);
check('no front matter preserves the body', noFm.body === '# Just a heading\n');
check('quotes are stripped from values',
    parseFrontMatter('---\ntitle: "Quoted"\n---\nx').meta.title === 'Quoted');
check('handles empty input', parseFrontMatter('').body === '');

group('countWords / readMinutes / firstHeading');

check('counts words', countWords('one two three') === 3);
check('collapses repeated whitespace', countWords('a   b\n\nc') === 3);
check('empty text is zero words', countWords('') === 0);
check('null is zero words', countWords(null) === 0);

check('reading time is at least a minute', readMinutes('short') === 1);
check('180 words is about a minute', readMinutes('w '.repeat(180)) === 1);
check('900 words is about five minutes', readMinutes('w '.repeat(900)) === 5);

check('finds an h1', firstHeading('# The Title\n\ntext') === 'The Title');
check('finds an h2 when there is no h1', firstHeading('## Sub\n\ntext') === 'Sub');
check('returns null when there is no heading', firstHeading('just text') === null);
check('finds a heading below other content',
    firstHeading('intro line\n\n## Later\n') === 'Later');

/* -------------------------------- report ----------------------------- */

console.log(`\n${'─'.repeat(58)}`);
if (failures.length === 0) {
    console.log(`All ${passed} checks passed.`);
    process.exit(0);
} else {
    console.log(`${passed} passed, ${failures.length} FAILED:`);
    for (const f of failures) console.log(`  • ${f.name}${f.detail ? ` — ${f.detail}` : ''}`);
    process.exit(1);
}
