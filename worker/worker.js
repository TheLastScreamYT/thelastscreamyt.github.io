/**
 * THE LAST SCREAM — Payment + Download API
 * Cloudflare Worker (free plan चल जाएगा)
 *
 * काम:
 *   POST /api/order      → FamGateway पर ₹99 का UPI order बनाता है (amount यहीं fix है, browser बदल नहीं सकता)
 *   GET  /api/status     → payment check करता है; paid होने पर 30 मिनट का download link देता है
 *   GET  /api/download   → link सही हो तो skill की ZIP file भेजता है (असली file का पता किसी को नहीं दिखता)
 *   GET  /api/health     → setup check (कौन-सी setting बाकी है)
 *
 * Cloudflare → Worker → Settings → Variables and Secrets में ये डालें:
 *   FAM_API_KEY     (Secret)  FamGateway API key
 *   TOKEN_SECRET    (Secret)  कोई भी लंबा random text (40+ अक्षर) — इसे कभी मत बदलना, वरना पुराने Purchase Code बंद हो जाएँगे
 *   GH_TOKEN        (Secret)  GitHub fine-grained token (सिर्फ़ private repo, Contents: Read-only)
 *   GH_REPO         (Text)    जैसे  yourname/tls-private
 *   GH_FILE         (Text)    जैसे  horror-video-maker.zip
 *   GH_BRANCH       (Text)    optional, default branch चलेगी
 *   FILE_URL        (Secret)  optional — GitHub की जगह कोई direct download link
 *   FILE_NAME       (Text)    optional — download होने वाली file का नाम
 *   PRICE           (Text)    optional — default 99
 *   ALLOWED_ORIGINS (Text)    optional — जैसे https://yourname.github.io
 */

const FG = 'https://famgateway.in';
const ORDER_TTL = 300;            // FamGateway QR 5 मिनट चलता है
const DL_TTL = 1800;              // download link 30 मिनट
const enc = new TextEncoder();
const HITS = new Map();           // हल्का rate-limit (हर isolate में अलग)

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (path === '/' || path === '/api' || path === '/api/health') {
        return json({ ok: true, service: 'the-last-scream-api', price: price(env), configured: configStatus(env) }, 200, cors);
      }
      if (path === '/api/order' && request.method === 'POST') return await createOrder(request, env, cors);
      if (path === '/api/status' && request.method === 'GET') return await orderStatus(request, url, env, cors);
      if (path === '/api/download' && request.method === 'GET') return await download(url, env);
      return json({ ok: false, error: 'not_found' }, 404, cors);
    } catch (e) {
      return json({ ok: false, error: 'server_error', message: 'सर्वर में दिक्कत आई, थोड़ी देर बाद फिर कोशिश करें।' }, 500, cors);
    }
  }
};

/* ───────────── Order बनाना ───────────── */
async function createOrder(request, env, cors) {
  if (!env.FAM_API_KEY || !env.TOKEN_SECRET) {
    return json({ ok: false, error: 'not_configured', message: 'Payment अभी setup नहीं है (FAM_API_KEY / TOKEN_SECRET बाकी)।' }, 503, cors);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!allow('o:' + ip, 6, 60000)) {
    return json({ ok: false, error: 'too_many', message: 'बहुत ज़्यादा कोशिशें हो गईं — 1 मिनट बाद फिर try करें।' }, 429, cors);
  }

  let body = {};
  try { body = await request.json(); } catch (_) { body = {}; }
  const name = cleanText(body && body.name, 40) || 'TLS Customer';

  const res = await fetch(FG + '/api/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Api-Key': env.FAM_API_KEY },
    body: JSON.stringify({ api_key: env.FAM_API_KEY, amount: price(env), customer_name: name })
  });
  const j = await readJson(res);
  const d = (j && j.data && typeof j.data === 'object') ? j.data : (j || {});

  if (!d.order_id) {
    const msg = (j && typeof j.message === 'string' && j.message) ? j.message : 'Payment gateway से order नहीं बन पाया।';
    return json({ ok: false, error: 'gateway', message: msg + ' थोड़ी देर बाद फिर कोशिश करें।' }, 502, cors);
  }

  const orderId = String(d.order_id);
  const ticket = await sign(env.TOKEN_SECRET, 'order:' + orderId, 16);
  return json({
    ok: true,
    order_id: orderId,
    ticket,
    amount: String(d.payable_amount || d.amount || price(env)),
    qr_url: d.qr_url || (FG + '/api/qr-image.php?order_id=' + encodeURIComponent(orderId)),
    upi_intent: d.upi_intent || '',
    checkout_url: d.checkout_url || (FG + '/pay.php?order_id=' + encodeURIComponent(orderId)),
    ttl: ORDER_TTL
  }, 200, cors);
}

