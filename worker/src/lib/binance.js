/* ===================================================================
   lib/binance.js — Binance Pay order creation + webhook, and the
   public BTC ticker proxy
   -------------------------------------------------------------------
   Two very different things live here:

   1. The PUBLIC ticker (no keys). The browser cannot call
      api.binance.com directly: it answers HTTP 451 from many regions
      and sends no CORS header. This Worker proxies it server-side and
      caches the result, which also removes the CORS problem entirely.

   2. Binance PAY (keys required). Creating an order needs the merchant
      API key/secret, which must never reach the browser — so the
      signature is computed here.
   =================================================================== */

import { json, error, randomId, getUser, requireUser } from './auth.js';
import { upsertEntitlement } from './sync.js';

/* Public market-data hosts, in order of preference.
   data-api.binance.vision is Binance's official public mirror and is
   not geo-restricted the way api.binance.com is. */
const TICKER_HOSTS = [
    'https://data-api.binance.vision/api/v3/ticker/price',
    'https://api.binance.com/api/v3/ticker/price',
    'https://api-gcp.binance.com/api/v3/ticker/price'
];

const PAY_BASE = 'https://bpay.binanceapi.com';
const RATE_TTL = 60; // seconds

/* ------------------------------ ticker proxy -------------------------- */

/**
 * GET /api/rate?symbol=BTCUSDT
 * Cached at the edge for 60s so a burst of readers costs one origin hit.
 */
export async function handleRate(request, env, cors, ctx) {
    const url = new URL(request.url);
    const symbol = (url.searchParams.get('symbol') || 'BTCUSDT').toUpperCase()
        .replace(/[^A-Z0-9]/g, '').slice(0, 20);

    const cacheKey = new Request(`https://rate.internal/${symbol}`, { method: 'GET' });
    const cache = caches.default;

    const hit = await cache.match(cacheKey);
    if (hit) {
        const cached = await hit.json();
        return json(Object.assign({}, cached, { cached: true }), {}, cors);
    }

    let price = null;
    let usedHost = null;
    let lastStatus = null;

    for (const host of TICKER_HOSTS) {
        try {
            const res = await fetch(`${host}?symbol=${symbol}`, {
                headers: { Accept: 'application/json' }
            });
            lastStatus = res.status;
            if (!res.ok) continue;              // 451 / 400 → next mirror
            const data = await res.json();
            const n = Number(data.price);
            if (isFinite(n) && n > 0) { price = n; usedHost = host; break; }
        } catch (_) { /* next mirror */ }
    }

    if (price === null) {
        return error('Rate unavailable from all Binance endpoints', 502, cors, { lastStatus });
    }

    const body = { symbol, price, at: new Date().toISOString(), source: usedHost };
    const response = json(Object.assign({}, body, { cached: false }), {}, cors);

    // store a cacheable copy (the response we return is no-store)
    const toCache = new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${RATE_TTL}` }
    });
    if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(cacheKey, toCache));

    return response;
}

/* ------------------------------- signing ------------------------------ */

async function hmacSha512Hex(secret, payload) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
    return Array.from(new Uint8Array(sig))
        .map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/* ---------------------------- create an order ------------------------- */

/**
 * POST /api/binance-pay
 * Body: { bookId, amount?, currency? }
 *
 * Creates a Binance Pay order and records it as `pending`. The book is
 * NOT unlocked here — only the webhook (or an explicit status check)
 * may do that, so a reader cannot unlock by calling this endpoint.
 */
export async function handleBinancePay(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    if (!env.BINANCE_API_KEY || !env.BINANCE_API_SECRET) {
        return error(
            'Binance Pay is not configured. Set BINANCE_API_KEY and BINANCE_API_SECRET as Worker secrets.',
            501, cors
        );
    }

    let body;
    try { body = await request.json(); } catch (_) { return error('Invalid JSON body', 400, cors); }

    const bookId = String(body.bookId || '').slice(0, 128);
    const amount = Number(body.amount);
    const currency = String(body.currency || 'USDT').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10);

    if (!bookId) return error('Missing bookId', 400, cors);
    if (!isFinite(amount) || amount <= 0) return error('Invalid amount', 400, cors);

    const merchantTradeNo = `MX${Date.now()}${randomId(4).toUpperCase()}`.slice(0, 32);

    const payload = {
        env: { terminalType: 'WEB' },
        merchantTradeNo,
        orderAmount: amount,
        currency,
        goods: {
            goodsType: '02',              // virtual goods
            goodsCategory: 'Z000',        // others
            referenceGoodsId: bookId,
            goodsName: `Meta-Omega book access`,
            goodsDetail: `Access to ${bookId}`
        },
        returnUrl: `${env.SITE_ORIGIN}/library.html?purchase=done`,
        cancelUrl: `${env.SITE_ORIGIN}/library.html?purchase=cancelled`,
        webhookUrl: `${env.WORKER_URL}/api/binance-webhook`
    };

    const bodyStr = JSON.stringify(payload);
    const timestamp = Date.now().toString();
    const nonce = randomId(16);
    const signature = await hmacSha512Hex(
        env.BINANCE_API_SECRET, `${timestamp}\n${nonce}\n${bodyStr}\n`
    );

    let result;
    try {
        const res = await fetch(`${PAY_BASE}/binancepay/openapi/v3/order`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'BinancePay-Timestamp': timestamp,
                'BinancePay-Nonce': nonce,
                'BinancePay-Certificate-SN': env.BINANCE_API_KEY,
                'BinancePay-Signature': signature
            },
            body: bodyStr
        });
        result = await res.json();
    } catch (err) {
        return error('Could not reach Binance Pay', 502, cors);
    }

    if (result.status !== 'SUCCESS' || !result.data) {
        return error(result.errorMessage || 'Binance Pay rejected the order', 502, cors, {
            code: result.code || null
        });
    }

    await env.DB.prepare(
        `INSERT INTO orders (id, user_id, book_id, merchant_trade_no, amount, currency, status, binance_order_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).bind(
        randomId(16), user.sub, bookId, merchantTradeNo, amount, currency,
        String(result.data.prepayId || ''), new Date().toISOString()
    ).run();

    return json({
        success: true,
        merchantTradeNo,
        prepayId: result.data.prepayId,
        checkoutUrl: result.data.checkoutUrl,
        deeplink: result.data.deeplink,
        qrContent: result.data.qrContent,
        expireTime: result.data.expireTime
    }, {}, cors);
}

