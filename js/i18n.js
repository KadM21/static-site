/* ===================================================================
   Meta-Ω Library — i18n runtime
   -------------------------------------------------------------------
   * Default language: English ('en')
   * Startup resolution order:
       1. explicit ?lang=xx  in the query string
       2. saved choice       localStorage['omega-lang']
       3. browser language   navigator.languages (first supported match)
       4. fallback           'en'
   * Direction: 'ar' → rtl, everything else → ltr. Applied to <html>.
   * Translation is DOM-driven and idempotent:
       data-i18n="key"                → textContent
       data-i18n-html="key"           → innerHTML (allows <strong> etc.)
       data-i18n-attr="placeholder:key,title:key2"
   * Values support {placeholders}:  t('reader.of', { n: 3, total: 14 })
   * Book/chapter content itself is Arabic and is NEVER translated —
     it is always rendered dir="rtl" lang="ar" inside the reader.

   Public API: window.I18N
   =================================================================== */

(function () {
    'use strict';

    const STORAGE_KEY = 'omega-lang';
    const DEFAULT_LANG = 'en';
    const SUPPORTED = ['en', 'ar', 'fr'];
    const RTL_LANGS = ['ar', 'he', 'fa', 'ur'];

    let current = DEFAULT_LANG;
    const listeners = new Set();

    /* ------------------------- dictionaries ------------------------- */
    const DICT = {
        en: {
            'meta.title': 'Meta-Ω Library — The Comprehensive Wisdom',
            'meta.description':
                'Meta-Ω: a critical philosophical review of the Meta-X series. Twelve chapters per book, read in your browser, progress stored locally.',

            'lang.label': 'Language',
            'lang.en': 'English',
            'lang.ar': 'العربية',
            'lang.fr': 'Français',

            'nav.home': 'Home',
            'nav.library': 'Library',
            'nav.series': 'Series',
            'nav.access': 'Access',
            'nav.affiliates': 'Affiliates',
            'nav.resources': 'Resources',
            'nav.about': 'About',
            'nav.roadmap': 'Roadmap',
            'nav.contact': 'Contact',
            'nav.openLibrary': 'Open the library',
            'nav.backToSite': 'Back to site',
            'nav.menu': 'Menu',
            'nav.theme': 'Toggle theme',

            'hero.eyebrow': 'HumanIT · 2030B · verified {verified}',
            'hero.title': 'Meta-Ω — The Comprehensive Wisdom',
            'hero.subtitle':
                'A critical philosophical review of the Meta-X series. Not new information — a rigorous examination of its premises, purposes and limits.',
            'hero.ctaRead': 'Start reading — book one is free',
            'hero.ctaBrowse': 'Browse the library',
            'hero.statBooks': 'Books',
            'hero.statChapters': 'Chapters',
            'hero.statLang': 'Source language',
            'hero.statLangValue': 'Arabic (fully vocalised)',

            'intro.text':
                'Every book applies the same five-step method: a faithful presentation of what Meta-X claimed, an analysis of its hidden premises, criticism and scrutiny, philosophical deepening, and a witness from the Arabic intellectual tradition.',

            'library.title': 'The library',
            'library.subtitle': 'Three opening books · twelve chapters each · one continuous argument.',
            'library.open': 'Open',
            'library.locked': 'Locked',
            'library.unlock': 'Unlock',
            'library.chapters': '{n} chapters',
            'library.ready': '{n} ready',
            'library.hours': '{n} h',
            'library.book': 'Book {n}',

            'access.title': 'How access works',
            'access.subtitle':
                'Each book in a series unlocks differently. The rule is fixed and applies to every series in this library.',
            'access.free.name': 'Free',
            'access.free.rule': 'Book 1 — always free',
            'access.free.desc': 'Open it and read. No form, no account, no payment.',
            'access.quiz.name': 'Assessment',
            'access.quiz.rule': 'Book 2 — pass the QCM',
            'access.quiz.desc':
                'A multiple-choice wizard built from the first book. Score {pass}% or higher and the book unlocks on this device.',
            'access.affiliate.name': 'Affiliates',
            'access.affiliate.rule': 'Book 3 — refer {n} readers',
            'access.affiliate.desc':
                'Share your referral link. When {n} readers confirm through it, the book unlocks.',
            'access.purchase.name': 'Purchase',
            'access.purchase.rule': 'Book 4 and beyond — {price} BTC',
            'access.purchase.desc':
                'Pay in Bitcoin. The price is read live from the Binance public API and verified against your transaction.',
            'access.step': 'Step {n}',

            'gate.lockedTitle': 'This book is locked',
            'gate.freeTitle': 'Free access',
            'gate.freeBody': 'This is the first book of the series. It is free, permanently.',
            'gate.readNow': 'Read now',
            'gate.quizTitle': 'Unlock with the assessment',
            'gate.quizBody':
                'Answer the multiple-choice questions drawn from book one. You need {pass}% to pass. You may retry as often as you like.',
            'gate.quizStart': 'Start the assessment',
            'gate.quizRetry': 'Retry the assessment',
            'gate.affiliateTitle': 'Unlock with referrals',
            'gate.affiliateBody':
                'You need {n} confirmed referrals. You have {have}. Share your link below — confirmations are recorded on this device.',
            'gate.affiliateOpen': 'Open the affiliate panel',
            'gate.purchaseTitle': 'Unlock with Bitcoin',
            'gate.purchaseBody':
                'This book costs {price} BTC. Follow the step-by-step guide; the live BTC rate is fetched from Binance.',
            'gate.purchaseOpen': 'Open the purchase guide',
            'gate.unlocked': 'Unlocked',
            'gate.unlockedOn': 'Unlocked on {date}',
            'gate.prerequisite': 'Complete book {n} first.',

            'quiz.title': 'Assessment wizard',
            'quiz.demoNotice':
                'Demo question set. The final bank will be generated from the delivered chapters.',
            'quiz.question': 'Question {n} of {total}',
            'quiz.next': 'Next',
            'quiz.prev': 'Previous',
            'quiz.submit': 'Submit answers',
            'quiz.restart': 'Start over',
            'quiz.close': 'Close',
            'quiz.selectAnswer': 'Choose an answer to continue.',
            'quiz.resultPass': 'Passed — {score}%',
            'quiz.resultFail': 'Not passed — {score}%',
            'quiz.passBody': 'Book {n} is now unlocked on this device.',
            'quiz.failBody': 'You need {pass}%. Review the explanations and try again.',
            'quiz.explanation': 'Explanation',
            'quiz.yourAnswer': 'Your answer',
            'quiz.correctAnswer': 'Correct answer',
            'quiz.reviewTitle': 'Review',
            'quiz.goToBook': 'Open the book',

            'aff.title': 'Affiliate programme',
            'aff.subtitle':
                'Share your link. Each new reader who opens the library through it and confirms counts as one referral.',
            'aff.yourCode': 'Your referral code',
            'aff.yourLink': 'Your referral link',
            'aff.copy': 'Copy',
            'aff.copied': 'Copied',
            'aff.progress': '{have} of {need} referrals',
            'aff.confirmed': 'Confirmed referrals',
            'aff.pending': 'Pending',
            'aff.none': 'No referrals yet.',
            'aff.createCode': 'Create my referral code',
            'aff.referredBy': 'You arrived through referral code {code}.',
            'aff.confirmSelf': 'Confirm this referral',
            'aff.confirmed.toast': 'Referral confirmed. Thank you.',
            'aff.alreadyConfirmed': 'This referral is already confirmed.',
            'aff.ownCode': 'You cannot confirm your own referral code.',
            'aff.share': 'Share',
            'aff.reset': 'Reset my affiliate data',
            'aff.simulate': 'Simulate a referral (test)',
            'aff.localNotice':
                'Referrals are stored in IndexedDB on this device. This is a client-only demonstration of the mechanism.',
            'aff.date': 'Date',
            'aff.status': 'Status',
            'aff.source': 'Source',

            'btc.title': 'Buy this book with Bitcoin',
            'btc.subtitle': 'Step-by-step. The live rate comes from the Binance public API.',
            'btc.price': 'Price',
            'btc.liveRate': 'Live rate (Binance)',
            'btc.equivalent': '≈ {value} {fiat}',
            'btc.refresh': 'Refresh rate',
            'btc.fetching': 'Fetching the live rate…',
            'btc.error': 'Could not reach Binance. Check your connection and retry.',
            'btc.updated': 'Updated {time}',
            'btc.step1.title': 'Get a Bitcoin wallet',
            'btc.step1.body':
                'Install a self-custody wallet (BlueWallet, Sparrow, Muun) or use an exchange account you already control. Write your recovery phrase down on paper.',
            'btc.step2.title': 'Fund it with BTC',
            'btc.step2.body':
                'On Binance open Buy Crypto, purchase the amount shown above, then Withdraw to your wallet address on the Bitcoin network.',
            'btc.step3.title': 'Copy the payment address',
            'btc.step3.body':
                'Copy the destination address below exactly. Send the full amount in one transaction and keep the transaction ID (TXID).',
            'btc.step4.title': 'Send the payment',
            'btc.step4.body':
                'Choose a fee that confirms within an hour. Bitcoin transfers are irreversible — verify the address before you confirm.',
            'btc.step5.title': 'Submit your TXID',
            'btc.step5.body':
                'Paste the TXID here. Once verified, the book unlocks on this device and your receipt is stored locally.',
            'btc.address': 'Payment address',
            'btc.txid': 'Transaction ID (TXID)',
            'btc.txidPlaceholder': 'e.g. 4a5e1e4baab89f3a32518a88…',
            'btc.verify': 'Verify and unlock',
            'btc.verifying': 'Verifying…',
            'btc.invalidTxid': 'That does not look like a Bitcoin TXID (64 hexadecimal characters).',
            'btc.verified': 'Payment recorded. The book is unlocked on this device.',
            'btc.demoNotice':
                'Demonstration flow: the rate is genuinely live from Binance, the TXID is validated for format and stored locally. No custody, no server, no funds are moved by this page.',
            'btc.network': 'Network',
            'btc.networkValue': 'Bitcoin (BTC) — mainnet',

            'reader.welcome': 'Welcome to the Meta-Ω library',
            'reader.welcomeBody':
                'Pick a book on the {side} to begin. Book one is free; the others unlock through the assessment, referrals, or Bitcoin.',
            'reader.side.left': 'left',
            'reader.side.right': 'right',
            'reader.searchPlaceholder': 'Search chapters…',
            'reader.noResults': 'No chapter matches that search.',
            'reader.chapter': 'Chapter',
            'reader.cover': 'Cover',
            'reader.toc': 'Contents',
            'reader.intro': 'Introduction',
            'reader.outro': 'Conclusion',
            'reader.appendix': 'Appendix',
            'reader.upcoming': 'Upcoming',
            'reader.upcomingBody':
                'This chapter is listed in the book’s contents but has not been delivered yet. It will appear here as soon as its source file is published.',
            'reader.markComplete': 'Mark as read',
            'reader.markedComplete': 'Read',
            'reader.bookmark': 'Bookmark',
            'reader.bookmarked': 'Bookmarked',
            'reader.notes': 'Notes',
            'reader.notesFor': 'Notes for',
            'reader.notesPlaceholder': 'Your thoughts, objections, quotations… stored on this device only.',
            'reader.noNotes': 'No notes yet',
            'reader.saved': 'Saved',
            'reader.prev': 'Previous',
            'reader.next': 'Next',
            'reader.minutes': '{n} min read',
            'reader.progress': '{done} of {total} chapters read',
            'reader.continue': 'Continue where you left off',
            'reader.continueAt': 'Resume: {title}',
            'reader.dismiss': 'Dismiss',
            'reader.loading': 'Loading…',
            'reader.loadError': 'Could not load this chapter.',
            'reader.retry': 'Retry',
            'reader.library': 'Library',
            'reader.myLibrary': 'My library',
            'reader.bookmarksNotes': 'Bookmarks & notes',
            'reader.bookmarks': 'Bookmarks',
            'reader.noBookmarks': 'No bookmarks yet.',
            'reader.export': 'Export my data',
            'reader.import': 'Import data',
            'reader.wipe': 'Erase all data',
            'reader.wipeConfirm': 'Erase all local progress, notes, unlocks and referrals?',
            'reader.imported': 'Data imported.',
            'reader.importError': 'That file is not a valid export.',
            'reader.arabicNotice': 'Source text is in Arabic and is displayed right-to-left.',
            'reader.openInLibrary': 'Open in the library',

            'track.foundation': 'Foundations',
            'track.systems': 'Systems',
            'track.ethics': 'Ethics',

            'roadmap.title': 'What comes next',
            'roadmap.subtitle':
                'The three opening books are structured; their chapters arrive in batches. Everything already declared in each book’s contents is visible as an upcoming chapter.',
            'roadmap.delivered': 'Delivered',
            'roadmap.structured': 'Structured',
            'roadmap.upcoming': 'Upcoming',

            'about.title': 'The ethical covenant',
            'about.body':
                'No militarisation of science. No violating exploitation of life. Philosophical criticism must fortify values by proof, not dissolve them.',

            'contact.title': 'Read it, then judge it',
            'contact.body':
                'Book one is free and complete in structure. Read it, then decide whether this critical track deserves to continue.',
            'contact.cta': 'Open book one',

            'footer.rights': '© {year} Meta-Ω · HumanIT department · 2030B programme.',
            'footer.localFirst': 'Local-first: your progress never leaves this device.',
            'footer.builtWith': 'Static site · no server · no tracking.',

            'common.close': 'Close',
            'common.cancel': 'Cancel',
            'common.confirm': 'Confirm',
            'common.back': 'Back',
            'common.done': 'Done',
            'common.of': 'of',
            'common.free': 'Free',
            'common.new': 'New',
            'common.soon': 'Soon',
            'common.copyFailed': 'Copy failed — select the text manually.',
            'common.delete': 'Delete',

            /* account & cloud sync (only shown when the API is reachable) */
            'account.title': 'Your account',
            'account.eyebrow': 'Optional cloud sync',
            'account.signIn': 'Sign in',
            'account.signOut': 'Sign out',
            'account.signedOut': 'Signed out.',
            'account.reader': 'Reader',
            'account.lead':
                'The library works perfectly without an account. Signing in only adds a backup and carries your unlocks between devices.',
            'account.benefit.devices': 'Read on your phone and laptop with the same unlocks',
            'account.benefit.backup': 'Progress, notes and bookmarks survive a cleared browser',
            'account.benefit.referrals': 'Referrals counted server-side, so the gate is fair',
            'account.benefit.site': 'Publish your notes at name.metax.academy',
            'account.withGoogle': 'Continue with Google',
            'account.withGithub': 'Continue with GitHub',
            'account.privacy': 'We store your email, name and reading data. Export or delete it at any time.',
            'account.welcome': 'Signed in — your unlocks are syncing.',
            'account.signInFailed': 'Sign-in did not complete. Please try again.',
            'account.error': 'Something went wrong. Please try again.',

            'account.tab.account': 'Account',
            'account.tab.files': 'Files',
            'account.tab.site': 'Site',
            'account.tab.keys': 'API keys',
            'account.tab.data': 'Your data',

            'account.unlocks': 'Unlocked books',
            'account.noUnlocks': 'No unlocks stored yet.',
            'account.referrals': 'Referrals',
            'account.referralsCounted': 'confirmed referrals',
            'account.getCode': 'Get my referral link',
            'account.codeReady': 'Referral link ready.',
            'account.copied': 'Copied.',
            'account.backup': 'Backup',
            'account.backupHint': 'Send this device’s reading data to your account.',
            'account.backupNow': 'Back up now',
            'account.backedUp': 'Backed up.',
            'account.restore': 'Restore',
            'account.restoreConfirm': 'Restore the cloud backup into this browser? Existing entries with the same key are overwritten.',
            'account.restored': 'Restored from your backup.',
            'account.nothingToRestore': 'No backup found yet.',

            'account.upload': 'Upload Markdown',
            'account.uploadHint': '.md, .markdown or .txt — up to 10 MB each.',
            'account.choose': 'Choose files',
            'account.files': 'Your files',
            'account.noFiles': 'Nothing uploaded yet.',
            'account.uploaded': '{n} file(s) uploaded.',
            'account.uploadFailed': 'Upload failed.',

            'account.newSite': 'Claim a subdomain',
            'account.siteHint': 'Your uploaded Markdown becomes a readable page at this address.',
            'account.siteName': 'Site title (optional)',
            'account.create': 'Create',
            'account.sites': 'Your sites',
            'account.noSites': 'No subdomain claimed yet.',
            'account.siteCreated': 'Subdomain created.',
            'account.deleteSiteConfirm': 'Delete {name}.metax.academy?',

            'account.newKey': 'Create an API key',
            'account.keyHint': 'For scripts and integrations. Shown once, then stored only as a hash.',
            'account.keyName': 'What is it for?',
            'account.keyOnce': 'Copy this key now — it is never shown again.',
            'account.keys': 'Your keys',
            'account.noKeys': 'No keys yet.',
            'account.revoke': 'Revoke',
            'account.revoked': 'revoked',
            'account.revokeConfirm': 'Revoke this key? Anything using it stops working immediately.',

            'account.export': 'Export your data',
            'account.exportHint': 'Everything we hold about your account, as one JSON file.',
            'account.download': 'Download JSON',
            'account.deleteAccount': 'Delete your account',
            'account.deleteHint': 'Removes your account, files, sites and unlocks from our servers. This cannot be undone.',
            'account.deleteForever': 'Delete permanently',
            'account.deletePrompt': 'Type DELETE to confirm permanent deletion.',
            'account.deleteAborted': 'Deletion cancelled.',
            'account.deleted': 'Your account has been deleted.'
        },

        ar: {
            'meta.title': 'مَكْتَبَةُ Meta-Ω — الْحِكْمَةُ الْجَامِعَةُ',
            'meta.description':
                'Meta-Ω: مُرَاجَعَةٌ فَلْسَفِيَّةٌ نَقْدِيَّةٌ لِسِلْسِلَةِ Meta-X. اثْنَا عَشَرَ فَصْلًا لِكُلِّ كِتَابٍ، تُقْرَأُ فِي مُتَصَفِّحِكَ، وَتَقَدُّمُكَ مَحْفُوظٌ مَحَلِّيًّا.',

            'lang.label': 'اللُّغَة',
            'lang.en': 'English',
            'lang.ar': 'العربية',
            'lang.fr': 'Français',

            'nav.home': 'الرَّئِيسَة',
            'nav.library': 'الْمَكْتَبَة',
            'nav.series': 'السِّلْسِلَة',
            'nav.access': 'الْوُصُول',
            'nav.affiliates': 'الْإِحَالَات',
            'nav.resources': 'الْمَوَارِد',
            'nav.about': 'عَنِ الْمَشْرُوع',
            'nav.roadmap': 'خَرِيطَةُ الطَّرِيق',
            'nav.contact': 'تَوَاصُل',
            'nav.openLibrary': 'افْتَحِ الْمَكْتَبَة',
            'nav.backToSite': 'عَوْدَةٌ إِلَى الْمَوْقِع',
            'nav.menu': 'الْقَائِمَة',
            'nav.theme': 'تَغْيِيرُ الْمَظْهَر',

            'hero.eyebrow': 'HumanIT · 2030B · مُوَثَّقٌ {verified}',
            'hero.title': 'Meta-Ω — الْحِكْمَةُ الْجَامِعَةُ',
            'hero.subtitle':
                'مُرَاجَعَةٌ فَلْسَفِيَّةٌ نَقْدِيَّةٌ لِسِلْسِلَةِ Meta-X. لَا تُضِيفُ مَعْلُومَةً جَدِيدَةً، بَلْ تُمَحِّصُ مُقَدَّمَاتِهَا وَمَقَاصِدَهَا وَحُدُودَهَا.',
            'hero.ctaRead': 'ابْدَأِ الْقِرَاءَة — الْكِتَابُ الْأَوَّلُ مَجَّانًا',
            'hero.ctaBrowse': 'تَصَفَّحِ الْمَكْتَبَة',
            'hero.statBooks': 'الْكُتُب',
            'hero.statChapters': 'الْفُصُول',
            'hero.statLang': 'لُغَةُ الْأَصْل',
            'hero.statLangValue': 'الْعَرَبِيَّةُ (مَشْكُولَةٌ كَامِلًا)',

            'intro.text':
                'كُلُّ كِتَابٍ يَسِيرُ عَلَى الْمَنْهَجِ الْخُمَاسِيِّ نَفْسِهِ: عَرْضٌ وَفِيقٌ لِمَا قَالَتْهُ Meta-X، وَتَحْلِيلٌ لِمُقَدَّمَاتِهِ الْخَفِيَّةِ، وَنَقْدٌ وَتَمْحِيصٌ، وَتَعْمِيقٌ فَلْسَفِيٌّ، وَشَاهِدٌ مِنَ التُّرَاثِ الْعَرَبِيِّ.',

            'library.title': 'الْمَكْتَبَة',
            'library.subtitle': 'ثَلَاثَةُ كُتُبٍ افْتِتَاحِيَّةٍ · اثْنَا عَشَرَ فَصْلًا لِكُلٍّ · حُجَّةٌ وَاحِدَةٌ مُتَّصِلَةٌ.',
            'library.open': 'افْتَح',
            'library.locked': 'مُقْفَل',
            'library.unlock': 'فَتْح',
            'library.chapters': '{n} فَصْلًا',
            'library.ready': '{n} جَاهِزَة',
            'library.hours': '{n} سَاعَة',
            'library.book': 'الْكِتَابُ {n}',

            'access.title': 'كَيْفَ يَكُونُ الْوُصُول',
            'access.subtitle':
                'لِكُلِّ كِتَابٍ فِي السِّلْسِلَةِ بَابُهُ. وَالْقَاعِدَةُ ثَابِتَةٌ تَنْطَبِقُ عَلَى كُلِّ سِلْسِلَةٍ فِي هَذِهِ الْمَكْتَبَةِ.',
            'access.free.name': 'مَجَّانِيٌّ',
            'access.free.rule': 'الْكِتَابُ الْأَوَّلُ — مَجَّانًا دَائِمًا',
            'access.free.desc': 'افْتَحْهُ وَاقْرَأْ. لَا اسْتِمَارَةَ وَلَا حِسَابَ وَلَا دَفْعَ.',
            'access.quiz.name': 'اخْتِبَارٌ',
            'access.quiz.rule': 'الْكِتَابُ الثَّانِي — انْجَحْ فِي الِاخْتِبَار',
            'access.quiz.desc':
                'مُعَالِجُ أَسْئِلَةٍ مُتَعَدِّدَةِ الْخِيَارَاتِ مَبْنِيٌّ عَلَى الْكِتَابِ الْأَوَّلِ. احْصُلْ عَلَى {pass}% أَوْ أَكْثَرَ يُفْتَحُ لَكَ الْكِتَابُ عَلَى هَذَا الْجِهَازِ.',
            'access.affiliate.name': 'إِحَالَاتٌ',
            'access.affiliate.rule': 'الْكِتَابُ الثَّالِثُ — أَحِلْ {n} قُرَّاءَ',
            'access.affiliate.desc':
                'شَارِكْ رَابِطَ إِحَالَتِكَ. فَإِذَا أَكَّدَ {n} قُرَّاءَ عَبْرَهُ انْفَتَحَ الْكِتَابُ.',
            'access.purchase.name': 'شِرَاءٌ',
            'access.purchase.rule': 'الْكِتَابُ الرَّابِعُ وَمَا بَعْدَهُ — {price} BTC',
            'access.purchase.desc':
                'الدَّفْعُ بِالْبِتْكُوين. وَالسِّعْرُ يُقْرَأُ حَيًّا مِنْ وَاجِهَةِ Binance الْعَامَّةِ وَيُطَابَقُ بِمُعَامَلَتِكَ.',
            'access.step': 'الْخُطْوَةُ {n}',

            'gate.lockedTitle': 'هَذَا الْكِتَابُ مُقْفَلٌ',
            'gate.freeTitle': 'وُصُولٌ مَجَّانِيٌّ',
            'gate.freeBody': 'هَذَا هُوَ الْكِتَابُ الْأَوَّلُ مِنَ السِّلْسِلَةِ، وَهُوَ مَجَّانِيٌّ دَائِمًا.',
            'gate.readNow': 'اقْرَأِ الْآن',
            'gate.quizTitle': 'الْفَتْحُ بِالِاخْتِبَار',
            'gate.quizBody':
                'أَجِبْ عَنِ الْأَسْئِلَةِ الْمَأْخُوذَةِ مِنَ الْكِتَابِ الْأَوَّلِ. تَحْتَاجُ {pass}% لِلنَّجَاحِ، وَلَكَ أَنْ تُعِيدَ الْمُحَاوَلَةَ كَمَا تَشَاءُ.',
            'gate.quizStart': 'ابْدَأِ الِاخْتِبَار',
            'gate.quizRetry': 'أَعِدِ الِاخْتِبَار',
            'gate.affiliateTitle': 'الْفَتْحُ بِالْإِحَالَات',
            'gate.affiliateBody':
                'تَحْتَاجُ {n} إِحَالَاتٍ مُؤَكَّدَةً، وَلَدَيْكَ {have}. شَارِكْ رَابِطَكَ أَدْنَاهُ — وَالتَّأْكِيدَاتُ تُسَجَّلُ عَلَى هَذَا الْجِهَازِ.',
            'gate.affiliateOpen': 'افْتَحْ لَوْحَةَ الْإِحَالَات',
            'gate.purchaseTitle': 'الْفَتْحُ بِالْبِتْكُوين',
            'gate.purchaseBody':
                'ثَمَنُ هَذَا الْكِتَابِ {price} BTC. اتَّبِعِ الدَّلِيلَ خُطْوَةً خُطْوَةً، وَالسِّعْرُ الْحَيُّ يُجْلَبُ مِنْ Binance.',
            'gate.purchaseOpen': 'افْتَحْ دَلِيلَ الشِّرَاء',
            'gate.unlocked': 'مَفْتُوحٌ',
            'gate.unlockedOn': 'فُتِحَ فِي {date}',
            'gate.prerequisite': 'أَتْمِمِ الْكِتَابَ {n} أَوَّلًا.',

            'quiz.title': 'مُعَالِجُ الِاخْتِبَار',
            'quiz.demoNotice': 'مَجْمُوعَةُ أَسْئِلَةٍ تَجْرِيبِيَّةٌ. وَبَنْكُ الْأَسْئِلَةِ النِّهَائِيُّ سَيُوَلَّدُ مِنَ الْفُصُولِ الْمُسَلَّمَةِ.',
            'quiz.question': 'السُّؤَالُ {n} مِنْ {total}',
            'quiz.next': 'التَّالِي',
            'quiz.prev': 'السَّابِق',
            'quiz.submit': 'أَرْسِلِ الْأَجْوِبَة',
            'quiz.restart': 'ابْدَأْ مِنْ جَدِيد',
            'quiz.close': 'إِغْلَاق',
            'quiz.selectAnswer': 'اخْتَرْ جَوَابًا لِتُكْمِل.',
            'quiz.resultPass': 'نَجَحْتَ — {score}%',
            'quiz.resultFail': 'لَمْ تَنْجَحْ — {score}%',
            'quiz.passBody': 'فُتِحَ الْكِتَابُ {n} عَلَى هَذَا الْجِهَاز.',
            'quiz.failBody': 'تَحْتَاجُ {pass}%. رَاجِعِ التَّفْسِيرَاتِ ثُمَّ أَعِدِ الْمُحَاوَلَة.',
            'quiz.explanation': 'التَّفْسِير',
            'quiz.yourAnswer': 'جَوَابُك',
            'quiz.correctAnswer': 'الْجَوَابُ الصَّحِيح',
            'quiz.reviewTitle': 'الْمُرَاجَعَة',
            'quiz.goToBook': 'افْتَحِ الْكِتَاب',

            'aff.title': 'بَرْنَامَجُ الْإِحَالَات',
            'aff.subtitle':
                'شَارِكْ رَابِطَكَ. وَكُلُّ قَارِئٍ جَدِيدٍ يَفْتَحُ الْمَكْتَبَةَ عَبْرَهُ وَيُؤَكِّدُ يُحْسَبُ إِحَالَةً وَاحِدَةً.',
            'aff.yourCode': 'رَمْزُ إِحَالَتِك',
            'aff.yourLink': 'رَابِطُ إِحَالَتِك',
            'aff.copy': 'انْسَخ',
            'aff.copied': 'نُسِخَ',
            'aff.progress': '{have} مِنْ {need} إِحَالَات',
            'aff.confirmed': 'الْإِحَالَاتُ الْمُؤَكَّدَة',
            'aff.pending': 'مُعَلَّقَة',
            'aff.none': 'لَا إِحَالَاتَ بَعْد.',
            'aff.createCode': 'أَنْشِئْ رَمْزَ إِحَالَتِي',
            'aff.referredBy': 'وَصَلْتَ عَبْرَ رَمْزِ الْإِحَالَةِ {code}.',
            'aff.confirmSelf': 'أَكِّدْ هَذِهِ الْإِحَالَة',
            'aff.confirmed.toast': 'تَأَكَّدَتِ الْإِحَالَة. شُكْرًا لَك.',
            'aff.alreadyConfirmed': 'هَذِهِ الْإِحَالَةُ مُؤَكَّدَةٌ سَابِقًا.',
            'aff.ownCode': 'لَا يُمْكِنُكَ تَأْكِيدُ رَمْزِ إِحَالَتِكَ نَفْسِه.',
            'aff.share': 'شَارِك',
            'aff.reset': 'أَعِدْ تَعْيِينَ بَيَانَاتِ إِحَالَاتِي',
            'aff.simulate': 'مُحَاكَاةُ إِحَالَةٍ (لِلِاخْتِبَار)',
            'aff.localNotice':
                'الْإِحَالَاتُ مَحْفُوظَةٌ فِي IndexedDB عَلَى هَذَا الْجِهَازِ. وَهَذَا بَيَانٌ عَمَلِيٌّ لِلْآلِيَّةِ مِنْ جِهَةِ الْعَمِيلِ فَقَطْ.',
            'aff.date': 'التَّارِيخ',
            'aff.status': 'الْحَالَة',
            'aff.source': 'الْمَصْدَر',

            'btc.title': 'اشْتَرِ هَذَا الْكِتَابَ بِالْبِتْكُوين',
            'btc.subtitle': 'خُطْوَةً خُطْوَةً. وَالسِّعْرُ الْحَيُّ مِنْ وَاجِهَةِ Binance الْعَامَّة.',
            'btc.price': 'الثَّمَن',
            'btc.liveRate': 'السِّعْرُ الْحَيُّ (Binance)',
            'btc.equivalent': '≈ {value} {fiat}',
            'btc.refresh': 'حَدِّثِ السِّعْر',
            'btc.fetching': 'جَلْبُ السِّعْرِ الْحَيِّ…',
            'btc.error': 'تَعَذَّرَ الْوُصُولُ إِلَى Binance. تَحَقَّقْ مِنَ اتِّصَالِكَ وَأَعِدِ الْمُحَاوَلَة.',
            'btc.updated': 'حُدِّثَ {time}',
            'btc.step1.title': 'احْصُلْ عَلَى مِحْفَظَةِ بِتْكُوين',
            'btc.step1.body':
                'نَصِّبْ مِحْفَظَةً ذَاتِيَّةَ الْحِفْظِ (BlueWallet أَوْ Sparrow أَوْ Muun) أَوِ اسْتَخْدِمْ حِسَابَ مَنَصَّةٍ تَمْلِكُ التَّحَكُّمَ فِيهِ. وَاكْتُبْ عِبَارَةَ الِاسْتِعَادَةِ عَلَى وَرَقٍ.',
            'btc.step2.title': 'مَوِّلْهَا بِالْبِتْكُوين',
            'btc.step2.body':
                'فِي Binance افْتَحْ Buy Crypto، وَاشْتَرِ الْمِقْدَارَ الْمَذْكُورَ أَعْلَاهُ، ثُمَّ Withdraw إِلَى عُنْوَانِ مِحْفَظَتِكَ عَلَى شَبَكَةِ الْبِتْكُوين.',
            'btc.step3.title': 'انْسَخْ عُنْوَانَ الدَّفْع',
            'btc.step3.body':
                'انْسَخِ الْعُنْوَانَ أَدْنَاهُ بِدِقَّةٍ. وَأَرْسِلِ الْمَبْلَغَ كَامِلًا فِي مُعَامَلَةٍ وَاحِدَةٍ، وَاحْفَظْ مُعَرِّفَ الْمُعَامَلَةِ (TXID).',
            'btc.step4.title': 'أَرْسِلِ الدَّفْعَة',
            'btc.step4.body':
                'اخْتَرْ رَسْمًا يُؤَكِّدُ خِلَالَ سَاعَةٍ. وَتَحْوِيلَاتُ الْبِتْكُوينِ لَا تُرَدُّ — فَتَحَقَّقْ مِنَ الْعُنْوَانِ قَبْلَ التَّأْكِيد.',
            'btc.step5.title': 'أَرْسِلْ مُعَرِّفَ الْمُعَامَلَة',
            'btc.step5.body':
                'الْصِقِ الـ TXID هُنَا. فَإِذَا تَحَقَّقَ انْفَتَحَ الْكِتَابُ عَلَى هَذَا الْجِهَازِ وَحُفِظَ إِيصَالُكَ مَحَلِّيًّا.',
            'btc.address': 'عُنْوَانُ الدَّفْع',
            'btc.txid': 'مُعَرِّفُ الْمُعَامَلَةِ (TXID)',
            'btc.txidPlaceholder': 'مِثَال: 4a5e1e4baab89f3a32518a88…',
            'btc.verify': 'تَحَقَّقْ وَافْتَح',
            'btc.verifying': 'جَارِي التَّحَقُّق…',
            'btc.invalidTxid': 'هَذَا لَا يُشْبِهُ مُعَرِّفَ مُعَامَلَةِ بِتْكُوين (٦٤ حَرْفًا سِتَّ عَشْرِيًّا).',
            'btc.verified': 'سُجِّلَ الدَّفْع. الْكِتَابُ مَفْتُوحٌ عَلَى هَذَا الْجِهَاز.',
            'btc.demoNotice':
                'مَسَارٌ تَوْضِيحِيٌّ: السِّعْرُ حَيٌّ فِعْلًا مِنْ Binance، وَالـ TXID يُتَحَقَّقُ مِنْ صِيغَتِهِ وَيُحْفَظُ مَحَلِّيًّا. لَا حِفْظَ لِأَمْوَالٍ وَلَا خَادِمَ وَلَا تَحْوِيلَ يَجْرِي مِنْ هَذِهِ الصَّفْحَة.',
            'btc.network': 'الشَّبَكَة',
            'btc.networkValue': 'الْبِتْكُوين (BTC) — الشَّبَكَةُ الرَّئِيسَة',

            'reader.welcome': 'مَرْحَبًا بِكَ فِي مَكْتَبَةِ Meta-Ω',
            'reader.welcomeBody':
                'اخْتَرْ كِتَابًا مِنَ الْ{side} لِتَبْدَأَ. الْكِتَابُ الْأَوَّلُ مَجَّانِيٌّ، وَالْبَاقِي يُفْتَحُ بِالِاخْتِبَارِ أَوِ الْإِحَالَاتِ أَوِ الْبِتْكُوين.',
            'reader.side.left': 'يَسَار',
            'reader.side.right': 'يَمِين',
            'reader.searchPlaceholder': 'ابْحَثْ فِي الْفُصُول…',
            'reader.noResults': 'لَا فَصْلَ يُطَابِقُ هَذَا الْبَحْث.',
            'reader.chapter': 'فَصْل',
            'reader.cover': 'الْغِلَاف',
            'reader.toc': 'الْفِهْرِس',
            'reader.intro': 'الْمُقَدِّمَة',
            'reader.outro': 'الْخَاتِمَة',
            'reader.appendix': 'مُلْحَق',
            'reader.upcoming': 'قَادِم',
            'reader.upcomingBody':
                'هَذَا الْفَصْلُ مَذْكُورٌ فِي فِهْرِسِ الْكِتَابِ وَلَمْ يُسَلَّمْ بَعْدُ. وَسَيَظْهَرُ هُنَا حِينَ يُنْشَرُ مِلَفُّ أَصْلِه.',
            'reader.markComplete': 'عَلِّمْ كَمَقْرُوء',
            'reader.markedComplete': 'مَقْرُوء',
            'reader.bookmark': 'عَلَامَة',
            'reader.bookmarked': 'مُعَلَّم',
            'reader.notes': 'مُلَاحَظَات',
            'reader.notesFor': 'مُلَاحَظَاتٌ عَلَى',
            'reader.notesPlaceholder': 'أَفْكَارُكَ وَاعْتِرَاضَاتُكَ وَاقْتِبَاسَاتُكَ… مَحْفُوظَةٌ عَلَى هَذَا الْجِهَازِ فَقَط.',
            'reader.noNotes': 'لَا مُلَاحَظَاتَ بَعْد',
            'reader.saved': 'حُفِظَ',
            'reader.prev': 'السَّابِق',
            'reader.next': 'التَّالِي',
            'reader.minutes': '{n} د قِرَاءَة',
            'reader.progress': '{done} مِنْ {total} فَصْلًا مَقْرُوءَة',
            'reader.continue': 'وَاصِلْ مِنْ حَيْثُ تَوَقَّفْت',
            'reader.continueAt': 'مُوَاصَلَة: {title}',
            'reader.dismiss': 'إِخْفَاء',
            'reader.loading': 'جَارِي التَّحْمِيل…',
            'reader.loadError': 'تَعَذَّرَ تَحْمِيلُ هَذَا الْفَصْل.',
            'reader.retry': 'أَعِدِ الْمُحَاوَلَة',
            'reader.library': 'الْمَكْتَبَة',
            'reader.myLibrary': 'مَكْتَبَتِي',
            'reader.bookmarksNotes': 'الْعَلَامَاتُ وَالْمُلَاحَظَات',
            'reader.bookmarks': 'الْعَلَامَات',
            'reader.noBookmarks': 'لَا عَلَامَاتَ بَعْد.',
            'reader.export': 'صَدِّرْ بَيَانَاتِي',
            'reader.import': 'اسْتَوْرِدْ بَيَانَات',
            'reader.wipe': 'امْحُ كُلَّ الْبَيَانَات',
            'reader.wipeConfirm': 'أَتَمْحُو كُلَّ التَّقَدُّمِ وَالْمُلَاحَظَاتِ وَالْفُتُوحِ وَالْإِحَالَاتِ الْمَحَلِّيَّةِ؟',
            'reader.imported': 'اسْتُورِدَتِ الْبَيَانَات.',
            'reader.importError': 'هَذَا الْمِلَفُّ لَيْسَ تَصْدِيرًا صَحِيحًا.',
            'reader.arabicNotice': 'نَصُّ الْأَصْلِ بِالْعَرَبِيَّةِ وَيُعْرَضُ مِنَ الْيَمِينِ إِلَى الْيَسَار.',
            'reader.openInLibrary': 'افْتَحْ فِي الْمَكْتَبَة',

            'track.foundation': 'الْأُصُول',
            'track.systems': 'الْأَنْظِمَة',
            'track.ethics': 'الْأَخْلَاق',

            'roadmap.title': 'مَا يَأْتِي بَعْد',
            'roadmap.subtitle':
                'الْكُتُبُ الثَّلَاثَةُ الِافْتِتَاحِيَّةُ مَبْنِيَّةٌ، وَفُصُولُهَا تَصِلُ عَلَى دَفَعَاتٍ. وَكُلُّ مَا أُعْلِنَ فِي فِهْرِسِ كِتَابٍ ظَاهِرٌ كَفَصْلٍ قَادِمٍ.',
            'roadmap.delivered': 'مُسَلَّم',
            'roadmap.structured': 'مَبْنِيّ',
            'roadmap.upcoming': 'قَادِم',

            'about.title': 'الْعَهْدُ الْأَخْلَاقِيُّ',
            'about.body':
                'لَا تَسْخِيرَ لِلْعِلْمِ عَسْكَرِيًّا، وَلَا اسْتِثْمَارَ لِلْحَيَاةِ اسْتِثْمَارًا مُنْتَهِكًا. وَالنَّقْدُ الْفَلْسَفِيُّ يُحَصِّنُ الْقِيَمَ بِالْبَرْهَانِ وَلَا يُفَكِّكُهَا.',

            'contact.title': 'اقْرَأْهُ ثُمَّ احْكُمْ عَلَيْه',
            'contact.body':
                'الْكِتَابُ الْأَوَّلُ مَجَّانِيٌّ وَتَامُّ الْبِنْيَةِ. اقْرَأْهُ ثُمَّ قَرِّرْ هَلْ يَسْتَحِقُّ هَذَا الْمَسَارُ النَّقْدِيُّ أَنْ يَسْتَمِرّ.',
            'contact.cta': 'افْتَحِ الْكِتَابَ الْأَوَّل',

            'footer.rights': '© {year} Meta-Ω · قِسْمُ HumanIT · بَرْنَامَجُ 2030B.',
            'footer.localFirst': 'مَحَلِّيٌّ أَوَّلًا: تَقَدُّمُكَ لَا يُفَارِقُ هَذَا الْجِهَاز.',
            'footer.builtWith': 'مَوْقِعٌ سَاكِنٌ · بِلَا خَادِمٍ · بِلَا تَتَبُّع.',

            'common.close': 'إِغْلَاق',
            'common.cancel': 'إِلْغَاء',
            'common.confirm': 'تَأْكِيد',
            'common.back': 'رُجُوع',
            'common.done': 'تَمّ',
            'common.of': 'مِنْ',
            'common.free': 'مَجَّانًا',
            'common.new': 'جَدِيد',
            'common.soon': 'قَرِيبًا',
            'common.copyFailed': 'تَعَذَّرَ النَّسْخ — حَدِّدِ النَّصَّ يَدَوِيًّا.',
            'common.delete': 'حَذْف',

            /* الحِسَاب والمُزَامَنَة السَّحَابِيَّة */
            'account.title': 'حِسَابُك',
            'account.eyebrow': 'مُزَامَنَةٌ سَحَابِيَّةٌ اخْتِيَارِيَّة',
            'account.signIn': 'تَسْجِيلُ الدُّخُول',
            'account.signOut': 'تَسْجِيلُ الخُرُوج',
            'account.signedOut': 'تَمَّ تَسْجِيلُ الخُرُوج.',
            'account.reader': 'قَارِئ',
            'account.lead':
                'المَكْتَبَةُ تَعْمَلُ تَمَامًا بِلَا حِسَاب. تَسْجِيلُ الدُّخُولِ يُضِيفُ نُسْخَةً احْتِيَاطِيَّةً وَيَنْقُلُ فُتُوحَكَ بَيْنَ أَجْهِزَتِك.',
            'account.benefit.devices': 'اقْرَأْ عَلَى هَاتِفِكَ وَحَاسِبِكَ بِنَفْسِ الفُتُوح',
            'account.benefit.backup': 'التَّقَدُّمُ وَالمُلَاحَظَاتُ وَالعَلَامَاتُ تَبْقَى بَعْدَ مَحْوِ المُتَصَفِّح',
            'account.benefit.referrals': 'الإِحَالَاتُ تُحْسَبُ فِي الخَادِمِ فَالبَوَّابَةُ عَادِلَة',
            'account.benefit.site': 'انْشُرْ مُلَاحَظَاتِكَ عَلَى name.metax.academy',
            'account.withGoogle': 'المُتَابَعَةُ بِـ Google',
            'account.withGithub': 'المُتَابَعَةُ بِـ GitHub',
            'account.privacy': 'نَحْفَظُ بَرِيدَكَ وَاسْمَكَ وَبَيَانَاتِ قِرَاءَتِك. يُمْكِنُكَ تَصْدِيرُهَا أَوْ حَذْفُهَا مَتَى شِئْت.',
            'account.welcome': 'تَمَّ الدُّخُول — تُزَامَنُ فُتُوحُك.',
            'account.signInFailed': 'لَمْ يَكْتَمِلْ تَسْجِيلُ الدُّخُول. حَاوِلْ مَرَّةً أُخْرَى.',
            'account.error': 'حَدَثَ خَطَأٌ. حَاوِلْ مَرَّةً أُخْرَى.',

            'account.tab.account': 'الحِسَاب',
            'account.tab.files': 'المِلَفَّات',
            'account.tab.site': 'المَوْقِع',
            'account.tab.keys': 'مَفَاتِيحُ API',
            'account.tab.data': 'بَيَانَاتُك',

            'account.unlocks': 'الكُتُبُ المَفْتُوحَة',
            'account.noUnlocks': 'لَا فُتُوحَ مَحْفُوظَةً بَعْد.',
            'account.referrals': 'الإِحَالَات',
            'account.referralsCounted': 'إِحَالَةً مُؤَكَّدَة',
            'account.getCode': 'اطْلُبْ رَابِطَ إِحَالَتِي',
            'account.codeReady': 'رَابِطُ الإِحَالَةِ جَاهِز.',
            'account.copied': 'تَمَّ النَّسْخ.',
            'account.backup': 'النُّسْخَةُ الاحْتِيَاطِيَّة',
            'account.backupHint': 'أَرْسِلْ بَيَانَاتِ القِرَاءَةِ مِنْ هَذَا الجِهَازِ إِلَى حِسَابِك.',
            'account.backupNow': 'انْسَخِ الآن',
            'account.backedUp': 'تَمَّ النَّسْخُ الاحْتِيَاطِيّ.',
            'account.restore': 'الاسْتِعَادَة',
            'account.restoreConfirm': 'أَتَسْتَعِيدُ النُّسْخَةَ السَّحَابِيَّةَ إِلَى هَذَا المُتَصَفِّح؟ سَتُسْتَبْدَلُ المُدْخَلَاتُ المُتَشَابِهَة.',
            'account.restored': 'تَمَّتِ الاسْتِعَادَةُ مِنْ نُسْخَتِك.',
            'account.nothingToRestore': 'لَا تُوجَدُ نُسْخَةٌ بَعْد.',

            'account.upload': 'رَفْعُ Markdown',
            'account.uploadHint': '.md أَوْ .markdown أَوْ .txt — حَتَّى ١٠ م.ب لِكُلِّ مِلَفّ.',
            'account.choose': 'اخْتَرِ المِلَفَّات',
            'account.files': 'مِلَفَّاتُك',
            'account.noFiles': 'لَمْ تَرْفَعْ شَيْئًا بَعْد.',
            'account.uploaded': 'تَمَّ رَفْعُ {n} مِلَفّ.',
            'account.uploadFailed': 'فَشِلَ الرَّفْع.',

            'account.newSite': 'احْجُزْ نِطَاقًا فَرْعِيًّا',
            'account.siteHint': 'مِلَفَّاتُ Markdown المَرْفُوعَةُ تُصْبِحُ صَفْحَةً مَقْرُوءَةً عَلَى هَذَا العُنْوَان.',
            'account.siteName': 'عُنْوَانُ المَوْقِعِ (اخْتِيَارِيّ)',
            'account.create': 'إِنْشَاء',
            'account.sites': 'مَوَاقِعُك',
            'account.noSites': 'لَمْ تَحْجُزْ نِطَاقًا بَعْد.',
            'account.siteCreated': 'تَمَّ إِنْشَاءُ النِّطَاقِ الفَرْعِيّ.',
            'account.deleteSiteConfirm': 'أَتَحْذِفُ {name}.metax.academy؟',

            'account.newKey': 'أَنْشِئْ مِفْتَاحَ API',
            'account.keyHint': 'لِلبَرَامِجِ وَالتَّكَامُلَات. يُعْرَضُ مَرَّةً وَاحِدَةً ثُمَّ يُحْفَظُ مُشَفَّرًا.',
            'account.keyName': 'لِمَاذَا تَحْتَاجُه؟',
            'account.keyOnce': 'انْسَخِ المِفْتَاحَ الآن — لَنْ يُعْرَضَ مَرَّةً أُخْرَى.',
            'account.keys': 'مَفَاتِيحُك',
            'account.noKeys': 'لَا مَفَاتِيحَ بَعْد.',
            'account.revoke': 'إِبْطَال',
            'account.revoked': 'مُبْطَل',
            'account.revokeConfirm': 'أَتُبْطِلُ هَذَا المِفْتَاح؟ سَيَتَوَقَّفُ كُلُّ مَا يَسْتَخْدِمُهُ فَوْرًا.',

            'account.export': 'تَصْدِيرُ بَيَانَاتِك',
            'account.exportHint': 'كُلُّ مَا نَحْفَظُهُ عَنْ حِسَابِكَ فِي مِلَفِّ JSON وَاحِد.',
            'account.download': 'تَنْزِيلُ JSON',
            'account.deleteAccount': 'حَذْفُ حِسَابِك',
            'account.deleteHint': 'يَحْذِفُ حِسَابَكَ وَمِلَفَّاتِكَ وَمَوَاقِعَكَ وَفُتُوحَكَ مِنْ خَوَادِمِنَا. لَا رُجُوعَ فِي ذَلِك.',
            'account.deleteForever': 'احْذِفْ نِهَائِيًّا',
            'account.deletePrompt': 'اكْتُبْ DELETE لِتَأْكِيدِ الحَذْفِ النِّهَائِيّ.',
            'account.deleteAborted': 'أُلْغِيَ الحَذْف.',
            'account.deleted': 'تَمَّ حَذْفُ حِسَابِك.'
        },

        fr: {
            'meta.title': 'Bibliothèque Meta-Ω — La Sagesse Universelle',
            'meta.description':
                'Meta-Ω : une revue philosophique critique de la série Meta-X. Douze chapitres par livre, lus dans votre navigateur, progression stockée localement.',

            'lang.label': 'Langue',
            'lang.en': 'English',
            'lang.ar': 'العربية',
            'lang.fr': 'Français',

            'nav.home': 'Accueil',
            'nav.library': 'Bibliothèque',
            'nav.series': 'Série',
            'nav.access': 'Accès',
            'nav.affiliates': 'Parrainage',
            'nav.resources': 'Ressources',
            'nav.about': 'À propos',
            'nav.roadmap': 'Feuille de route',
            'nav.contact': 'Contact',
            'nav.openLibrary': 'Ouvrir la bibliothèque',
            'nav.backToSite': 'Retour au site',
            'nav.menu': 'Menu',
            'nav.theme': 'Changer le thème',

            'hero.eyebrow': 'HumanIT · 2030B · vérifié {verified}',
            'hero.title': 'Meta-Ω — La Sagesse Universelle',
            'hero.subtitle':
                'Une revue philosophique critique de la série Meta-X. Non pas de nouvelles informations, mais un examen rigoureux de ses prémisses, de ses finalités et de ses limites.',
            'hero.ctaRead': 'Commencer — le premier livre est gratuit',
            'hero.ctaBrowse': 'Parcourir la bibliothèque',
            'hero.statBooks': 'Livres',
            'hero.statChapters': 'Chapitres',
            'hero.statLang': 'Langue source',
            'hero.statLangValue': 'Arabe (entièrement vocalisé)',

            'intro.text':
                'Chaque livre applique la même méthode en cinq étapes : un exposé fidèle de ce qu’affirmait Meta-X, une analyse de ses prémisses cachées, la critique et l’examen, l’approfondissement philosophique, et un témoignage de la tradition intellectuelle arabe.',

            'library.title': 'La bibliothèque',
            'library.subtitle': 'Trois livres d’ouverture · douze chapitres chacun · un seul argument continu.',
            'library.open': 'Ouvrir',
            'library.locked': 'Verrouillé',
            'library.unlock': 'Déverrouiller',
            'library.chapters': '{n} chapitres',
            'library.ready': '{n} prêts',
            'library.hours': '{n} h',
            'library.book': 'Livre {n}',

            'access.title': 'Comment fonctionne l’accès',
            'access.subtitle':
                'Chaque livre d’une série se déverrouille différemment. La règle est fixe et s’applique à toutes les séries de cette bibliothèque.',
            'access.free.name': 'Gratuit',
            'access.free.rule': 'Livre 1 — toujours gratuit',
            'access.free.desc': 'Ouvrez et lisez. Aucun formulaire, aucun compte, aucun paiement.',
            'access.quiz.name': 'Évaluation',
            'access.quiz.rule': 'Livre 2 — réussir le QCM',
            'access.quiz.desc':
                'Un assistant à choix multiples construit à partir du premier livre. Obtenez {pass}% ou plus et le livre se déverrouille sur cet appareil.',
            'access.affiliate.name': 'Parrainage',
            'access.affiliate.rule': 'Livre 3 — parrainer {n} lecteurs',
            'access.affiliate.desc':
                'Partagez votre lien de parrainage. Lorsque {n} lecteurs confirment via celui-ci, le livre se déverrouille.',
            'access.purchase.name': 'Achat',
            'access.purchase.rule': 'Livre 4 et suivants — {price} BTC',
            'access.purchase.desc':
                'Payez en Bitcoin. Le prix est lu en direct depuis l’API publique de Binance et vérifié avec votre transaction.',
            'access.step': 'Étape {n}',

            'gate.lockedTitle': 'Ce livre est verrouillé',
            'gate.freeTitle': 'Accès gratuit',
            'gate.freeBody': 'C’est le premier livre de la série. Il est gratuit, définitivement.',
            'gate.readNow': 'Lire maintenant',
            'gate.quizTitle': 'Déverrouiller par l’évaluation',
            'gate.quizBody':
                'Répondez aux questions à choix multiples tirées du premier livre. Il faut {pass}% pour réussir. Vous pouvez réessayer autant que vous voulez.',
            'gate.quizStart': 'Commencer l’évaluation',
            'gate.quizRetry': 'Refaire l’évaluation',
            'gate.affiliateTitle': 'Déverrouiller par parrainage',
            'gate.affiliateBody':
                'Il vous faut {n} parrainages confirmés. Vous en avez {have}. Partagez votre lien ci-dessous — les confirmations sont enregistrées sur cet appareil.',
            'gate.affiliateOpen': 'Ouvrir le panneau de parrainage',
            'gate.purchaseTitle': 'Déverrouiller avec Bitcoin',
            'gate.purchaseBody':
                'Ce livre coûte {price} BTC. Suivez le guide étape par étape ; le taux BTC en direct provient de Binance.',
            'gate.purchaseOpen': 'Ouvrir le guide d’achat',
            'gate.unlocked': 'Déverrouillé',
            'gate.unlockedOn': 'Déverrouillé le {date}',
            'gate.prerequisite': 'Terminez d’abord le livre {n}.',

            'quiz.title': 'Assistant d’évaluation',
            'quiz.demoNotice':
                'Jeu de questions de démonstration. La banque finale sera générée à partir des chapitres livrés.',
            'quiz.question': 'Question {n} sur {total}',
            'quiz.next': 'Suivant',
            'quiz.prev': 'Précédent',
            'quiz.submit': 'Envoyer les réponses',
            'quiz.restart': 'Recommencer',
            'quiz.close': 'Fermer',
            'quiz.selectAnswer': 'Choisissez une réponse pour continuer.',
            'quiz.resultPass': 'Réussi — {score}%',
            'quiz.resultFail': 'Échoué — {score}%',
            'quiz.passBody': 'Le livre {n} est désormais déverrouillé sur cet appareil.',
            'quiz.failBody': 'Il faut {pass}%. Relisez les explications et réessayez.',
            'quiz.explanation': 'Explication',
            'quiz.yourAnswer': 'Votre réponse',
            'quiz.correctAnswer': 'Bonne réponse',
            'quiz.reviewTitle': 'Révision',
            'quiz.goToBook': 'Ouvrir le livre',

            'aff.title': 'Programme de parrainage',
            'aff.subtitle':
                'Partagez votre lien. Chaque nouveau lecteur qui ouvre la bibliothèque via celui-ci et confirme compte pour un parrainage.',
            'aff.yourCode': 'Votre code de parrainage',
            'aff.yourLink': 'Votre lien de parrainage',
            'aff.copy': 'Copier',
            'aff.copied': 'Copié',
            'aff.progress': '{have} sur {need} parrainages',
            'aff.confirmed': 'Parrainages confirmés',
            'aff.pending': 'En attente',
            'aff.none': 'Aucun parrainage pour le moment.',
            'aff.createCode': 'Créer mon code de parrainage',
            'aff.referredBy': 'Vous êtes arrivé via le code de parrainage {code}.',
            'aff.confirmSelf': 'Confirmer ce parrainage',
            'aff.confirmed.toast': 'Parrainage confirmé. Merci.',
            'aff.alreadyConfirmed': 'Ce parrainage est déjà confirmé.',
            'aff.ownCode': 'Vous ne pouvez pas confirmer votre propre code.',
            'aff.share': 'Partager',
            'aff.reset': 'Réinitialiser mes données de parrainage',
            'aff.simulate': 'Simuler un parrainage (test)',
            'aff.localNotice':
                'Les parrainages sont stockés dans IndexedDB sur cet appareil. C’est une démonstration côté client du mécanisme.',
            'aff.date': 'Date',
            'aff.status': 'Statut',
            'aff.source': 'Source',

            'btc.title': 'Acheter ce livre en Bitcoin',
            'btc.subtitle': 'Étape par étape. Le taux en direct provient de l’API publique Binance.',
            'btc.price': 'Prix',
            'btc.liveRate': 'Taux en direct (Binance)',
            'btc.equivalent': '≈ {value} {fiat}',
            'btc.refresh': 'Actualiser le taux',
            'btc.fetching': 'Récupération du taux en direct…',
            'btc.error': 'Binance est injoignable. Vérifiez votre connexion et réessayez.',
            'btc.updated': 'Mis à jour {time}',
            'btc.step1.title': 'Obtenez un portefeuille Bitcoin',
            'btc.step1.body':
                'Installez un portefeuille auto-hébergé (BlueWallet, Sparrow, Muun) ou utilisez un compte d’échange que vous contrôlez. Notez votre phrase de récupération sur papier.',
            'btc.step2.title': 'Approvisionnez-le en BTC',
            'btc.step2.body':
                'Sur Binance, ouvrez Buy Crypto, achetez le montant indiqué ci-dessus, puis Withdraw vers l’adresse de votre portefeuille sur le réseau Bitcoin.',
            'btc.step3.title': 'Copiez l’adresse de paiement',
            'btc.step3.body':
                'Copiez exactement l’adresse ci-dessous. Envoyez le montant total en une seule transaction et conservez l’identifiant (TXID).',
            'btc.step4.title': 'Envoyez le paiement',
            'btc.step4.body':
                'Choisissez des frais permettant une confirmation en une heure. Les transferts Bitcoin sont irréversibles — vérifiez l’adresse avant de confirmer.',
            'btc.step5.title': 'Soumettez votre TXID',
            'btc.step5.body':
                'Collez le TXID ici. Une fois vérifié, le livre se déverrouille sur cet appareil et votre reçu est stocké localement.',
            'btc.address': 'Adresse de paiement',
            'btc.txid': 'Identifiant de transaction (TXID)',
            'btc.txidPlaceholder': 'ex. 4a5e1e4baab89f3a32518a88…',
            'btc.verify': 'Vérifier et déverrouiller',
            'btc.verifying': 'Vérification…',
            'btc.invalidTxid': 'Cela ne ressemble pas à un TXID Bitcoin (64 caractères hexadécimaux).',
            'btc.verified': 'Paiement enregistré. Le livre est déverrouillé sur cet appareil.',
            'btc.demoNotice':
                'Flux de démonstration : le taux provient réellement de Binance, le TXID est validé dans sa forme et stocké localement. Aucune garde de fonds, aucun serveur, aucun transfert n’est effectué par cette page.',
            'btc.network': 'Réseau',
            'btc.networkValue': 'Bitcoin (BTC) — mainnet',

            'reader.welcome': 'Bienvenue dans la bibliothèque Meta-Ω',
            'reader.welcomeBody':
                'Choisissez un livre à {side} pour commencer. Le premier livre est gratuit ; les autres se déverrouillent par l’évaluation, le parrainage ou le Bitcoin.',
            'reader.side.left': 'gauche',
            'reader.side.right': 'droite',
            'reader.searchPlaceholder': 'Rechercher des chapitres…',
            'reader.noResults': 'Aucun chapitre ne correspond à cette recherche.',
            'reader.chapter': 'Chapitre',
            'reader.cover': 'Couverture',
            'reader.toc': 'Sommaire',
            'reader.intro': 'Introduction',
            'reader.outro': 'Conclusion',
            'reader.appendix': 'Annexe',
            'reader.upcoming': 'À venir',
            'reader.upcomingBody':
                'Ce chapitre figure au sommaire du livre mais n’a pas encore été livré. Il apparaîtra ici dès la publication de son fichier source.',
            'reader.markComplete': 'Marquer comme lu',
            'reader.markedComplete': 'Lu',
            'reader.bookmark': 'Marque-page',
            'reader.bookmarked': 'Enregistré',
            'reader.notes': 'Notes',
            'reader.notesFor': 'Notes pour',
            'reader.notesPlaceholder':
                'Vos réflexions, objections, citations… stockées uniquement sur cet appareil.',
            'reader.noNotes': 'Aucune note',
            'reader.saved': 'Enregistré',
            'reader.prev': 'Précédent',
            'reader.next': 'Suivant',
            'reader.minutes': '{n} min de lecture',
            'reader.progress': '{done} sur {total} chapitres lus',
            'reader.continue': 'Reprendre où vous en étiez',
            'reader.continueAt': 'Reprendre : {title}',
            'reader.dismiss': 'Masquer',
            'reader.loading': 'Chargement…',
            'reader.loadError': 'Impossible de charger ce chapitre.',
            'reader.retry': 'Réessayer',
            'reader.library': 'Bibliothèque',
            'reader.myLibrary': 'Ma bibliothèque',
            'reader.bookmarksNotes': 'Marque-pages et notes',
            'reader.bookmarks': 'Marque-pages',
            'reader.noBookmarks': 'Aucun marque-page.',
            'reader.export': 'Exporter mes données',
            'reader.import': 'Importer des données',
            'reader.wipe': 'Effacer toutes les données',
            'reader.wipeConfirm':
                'Effacer toute la progression, les notes, les déverrouillages et les parrainages locaux ?',
            'reader.imported': 'Données importées.',
            'reader.importError': 'Ce fichier n’est pas un export valide.',
            'reader.arabicNotice': 'Le texte source est en arabe et s’affiche de droite à gauche.',
            'reader.openInLibrary': 'Ouvrir dans la bibliothèque',

            'track.foundation': 'Fondements',
            'track.systems': 'Systèmes',
            'track.ethics': 'Éthique',

            'roadmap.title': 'Ce qui vient ensuite',
            'roadmap.subtitle':
                'Les trois livres d’ouverture sont structurés ; leurs chapitres arrivent par lots. Tout ce qui est déjà déclaré au sommaire apparaît comme chapitre à venir.',
            'roadmap.delivered': 'Livré',
            'roadmap.structured': 'Structuré',
            'roadmap.upcoming': 'À venir',

            'about.title': 'L’engagement éthique',
            'about.body':
                'Aucune militarisation de la science. Aucune exploitation abusive du vivant. La critique philosophique doit fortifier les valeurs par la preuve, non les dissoudre.',

            'contact.title': 'Lisez-le, puis jugez-le',
            'contact.body':
                'Le premier livre est gratuit et complet dans sa structure. Lisez-le, puis décidez si ce parcours critique mérite de continuer.',
            'contact.cta': 'Ouvrir le livre un',

            'footer.rights': '© {year} Meta-Ω · département HumanIT · programme 2030B.',
            'footer.localFirst': 'Local d’abord : votre progression ne quitte jamais cet appareil.',
            'footer.builtWith': 'Site statique · sans serveur · sans traçage.',

            'common.close': 'Fermer',
            'common.cancel': 'Annuler',
            'common.confirm': 'Confirmer',
            'common.back': 'Retour',
            'common.done': 'Terminé',
            'common.of': 'sur',
            'common.free': 'Gratuit',
            'common.new': 'Nouveau',
            'common.soon': 'Bientôt',
            'common.copyFailed': 'Copie impossible — sélectionnez le texte manuellement.',
            'common.delete': 'Supprimer',

            /* compte et synchronisation cloud */
            'account.title': 'Votre compte',
            'account.eyebrow': 'Synchronisation cloud facultative',
            'account.signIn': 'Se connecter',
            'account.signOut': 'Se déconnecter',
            'account.signedOut': 'Déconnecté.',
            'account.reader': 'Lecteur',
            'account.lead':
                'La bibliothèque fonctionne parfaitement sans compte. La connexion ajoute seulement une sauvegarde et transporte vos accès entre vos appareils.',
            'account.benefit.devices': 'Lisez sur téléphone et ordinateur avec les mêmes accès',
            'account.benefit.backup': 'Progression, notes et marque-pages survivent à un navigateur effacé',
            'account.benefit.referrals': 'Parrainages comptés côté serveur : la condition est juste',
            'account.benefit.site': 'Publiez vos notes sur nom.metax.academy',
            'account.withGoogle': 'Continuer avec Google',
            'account.withGithub': 'Continuer avec GitHub',
            'account.privacy': 'Nous stockons votre e-mail, votre nom et vos données de lecture. Exportez-les ou supprimez-les à tout moment.',
            'account.welcome': 'Connecté — vos accès se synchronisent.',
            'account.signInFailed': 'La connexion n’a pas abouti. Veuillez réessayer.',
            'account.error': 'Une erreur est survenue. Veuillez réessayer.',

            'account.tab.account': 'Compte',
            'account.tab.files': 'Fichiers',
            'account.tab.site': 'Site',
            'account.tab.keys': 'Clés API',
            'account.tab.data': 'Vos données',

            'account.unlocks': 'Livres déverrouillés',
            'account.noUnlocks': 'Aucun accès enregistré pour l’instant.',
            'account.referrals': 'Parrainages',
            'account.referralsCounted': 'parrainages confirmés',
            'account.getCode': 'Obtenir mon lien de parrainage',
            'account.codeReady': 'Lien de parrainage prêt.',
            'account.copied': 'Copié.',
            'account.backup': 'Sauvegarde',
            'account.backupHint': 'Envoyez les données de lecture de cet appareil vers votre compte.',
            'account.backupNow': 'Sauvegarder',
            'account.backedUp': 'Sauvegardé.',
            'account.restore': 'Restaurer',
            'account.restoreConfirm': 'Restaurer la sauvegarde cloud dans ce navigateur ? Les entrées de même clé seront remplacées.',
            'account.restored': 'Restauré depuis votre sauvegarde.',
            'account.nothingToRestore': 'Aucune sauvegarde trouvée.',

            'account.upload': 'Envoyer du Markdown',
            'account.uploadHint': '.md, .markdown ou .txt — jusqu’à 10 Mo chacun.',
            'account.choose': 'Choisir des fichiers',
            'account.files': 'Vos fichiers',
            'account.noFiles': 'Rien d’envoyé pour l’instant.',
            'account.uploaded': '{n} fichier(s) envoyé(s).',
            'account.uploadFailed': 'Envoi échoué.',

            'account.newSite': 'Réserver un sous-domaine',
            'account.siteHint': 'Votre Markdown envoyé devient une page lisible à cette adresse.',
            'account.siteName': 'Titre du site (facultatif)',
            'account.create': 'Créer',
            'account.sites': 'Vos sites',
            'account.noSites': 'Aucun sous-domaine réservé.',
            'account.siteCreated': 'Sous-domaine créé.',
            'account.deleteSiteConfirm': 'Supprimer {name}.metax.academy ?',

            'account.newKey': 'Créer une clé API',
            'account.keyHint': 'Pour scripts et intégrations. Affichée une seule fois, puis stockée hachée.',
            'account.keyName': 'À quoi sert-elle ?',
            'account.keyOnce': 'Copiez cette clé maintenant — elle ne sera plus jamais affichée.',
            'account.keys': 'Vos clés',
            'account.noKeys': 'Aucune clé.',
            'account.revoke': 'Révoquer',
            'account.revoked': 'révoquée',
            'account.revokeConfirm': 'Révoquer cette clé ? Tout ce qui l’utilise cessera immédiatement de fonctionner.',

            'account.export': 'Exporter vos données',
            'account.exportHint': 'Tout ce que nous conservons sur votre compte, en un fichier JSON.',
            'account.download': 'Télécharger le JSON',
            'account.deleteAccount': 'Supprimer votre compte',
            'account.deleteHint': 'Supprime votre compte, vos fichiers, vos sites et vos accès de nos serveurs. Irréversible.',
            'account.deleteForever': 'Supprimer définitivement',
            'account.deletePrompt': 'Tapez DELETE pour confirmer la suppression définitive.',
            'account.deleteAborted': 'Suppression annulée.',
            'account.deleted': 'Votre compte a été supprimé.'
        }
    };

    /* --------------------------- resolution --------------------------- */

    function detect() {
        const qs = new URLSearchParams(location.search).get('lang');
        if (qs && SUPPORTED.includes(qs.toLowerCase())) return qs.toLowerCase();

        let saved = null;
        try {
            saved = localStorage.getItem(STORAGE_KEY);
        } catch (_) {
            /* private mode */
        }
        if (saved && SUPPORTED.includes(saved)) return saved;

        const candidates = navigator.languages && navigator.languages.length
            ? navigator.languages
            : [navigator.language || ''];
        for (const c of candidates) {
            const base = String(c).toLowerCase().split('-')[0];
            if (SUPPORTED.includes(base)) return base;
        }
        return DEFAULT_LANG;
    }

    function dirFor(lang) {
        return RTL_LANGS.includes(lang) ? 'rtl' : 'ltr';
    }

    function interpolate(str, vars) {
        if (!vars) return str;
        return str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    }

    function t(key, vars) {
        const table = DICT[current] || DICT[DEFAULT_LANG];
        const value =
            (table && table[key]) != null
                ? table[key]
                : (DICT[DEFAULT_LANG] && DICT[DEFAULT_LANG][key]) != null
                  ? DICT[DEFAULT_LANG][key]
                  : key;
        return interpolate(value, vars);
    }

    /* ------------------------- DOM application ------------------------ */

    function parseVars(el) {
        const raw = el.getAttribute('data-i18n-vars');
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (_) {
            return null;
        }
    }

    function applyTo(root) {
        const scope = root || document;

        scope.querySelectorAll('[data-i18n]').forEach((el) => {
            el.textContent = t(el.getAttribute('data-i18n'), parseVars(el));
        });

        scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
            el.innerHTML = t(el.getAttribute('data-i18n-html'), parseVars(el));
        });

        scope.querySelectorAll('[data-i18n-attr]').forEach((el) => {
            el.getAttribute('data-i18n-attr')
                .split(',')
                .forEach((pair) => {
                    const [attr, key] = pair.split(':').map((s) => (s || '').trim());
                    if (attr && key) el.setAttribute(attr, t(key, parseVars(el)));
                });
        });
    }

    function applyDocument() {
        const html = document.documentElement;
        const dir = dirFor(current);

        html.setAttribute('lang', current);
        html.setAttribute('dir', dir);
        html.classList.toggle('is-rtl', dir === 'rtl');
        html.classList.toggle('is-ltr', dir === 'ltr');
        html.setAttribute('data-lang', current);

        // <title> + meta description, when the page declares them
        const titleEl = document.querySelector('title[data-i18n]');
        if (titleEl) titleEl.textContent = t(titleEl.getAttribute('data-i18n'));
        const desc = document.querySelector('meta[name="description"][data-i18n-content]');
        if (desc) desc.setAttribute('content', t(desc.getAttribute('data-i18n-content')));

        applyTo(document);

        // Reflect on any language switcher present
        document.querySelectorAll('[data-lang-option]').forEach((el) => {
            const on = el.getAttribute('data-lang-option') === current;
            el.classList.toggle('is-active', on);
            el.setAttribute('aria-current', on ? 'true' : 'false');
        });
        document.querySelectorAll('[data-lang-current]').forEach((el) => {
            el.textContent = current.toUpperCase();
        });
    }

    function setLang(lang, opts) {
        const next = SUPPORTED.includes(lang) ? lang : DEFAULT_LANG;
        const changed = next !== current;
        current = next;
        try {
            if (!opts || opts.persist !== false) localStorage.setItem(STORAGE_KEY, next);
        } catch (_) {
            /* ignore */
        }
        applyDocument();
        if (changed || (opts && opts.force)) {
            listeners.forEach((fn) => {
                try {
                    fn(current, dirFor(current));
                } catch (e) {
                    console.error(e);
                }
            });
            document.dispatchEvent(
                new CustomEvent('i18n:change', { detail: { lang: current, dir: dirFor(current) } })
            );
        }
        return current;
    }

    function onChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
    }

    /** Pick the localized field of a data object: title / titleEn / titleFr. */
    function field(obj, base) {
        if (!obj) return '';
        if (current === 'en' && obj[base + 'En']) return obj[base + 'En'];
        if (current === 'fr' && obj[base + 'Fr']) return obj[base + 'Fr'];
        return obj[base] || obj[base + 'En'] || obj[base + 'Fr'] || '';
    }

    /** Locale tag used for Intl formatting. */
    function locale() {
        return { en: 'en-GB', ar: 'ar', fr: 'fr-FR' }[current] || 'en-GB';
    }

    function formatNumber(n, opts) {
        try {
            return new Intl.NumberFormat(locale(), opts).format(n);
        } catch (_) {
            return String(n);
        }
    }

    function formatDate(ts) {
        try {
            return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(new Date(ts));
        } catch (_) {
            return new Date(ts).toISOString().slice(0, 10);
        }
    }

    function formatTime(ts) {
        try {
            return new Intl.DateTimeFormat(locale(), { timeStyle: 'medium' }).format(new Date(ts));
        } catch (_) {
            return '';
        }
    }

    /* ---------------------------- bootstrap --------------------------- */

    current = detect();

    // Apply direction/lang as early as possible to avoid a flash of LTR.
    (function earlyApply() {
        const html = document.documentElement;
        html.setAttribute('lang', current);
        html.setAttribute('dir', dirFor(current));
        html.classList.toggle('is-rtl', dirFor(current) === 'rtl');
        html.classList.toggle('is-ltr', dirFor(current) === 'ltr');
    })();

    function wireSwitchers() {
        document.querySelectorAll('[data-lang-option]').forEach((el) => {
            if (el.dataset.i18nWired) return;
            el.dataset.i18nWired = '1';
            el.addEventListener('click', (e) => {
                e.preventDefault();
                setLang(el.getAttribute('data-lang-option'));
                document.querySelectorAll('.lang-drop.is-open').forEach((d) => d.classList.remove('is-open'));
            });
        });

        document.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
            if (btn.dataset.i18nWired) return;
            btn.dataset.i18nWired = '1';
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const drop = btn.parentElement.querySelector('.lang-drop');
                if (drop) drop.classList.toggle('is-open');
            });
        });

        document.addEventListener('click', (e) => {
            if (e.target.closest('.lang-wrap')) return;
            document.querySelectorAll('.lang-drop.is-open').forEach((d) => d.classList.remove('is-open'));
        });
    }

    function init() {
        applyDocument();
        wireSwitchers();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.I18N = {
        t,
        get lang() {
            return current;
        },
        get dir() {
            return dirFor(current);
        },
        get supported() {
            return SUPPORTED.slice();
        },
        setLang,
        onChange,
        apply: applyTo,
        applyDocument,
        wireSwitchers,
        field,
        locale,
        formatNumber,
        formatDate,
        formatTime,
        dict: DICT
    };
})();