/* ───────────── Payment status ───────────── */
async function orderStatus(request, url, env, cors) {
  if (!env.FAM_API_KEY || !env.TOKEN_SECRET) {
    return json({ ok: false, error: 'not_configured', message: 'Payment अभी setup नहीं है।' }, 503, cors);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!allow('s:' + ip, 40, 60000)) {
    return json({ ok: false, error: 'too_many', message: 'थोड़ा रुकें, फिर चेक करें।' }, 429, cors);
  }

  const orderId = (url.searchParams.get('order_id') || '').trim();
  const ticket = (url.searchParams.get('ticket') || '').trim().toLowerCase();
  if (!/^[A-Za-z0-9_\-]{4,48}$/.test(orderId)) {
    return json({ ok: false, error: 'bad_order', message: 'Order ID सही नहीं है।' }, 400, cors);
  }
  const good = await sign(env.TOKEN_SECRET, 'order:' + orderId, 16);
  if (!safeEqual(good, ticket)) {
    return json({ ok: false, error: 'bad_code', message: 'Purchase Code गलत है। पूरा code दोबारा copy करके डालें।' }, 403, cors);
  }

  const v = await verifyOrder(env, orderId);

  if (v.state === 'paid') {
    const amt = parseFloat(v.amount);
    if (!isNaN(amt) && amt + 0.001 < price(env)) {
      return json({ ok: true, status: 'underpaid', amount: String(v.amount) }, 200, cors);
    }
    const exp = Math.floor(Date.now() / 1000) + DL_TTL;
    const payload = orderId + '.' + exp;
    const sig = await sign(env.TOKEN_SECRET, 'dl:' + payload, 32);
    const token = b64url(payload) + '.' + sig;
    return json({
      ok: true,
      status: 'paid',
      utr: v.utr || '',
      paid_at: v.paid_at || '',
      code: orderId + '.' + good,
      download_url: url.origin + '/api/download?token=' + encodeURIComponent(token)
    }, 200, cors);
  }

  return json({ ok: true, status: v.state }, 200, cors); // pending | expired | not_found
}

async function verifyOrder(env, orderId) {
  const base = FG + '/api/verify-order.php?order_id=' + encodeURIComponent(orderId);
  let res = await fetch(base, { headers: { 'Accept': 'application/json', 'X-Api-Key': env.FAM_API_KEY } });
  let j = await readJson(res);

  // अगर header वाली key न चले तो query वाली (server-to-server, browser में कभी नहीं दिखती)
  const unauth = res.status === 401 || (j && /unauth/i.test(String(j.status || '') + ' ' + String(j.code || '')));
  if (unauth) {
    res = await fetch(base + '&api_key=' + encodeURIComponent(env.FAM_API_KEY), { headers: { 'Accept': 'application/json' } });
    j = await readJson(res);
  }

  // FamGateway कभी flat JSON देता है, कभी {data:{...}} — दोनों संभालो.
  // data मौजूद हो तो सिर्फ़ data का status माना जाएगा (ऊपर वाला "success" सिर्फ़ API call ठीक होने का मतलब हो सकता है)
  const src = (j && j.data && typeof j.data === 'object') ? j.data : (j || {});
  const s = String(src.status || src.payment_status || src.order_status || '').toLowerCase().trim();
  const utr = src.utr || src.bank_utr || '';
  const proof = utr || src.paid_at || src.transaction_id || src.payment_time_ist || '';

  let state = 'pending';
  if (['success', 'paid', 'completed', 'captured'].includes(s) && proof) state = 'paid';
  else if (s === 'expired' || res.status === 408) state = 'expired';
  else if (res.status === 404 || s === 'not_found') state = 'not_found';

  return {
    state,
    utr: String(utr || ''),
    paid_at: String(src.paid_at || src.payment_time_ist || ''),
    amount: src.amount != null ? src.amount : (src.payable_amount != null ? src.payable_amount : src.paid_amount)
  };
}