/* -------------------------------- webhook ----------------------------- */

/**
 * POST /api/binance-webhook
 *
 * Binance signs the notification; we verify it before trusting anything.
 * Only here (server-verified) is a purchase entitlement written.
 */
export async function handleBinanceWebhook(request, env, cors) {
    const raw = await request.text();

    const timestamp = request.headers.get('BinancePay-Timestamp');
    const nonce = request.headers.get('BinancePay-Nonce');
    const signature = request.headers.get('BinancePay-Signature');

    if (env.BINANCE_API_SECRET && timestamp && nonce && signature) {
        const expected = await hmacSha512Hex(
            env.BINANCE_API_SECRET, `${timestamp}\n${nonce}\n${raw}\n`
        );
        if (expected !== String(signature).toUpperCase()) {
            return error('Invalid webhook signature', 401, cors);
        }
    } else if (env.BINANCE_API_SECRET) {
        return error('Missing webhook signature headers', 401, cors);
    }

    let event;
    try { event = JSON.parse(raw); } catch (_) { return error('Invalid JSON body', 400, cors); }

    // the interesting fields live in a JSON string under `data`
    let data = event.data;
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (_) { data = {}; }
    }
    data = data || {};

    const tradeNo = data.merchantTradeNo || event.merchantTradeNo;
    const type = event.bizStatus || event.eventType || '';

    if (!tradeNo) return json({ received: true, ignored: 'no merchantTradeNo' }, {}, cors);

    const order = await env.DB.prepare(
        'SELECT id, user_id, book_id, status FROM orders WHERE merchant_trade_no = ?'
    ).bind(tradeNo).first();
    if (!order) return json({ received: true, ignored: 'unknown order' }, {}, cors);

    const paid = /PAY_SUCCESS|PAYMENT_SUCCESS/i.test(type);
    const failed = /PAY_CLOSED|PAY_FAIL|EXPIRED/i.test(type);

    if (paid && order.status !== 'paid') {
        const now = new Date().toISOString();
        await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?")
            .bind(now, order.id).run();
        if (order.book_id) {
            await upsertEntitlement(env, order.user_id, order.book_id, 'purchase', {
                merchantTradeNo: tradeNo, paidAt: now
            });
        }
    } else if (failed && order.status === 'pending') {
        await env.DB.prepare("UPDATE orders SET status = 'failed' WHERE id = ?")
            .bind(order.id).run();
    }

    // Binance expects a 200 with this shape
    return json({ returnCode: 'SUCCESS', returnMessage: null }, {}, cors);
}

/* ---------------------------- order status ---------------------------- */

/** GET /api/orders — the signed-in reader's payment history. */
export async function handleOrders(request, env, cors) {
    const user = await getUser(request, env);
    const guard = requireUser(user, cors);
    if (guard) return guard;

    const res = await env.DB.prepare(
        `SELECT merchant_trade_no, book_id, amount, currency, status, created_at, paid_at
         FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
    ).bind(user.sub).all();

    return json({ orders: res.results || [] }, {}, cors);
}
