/* ===================================================================
   W5D Academy — Curriculum structure
   Version 2.1 · verified: 2026-08
   Single source of truth for the course tree.

   Route forms supported by the reader:
     - SEO alias (canonical):  courses.html?course=<id|slug>&lesson=<id|slug>
     - Legacy hash:            courses.html#/<sectionId>/<lessonId>

   Every section and lesson carries a `slug` for SEO-friendly URLs.
   Content lives in /courses/*.html — this file only carries metadata.
   =================================================================== */

window.CURRICULUM = {
    version: '2.1',
    verified: '2026-08',
    title: 'SEO + Owned-Audience + High-Value Publishing Mastery',
    subtitle: 'W5D Academy — the revised curriculum for the answer-engine era',
    department: 'HumanIT · 2030B',

    sections: [
        {
            id: 'front-matter',
            slug: 'front-matter',
            code: 'FM',
            track: 'foundation',
            title: 'Front Matter',
            summary: 'Why this version exists, the governing question, standing rules, curriculum map, portfolio bet, and the risk register.',
            hours: 2,
            prerequisite: null,
            file: 'courses/front-matter.html',
            status: 'available',
            lessons: [
                { id: 'fm-1', slug: 'why-this-version-exists', title: 'Why this version exists', anchor: 'why' },
                { id: 'fm-2', slug: 'governing-question', title: 'The governing question', anchor: 'governing-question' },
                { id: 'fm-3', slug: 'two-tracks', title: 'Two tracks, deliberately separated', anchor: 'tracks' },
                { id: 'fm-4', slug: 'standing-rules', title: 'Standing rules', anchor: 'standing-rules' },
                { id: 'fm-5', slug: 'lesson-spine', title: 'The fixed lesson spine', anchor: 'spine' },
                { id: 'fm-6', slug: 'curriculum-map', title: 'Curriculum map', anchor: 'map' },
                { id: 'fm-7', slug: 'portfolio-bet', title: 'The portfolio bet, stated honestly', anchor: 'portfolio-bet' },
                { id: 'fm-8', slug: 'risk-register', title: 'The portfolio risk register', anchor: 'risk-register' }
            ]
        },
        {
            id: 'course-0',
            slug: 'decision-economics',
            code: 'C0',
            track: 'portfolio',
            title: 'Decision Economics and Kill Criteria',
            summary: 'Before any SEO — build the cost model, calculate runway, write kill criteria, price concentration risk, and produce a defensible go / narrow / no-go decision.',
            hours: 8,
            prerequisite: null,
            file: 'courses/course-0.html',
            status: 'available',
            lessons: [
                { id: 'c0-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c0-l1', slug: 'what-business', title: '0.1 — What business is this actually', anchor: 'lesson-1' },
                { id: 'c0-l2', slug: 'page-cost', title: '0.2 — What does a page actually cost', anchor: 'lesson-2' },
                { id: 'c0-l3', slug: 'time-to-revenue', title: '0.3 — Time to revenue, and how to survive it', anchor: 'lesson-3' },
                { id: 'c0-l4', slug: 'kill-criteria', title: '0.4 — Kill criteria and why to write them first', anchor: 'lesson-4' },
                { id: 'c0-l5', slug: 'platform-risk', title: '0.5 — Platform risk, and how to price it', anchor: 'lesson-5' },
                { id: 'c0-l6', slug: 'the-decision', title: '0.6 — What is the decision', anchor: 'lesson-6' },
                { id: 'c0-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-1',
            slug: 'search-foundations',
            code: 'C1',
            track: 'methods',
            title: 'Search Foundations in the Answer-Engine Era',
            summary: 'The full pipeline (crawl → index → rank → retrieve → synthesize → present), zero-click reality, intent, citation-worthiness, and two-axis keyword scoring.',
            hours: 12,
            prerequisite: 'course-0',
            file: 'courses/course-1.html',
            status: 'available',
            lessons: [
                { id: 'c1-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c1-l1', slug: 'search-engine-now', title: '1.1 — What a search engine now is', anchor: 'lesson-1' },
                { id: 'c1-l2', slug: 'results-page-now', title: '1.2 — What a results page now contains', anchor: 'lesson-2' },
                { id: 'c1-l3', slug: 'zero-click', title: '1.3 — Zero-click and what survives it', anchor: 'lesson-3' },
                { id: 'c1-l4', slug: 'intent-format', title: '1.4 — Intent and format-matching', anchor: 'lesson-4' },
                { id: 'c1-l5', slug: 'citation-worthy', title: '1.5 — What makes a page worth citing', anchor: 'lesson-5' },
                { id: 'c1-l6', slug: 'high-value-traffic', title: '1.6 — What high-value traffic is, honestly', anchor: 'lesson-6' },
                { id: 'c1-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-2',
            slug: 'niche-selection',
            code: 'C2',
            track: 'portfolio',
            title: 'Niche Selection and Displacement-Adjusted Analysis',
            summary: 'Pick niches that survive AI synthesis — six-axis scoring, adjacency, reviewer supply, monetization validation, and the three-site selection decision.',
            hours: 14,
            prerequisite: 'course-1',
            file: 'courses/course-2.html',
            status: 'available',
            lessons: [
                { id: 'c2-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c2-l1', slug: 'what-a-niche-is', title: '2.1 — What a niche actually is', anchor: 'lesson-1' },
                { id: 'c2-l2', slug: 'six-axis-scoring', title: '2.2 — Displacement-adjusted vertical scoring', anchor: 'lesson-2' },
                { id: 'c2-l3', slug: 'reviewer-constraint', title: '2.3 — Audience value and the reviewer constraint', anchor: 'lesson-3' },
                { id: 'c2-l4', slug: 'competitor-analysis', title: '2.4 — Competitor analysis, including citation competitors', anchor: 'lesson-4' },
                { id: 'c2-l5', slug: 'monetization-validation', title: '2.5 — Monetization validation before building', anchor: 'lesson-5' },
                { id: 'c2-l6', slug: 'selection-decision', title: '2.6 — The selection decision', anchor: 'lesson-6' },
                { id: 'c2-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-3',
            slug: 'owned-audience',
            code: 'C3',
            track: 'portfolio',
            title: 'Owned Audience First',
            summary: 'Newsletter as product, website as funnel. Capture surfaces, activation sequences, recurring value loops, and honest list health.',
            hours: 12,
            prerequisite: 'course-2',
            file: 'courses/course-3.html',
            status: 'available',
            lessons: [
                { id: 'c3-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c3-l1', slug: 'list-as-asset', title: '3.1 — Why the list is the asset', anchor: 'lesson-1' },
                { id: 'c3-l2', slug: 'newsletter-people-want', title: '3.2 — What a newsletter people want looks like', anchor: 'lesson-2' },
                { id: 'c3-l3', slug: 'capture-magnets', title: '3.3 — Capture surfaces and lead magnets', anchor: 'lesson-3' },
                { id: 'c3-l4', slug: 'activation-sequences', title: '3.4 — Activation sequences', anchor: 'lesson-4' },
                { id: 'c3-l5', slug: 'return-loops', title: '3.5 — Recurring value and return loops', anchor: 'lesson-5' },
                { id: 'c3-l6', slug: 'list-health', title: '3.6 — List economics and health', anchor: 'lesson-6' },
                { id: 'c3-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-4',
            slug: 'architecture-legal',
            code: 'C4',
            track: 'portfolio',
            title: 'Architecture, Cloudflare, and Legal Foundations',
            summary: 'URL/cluster architecture, DNS, TLS with origin certificates, CMS selection, the legal register beyond disclaimers, and a full launch package.',
            hours: 16,
            prerequisite: 'course-2',
            file: 'courses/course-4.html',
            status: 'available',
            lessons: [
                { id: 'c4-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c4-l1', slug: 'architecture-urls', title: '4.1 — Architecture and URL design', anchor: 'lesson-1' },
                { id: 'c4-l2', slug: 'dns-cloudflare', title: '4.2 — Domains, DNS, and Cloudflare', anchor: 'lesson-2' },
                { id: 'c4-l3', slug: 'tls-origin-hsts', title: '4.3 — TLS, origin certificates, and HSTS', anchor: 'lesson-3' },
                { id: 'c4-l4', slug: 'cms-stack', title: '4.4 — CMS and stack selection', anchor: 'lesson-4' },
                { id: 'c4-l5', slug: 'legal-beyond-disclaimers', title: '4.5 — Legal foundations beyond disclaimers', anchor: 'lesson-5' },
                { id: 'c4-l6', slug: 'security-launch', title: '4.6 — Security, performance, and the launch package', anchor: 'lesson-6' },
                { id: 'c4-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-5',
            slug: 'technical-seo',
            code: 'C5',
            track: 'methods',
            title: 'Technical SEO and Performance',
            summary: 'Crawlability, index hygiene, Core Web Vitals, structured data, redirects and migrations, and a monthly audit SOP.',
            hours: 14,
            prerequisite: 'course-4',
            file: 'courses/course-5.html',
            status: 'available',
            lessons: [
                { id: 'c5-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c5-l1', slug: 'crawlability', title: '5.1 — Crawlability', anchor: 'lesson-1' },
                { id: 'c5-l2', slug: 'index-hygiene', title: '5.2 — Indexability and index hygiene', anchor: 'lesson-2' },
                { id: 'c5-l3', slug: 'core-web-vitals', title: '5.3 — Core Web Vitals', anchor: 'lesson-3' },
                { id: 'c5-l4', slug: 'structured-data', title: '5.4 — Structured data', anchor: 'lesson-4' },
                { id: 'c5-l5', slug: 'redirects-migrations', title: '5.5 — Redirects, canonicals, and migrations', anchor: 'lesson-5' },
                { id: 'c5-l6', slug: 'audit-sop', title: '5.6 — Monitoring and the audit SOP', anchor: 'lesson-6' },
                { id: 'c5-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-6',
            slug: 'answer-engine-visibility',
            code: 'C6',
            track: 'portfolio',
            title: 'Answer-Engine Visibility and Citation Strategy',
            summary: 'How retrieval differs from ranking, extractability, becoming the source of record, presence measurement, brand demand as primary KPI.',
            hours: 12,
            prerequisite: 'course-5',
            file: 'courses/course-6.html',
            status: 'available',
            lessons: [
                { id: 'c6-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c6-l1', slug: 'retrieval-vs-ranking', title: '6.1 — How retrieval differs from ranking', anchor: 'lesson-1' },
                { id: 'c6-l2', slug: 'extractability', title: '6.2 — Extractability and structure', anchor: 'lesson-2' },
                { id: 'c6-l3', slug: 'source-of-record', title: '6.3 — Becoming the source of record', anchor: 'lesson-3' },
                { id: 'c6-l4', slug: 'presence-measurement', title: '6.4 — Measuring AI-surface presence', anchor: 'lesson-4' },
                { id: 'c6-l5', slug: 'brand-demand', title: '6.5 — Brand demand as the primary KPI', anchor: 'lesson-5' },
                { id: 'c6-l6', slug: 'optimization-vs-manipulation', title: '6.6 — The boundary between optimization and manipulation', anchor: 'lesson-6' },
                { id: 'c6-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-7',
            slug: 'editorial-economics',
            code: 'C7',
            track: 'methods',
            title: 'Content Strategy, E-E-A-T, and Editorial Economics',
            summary: 'Briefs, information gain as a production method, E-E-A-T as operational process, reviewer hiring, throughput modeling, and refresh systems.',
            hours: 18,
            prerequisite: 'course-2',
            file: 'courses/course-7.html',
            status: 'available',
            lessons: [
                { id: 'c7-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c7-l1', slug: 'content-brief', title: '7.1 — The content brief', anchor: 'lesson-1' },
                { id: 'c7-l2', slug: 'information-gain', title: '7.2 — Information gain and how to manufacture it', anchor: 'lesson-2' },
                { id: 'c7-l3', slug: 'eeat-process', title: '7.3 — E-E-A-T as operational process', anchor: 'lesson-3' },
                { id: 'c7-l4', slug: 'recruiting-reviewers', title: '7.4 — Recruiting and contracting expert reviewers', anchor: 'lesson-4' },
                { id: 'c7-l5', slug: 'editorial-throughput', title: '7.5 — Editorial economics and throughput', anchor: 'lesson-5' },
                { id: 'c7-l6', slug: 'refresh-systems', title: '7.6 — Refresh systems and content debt', anchor: 'lesson-6' },
                { id: 'c7-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-8',
            slug: 'on-page-conversion',
            code: 'C8',
            track: 'methods',
            title: 'On-Page SEO and Conversion Optimization',
            summary: 'Titles, opening structure, comparison pages that convert honestly, internal linking, media handling, and capture placement.',
            hours: 14,
            prerequisite: 'course-7',
            file: 'courses/course-8.html',
            status: 'available',
            lessons: [
                { id: 'c8-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c8-l1', slug: 'titles-clicks', title: '8.1 — Titles and the click decision', anchor: 'lesson-1' },
                { id: 'c8-l2', slug: 'page-opening', title: '8.2 — Page structure and the opening', anchor: 'lesson-2' },
                { id: 'c8-l3', slug: 'money-pages', title: '8.3 — Comparison and money pages', anchor: 'lesson-3' },
                { id: 'c8-l4', slug: 'internal-linking', title: '8.4 — Internal linking', anchor: 'lesson-4' },
                { id: 'c8-l5', slug: 'images-screenshots', title: '8.5 — Images, screenshots, and media', anchor: 'lesson-5' },
                { id: 'c8-l6', slug: 'capture-placement', title: '8.6 — Conversion and capture placement', anchor: 'lesson-6' },
                { id: 'c8-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-9',
            slug: 'automation-cloudflare',
            code: 'C9',
            track: 'methods',
            title: 'Automation, APIs, and Cloudflare Engineering',
            summary: 'APIs and secrets, Cloudflare Workers for calculators, R2 & Turnstile, data pipelines, monitoring, and human review gates.',
            hours: 16,
            prerequisite: 'course-5',
            file: 'courses/course-9.html',
            status: 'available',
            lessons: [
                { id: 'c9-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c9-l1', slug: 'api-secrets', title: '9.1 — API fundamentals and secret handling', anchor: 'lesson-1' },
                { id: 'c9-l2', slug: 'workers-tools', title: '9.2 — Cloudflare Workers for tools', anchor: 'lesson-2' },
                { id: 'c9-l3', slug: 'r2-turnstile-forms', title: '9.3 — R2, Turnstile, and form handling', anchor: 'lesson-3' },
                { id: 'c9-l4', slug: 'data-pipelines', title: '9.4 — Search Console and GA4 data pipelines', anchor: 'lesson-4' },
                { id: 'c9-l5', slug: 'monitoring-cache', title: '9.5 — Performance monitoring and cache management', anchor: 'lesson-5' },
                { id: 'c9-l6', slug: 'review-gates', title: '9.6 — Human review gates', anchor: 'lesson-6' },
                { id: 'c9-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-10',
            slug: 'authority-digital-pr',
            code: 'C10',
            track: 'portfolio',
            title: 'Authority, Link Earning, and Digital PR',
            summary: 'What authority now consists of, packaging origination, journalist outreach, being a source, partnerships, and the refusal register.',
            hours: 14,
            prerequisite: 'course-7',
            file: 'courses/course-10.html',
            status: 'available',
            lessons: [
                { id: 'c10-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c10-l1', slug: 'what-authority-is', title: '10.1 — What authority consists of now', anchor: 'lesson-1' },
                { id: 'c10-l2', slug: 'packaging-assets', title: '10.2 — Converting origination into linkable assets', anchor: 'lesson-2' },
                { id: 'c10-l3', slug: 'outreach', title: '10.3 — Digital PR and outreach', anchor: 'lesson-3' },
                { id: 'c10-l4', slug: 'being-a-source', title: '10.4 — Being a source', anchor: 'lesson-4' },
                { id: 'c10-l5', slug: 'partnerships-cross-referral', title: '10.5 — Partnerships and cross-referral', anchor: 'lesson-5' },
                { id: 'c10-l6', slug: 'link-risk-refusal', title: '10.6 — Link risk and refusal', anchor: 'lesson-6' },
                { id: 'c10-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-11',
            slug: 'measurement-loops',
            code: 'C11',
            track: 'methods',
            title: 'Measurement and Decision Loops',
            summary: 'Metrics that drive decisions, Search Console reading, conversion instrumentation, the weekly loop, refresh prioritisation, reports that end in tasks.',
            hours: 14,
            prerequisite: 'course-5',
            file: 'courses/course-11.html',
            status: 'available',
            lessons: [
                { id: 'c11-desc', slug: 'overview', title: 'Course description & outcomes', anchor: 'description' },
                { id: 'c11-l1', slug: 'metrics-discard', title: '11.1 — What to measure and what to discard', anchor: 'lesson-1' },
                { id: 'c11-l2', slug: 'search-console', title: '11.2 — Search Console, including generative reporting', anchor: 'lesson-2' },
                { id: 'c11-l3', slug: 'instrumentation', title: '11.3 — Conversion instrumentation', anchor: 'lesson-3' },
                { id: 'c11-l4', slug: 'weekly-loop', title: '11.4 — The weekly decision loop', anchor: 'lesson-4' },
                { id: 'c11-l5', slug: 'refresh-priority', title: '11.5 — Refresh prioritization by expected value', anchor: 'lesson-5' },
                { id: 'c11-l6', slug: 'reporting-tasks', title: '11.6 — Reporting that produces tasks', anchor: 'lesson-6' },
                { id: 'c11-final', slug: 'final-project', title: 'Final project · Grading rubric · Prompt', anchor: 'final' }
            ]
        },
        {
            id: 'course-12',
            slug: 'monetization',
            code: 'C12',
            track: 'portfolio',
            title: 'Monetization of a Publishing Asset',
            summary: 'Which transaction the audience is willing to make, why monetization sits at position 12, and the six-step decision sequence.',
            hours: 14,
            prerequisite: 'course-3',
            file: 'courses/course-12.html',
            status: 'available',
            lessons: [
                { id: 'c12-desc', slug: 'overview', title: 'Course description & overview', anchor: 'description' },
                { id: 'c12-l1', slug: 'what-monetization-is', title: '12.1 — What monetization actually is', anchor: 'lesson-1' },
                { id: 'c12-l2', slug: 'why-position-12', title: '12.2 — Why this course exists at position 12', anchor: 'lesson-2' },
                { id: 'c12-l3', slug: 'decision-sequence', title: '12.3 — Procedure: the monetization decision sequence', anchor: 'lesson-3' },
                { id: 'c12-l4', slug: 'lab', title: '12.4 — Lab', anchor: 'lesson-4' },
                { id: 'c12-l5', slug: 'mistakes', title: '12.5 — Mistakes', anchor: 'lesson-5' },
                { id: 'c12-l6', slug: 'scenario', title: '12.6 — Scenario', anchor: 'lesson-6' }
            ]
        },
        {
            id: 'course-13',
            slug: 'portfolio-governance',
            code: 'C13',
            track: 'portfolio',
            title: 'Portfolio Governance, Risk, and Exit',
            summary: 'Pre-committed rules for when performance diverges from plan: quarterly review, risk register, decision log, and exit readiness.',
            hours: 12,
            prerequisite: 'course-11',
            file: 'courses/course-13.html',
            status: 'available',
            lessons: [
                { id: 'c13-desc', slug: 'overview', title: 'Course description & overview', anchor: 'description' },
                { id: 'c13-l1', slug: 'definition', title: '13.1 — Definition', anchor: 'lesson-1' },
                { id: 'c13-l2', slug: 'why-2026', title: '13.2 — Why it matters more in 2026 than in 2021', anchor: 'lesson-2' },
                { id: 'c13-l3', slug: 'procedure', title: '13.3 — Procedure', anchor: 'lesson-3' },
                { id: 'c13-l4', slug: 'lab', title: '13.4 — Lab', anchor: 'lesson-4' },
                { id: 'c13-l5', slug: 'mistakes', title: '13.5 — Mistakes', anchor: 'lesson-5' },
                { id: 'c13-l6', slug: 'scenario', title: '13.6 — Scenario', anchor: 'lesson-6' }
            ]
        },
        {
            id: 'capstone',
            slug: 'capstone',
            code: 'CAP',
            track: 'portfolio',
            title: 'Capstone — The Portfolio Defense',
            summary: 'A defensible operating record, not a plan. Six artifacts including a written falsification report.',
            hours: 100,
            prerequisite: 'all',
            file: 'courses/capstone.html',
            status: 'available',
            lessons: [
                { id: 'cap-desc', slug: 'overview', title: 'Capstone overview', anchor: 'description' },
                { id: 'cap-1', slug: 'artifact-1', title: 'Artifact 1 — Course 0 decision memo with actual costs', anchor: 'artifact-1' },
                { id: 'cap-2', slug: 'artifact-2', title: 'Artifact 2 — Three live sites, 30+ pages each', anchor: 'artifact-2' },
                { id: 'cap-3', slug: 'artifact-3', title: 'Artifact 3 — Twelve months of weekly search reads', anchor: 'artifact-3' },
                { id: 'cap-4', slug: 'artifact-4', title: 'Artifact 4 — Monetization record, value-per-session trended', anchor: 'artifact-4' },
                { id: 'cap-5', slug: 'artifact-5', title: 'Artifact 5 — Four quarterly governance reviews', anchor: 'artifact-5' },
                { id: 'cap-6', slug: 'artifact-6', title: 'Artifact 6 — Falsification report', anchor: 'artifact-6' }
            ]
        }
    ]
};

/* Flatten helpers used by the reader */
window.CURRICULUM.getSection = function (id) {
    return window.CURRICULUM.sections.find((s) => s.id === id || s.slug === id) || null;
};

window.CURRICULUM.allLessonIds = function () {
    const ids = [];
    window.CURRICULUM.sections.forEach((s) => {
        s.lessons.forEach((l) => ids.push(`${s.id}#${l.id}`));
    });
    return ids;
};