/* ───────────── Download ───────────── */
async function download(url, env) {
  if (!env.TOKEN_SECRET) return htmlPage(503, 'Setup बाकी है', 'Download अभी चालू नहीं है।');

  const token = url.searchParams.get('token') || '';
  const dot = token.lastIndexOf('.');
  if (dot < 1) return htmlPage(403, 'Link गलत है', 'वेबसाइट पर वापस जाकर "फिर से Download" दबाएँ।');

  let payload = '';
  try { payload = unb64url(token.slice(0, dot)); } catch (_) { payload = ''; }
  const sig = token.slice(dot + 1).toLowerCase();
  const good = payload ? await sign(env.TOKEN_SECRET, 'dl:' + payload, 32) : '';
  if (!payload || !safeEqual(good, sig)) return htmlPage(403, 'Link गलत है', 'वेबसाइट पर वापस जाकर "फिर से Download" दबाएँ।');

  const exp = parseInt(payload.slice(payload.lastIndexOf('.') + 1), 10);
  if (!exp || exp < Math.floor(Date.now() / 1000)) {
    return htmlPage(410, 'Link का समय खत्म', 'चिंता न करें — वेबसाइट पर वापस जाकर "मेरी Skill" या Purchase Code से दोबारा download करें।');
  }

  let upstream;
  if (env.GH_TOKEN && env.GH_REPO && env.GH_FILE) {
    const filePath = String(env.GH_FILE).split('/').map(encodeURIComponent).join('/');
    const ref = env.GH_BRANCH ? '?ref=' + encodeURIComponent(env.GH_BRANCH) : '';
    upstream = await fetch('https://api.github.com/repos/' + env.GH_REPO + '/contents/' + filePath + ref, {
      headers: {
        'Authorization': 'Bearer ' + env.GH_TOKEN,
        'Accept': 'application/vnd.github.raw+json',
        'User-Agent': 'the-last-scream-worker',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });
  } else if (env.FILE_URL) {
    upstream = await fetch(env.FILE_URL, { redirect: 'follow' });
  } else {
    return htmlPage(503, 'File set नहीं है', 'Owner ने अभी file नहीं जोड़ी। Instagram पर DM करें।');
  }

  if (!upstream.ok || !upstream.body) {
    return htmlPage(502, 'File नहीं मिली', 'थोड़ी देर बाद फिर कोशिश करें। दिक्कत रहे तो Order ID के साथ Instagram पर DM करें।');
  }

  const name = String(env.FILE_NAME || 'The-Last-Scream-Horror-Video-Skill.zip').replace(/[^A-Za-z0-9._-]/g, '-');
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="' + name + '"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

/* ───────────── Helpers ───────────── */
function price(env) {
  const p = parseFloat(env.PRICE || '99');
  return isNaN(p) || p <= 0 ? 99 : p;
}

function configStatus(env) {
  return {
    fam_api_key: !!env.FAM_API_KEY,
    token_secret: !!env.TOKEN_SECRET,
    file: !!((env.GH_TOKEN && env.GH_REPO && env.GH_FILE) || env.FILE_URL),
    file_source: (env.GH_TOKEN && env.GH_REPO && env.GH_FILE) ? 'github' : (env.FILE_URL ? 'url' : 'none'),
    allowed_origins: env.ALLOWED_ORIGINS || '*'
  };
}

function corsHeaders(request, env) {
  const origin = (request.headers.get('Origin') || '').replace(/\/+$/, '');
  const list = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  let allowOrigin = '*';
  if (list.length) allowOrigin = list.includes(origin) ? origin : list[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {})
  });
}

function htmlPage(status, title, text) {
  const page = '<!DOCTYPE html><html lang="hi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + ' — The Last Scream</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07081a;color:#f4f1ff;font-family:system-ui,sans-serif;padding:24px}' +
    '.c{max-width:420px;text-align:center;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:28px}h1{font-size:22px;margin:0 0 10px;color:#ffd93b}p{color:#c9c6e6;line-height:1.6}</style></head>' +
    '<body><div class="c"><h1>' + esc(title) + '</h1><p>' + esc(text) + '</p></div></body></html>';
  return new Response(page, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function readJson(res) {
  try { return JSON.parse(await res.text()); } catch (_) { return null; }
}

function cleanText(v, max) {
  return String(v || '').replace(/[<>"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function allow(key, limit, windowMs) {
  const now = Date.now();
  const arr = (HITS.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= limit) { HITS.set(key, arr); return false; }
  arr.push(now);
  HITS.set(key, arr);
  if (HITS.size > 5000) HITS.clear();
  return true;
}

async function sign(secret, msg, len) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('tls|' + msg));
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, len);
}

function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function b64url(s) {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return atob(s);
}
