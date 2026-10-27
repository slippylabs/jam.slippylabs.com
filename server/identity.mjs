// Who is this browser? A slippylabs account if it is signed in, else its guest.
//
//  - The account comes from the admin console's /whoami (loopback, 127.0.0.1:8004), asked with the
//    browser's own domain-wide `session` cookie and nothing else. Answers are cached briefly per cookie.
//  - The guest is a signed `jb_guest` cookie ('<24 hex>.<hmac>'), handed out by GET /api/me. A forged or
//    missing one is no guest at all. New guests are rate-limited per address.
//  - JAM_TEST=1 (local tests ONLY) lets a `jb_test_user` cookie name the account outright.
//
//   const id = createIdentity({ secret, whoamiUrl, testAuth })
//   await id.account(cookieHeader)  -> 'name' | ''
//   id.guest(cookieHeader)          -> 'guest:<hex>' | null
//   id.newGuest(address)            -> { gid, cookie } | null (rate limited)

import crypto from 'node:crypto';
import http from 'node:http';

export const GUEST_COOKIE = 'jb_guest';
export const GUEST_PREFIX = 'guest:';
const GUESTS_PER_HOUR = 20;
const LOOKUPS_PER_MINUTE = 30;   // account checks one address may cause (cache hits are free)
const CACHE_MAX = 2000;
// The admin console's Flask session cookie: [.]payload.timestamp.signature, base64url. Anything else is not
// worth a round trip to the console every site's login depends on.
const SESSION_SHAPE = /^\.?[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{8,}$/;

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k && !(k in out)) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
}

export function createIdentity({ secret, whoamiUrl = 'http://127.0.0.1:8004/whoami', testAuth = false, log = () => {} }) {
  const mac = (gid) => crypto.createHmac('sha256', secret).update(`guest|${gid}`).digest('hex').slice(0, 32);
  const cache = new Map();      // session cookie -> { name, at }
  const starts = new Map();     // address -> [ms, ...]
  const lookups = new Map();    // address -> [ms, ...] account checks sent to the console

  function guest(header) {
    const v = parseCookies(header)[GUEST_COOKIE] || '';
    const [gid, m] = v.split('.');
    if (!/^[0-9a-f]{24}$/.test(gid || '') || !m) return null;
    const want = mac(gid);
    if (m.length !== want.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(want))) return null;
    return GUEST_PREFIX + gid;
  }
  const guestCookie = (gid) => `${gid}.${mac(gid)}`;

  function newGuest(address) {
    const now = Date.now();
    const recent = (starts.get(address) || []).filter((t) => now - t < 3600e3);
    if (recent.length >= GUESTS_PER_HOUR) { starts.set(address, recent); return null; }
    recent.push(now);
    starts.set(address, recent);
    if (starts.size > 5000) for (const [k, v] of starts) if (!v.length || now - v[v.length - 1] > 3600e3) starts.delete(k);
    const gid = crypto.randomBytes(12).toString('hex');
    return { gid, user: GUEST_PREFIX + gid, cookie: guestCookie(gid) };
  }

  function whoami(session) {
    return new Promise((resolve) => {
      const req = http.get(whoamiUrl, { headers: { cookie: `session=${session}`, host: 'admin.slippylabs.com' }, timeout: 2500 }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (body.length < 8192) body += c; });
        res.on('end', () => {
          try { const j = JSON.parse(body); resolve(j.authenticated && typeof j.username === 'string' ? j.username : ''); } catch { resolve(''); }
        });
      });
      req.on('timeout', () => { req.destroy(); resolve(''); });
      req.on('error', (e) => { log(`whoami failed: ${e.message}`); resolve(''); });
    });
  }

  /** The signed-in account for this cookie header ('' for none). `address` is who asked, for the rate limit. */
  async function account(header, address = '?') {
    const c = parseCookies(header);
    if (testAuth && c.jb_test_user) return String(c.jb_test_user).replace(/[^\w.-]/g, '').slice(0, 32);
    const session = c.session;
    if (!session || session.length > 4096 || !SESSION_SHAPE.test(session)) return '';
    const hit = cache.get(session);
    if (hit && Date.now() - hit.at < 30e3) return hit.name;
    // A flood of made-up session cookies must not become a flood of requests to the login console.
    const now = Date.now();
    const recent = (lookups.get(address) || []).filter((t) => now - t < 60e3);
    if (recent.length >= LOOKUPS_PER_MINUTE) { lookups.set(address, recent); return ''; }
    recent.push(now);
    lookups.set(address, recent);
    if (lookups.size > 5000) for (const [k, v] of lookups) if (!v.length || now - v[v.length - 1] > 60e3) lookups.delete(k);
    const name = await whoami(session);
    cache.delete(session);
    cache.set(session, { name, at: Date.now() });
    // Oldest first (a Map keeps insertion order): never more than CACHE_MAX, however fast they come.
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return name;
  }

  return { account, guest, guestCookie, newGuest };
}
