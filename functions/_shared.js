// Outils partagés : cookies signés (HMAC-SHA256) pour la session et l'état OAuth.
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = (s) => b64u(enc.encode(s));
const fromB64u = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

async function key(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(obj, secret) {
  const body = b64uStr(JSON.stringify(obj));
  const sig = b64u(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  return body + '.' + sig;
}

export async function unsign(token, secret) {
  if (!token || !secret) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = b64u(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try {
    const obj = JSON.parse(fromB64u(body));
    if (obj.exp && Date.now() > obj.exp) return null;
    return obj;
  } catch { return null; }
}

export function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export const SESSION = 'sg_s';
export const OSTATE = 'sg_o';
export const SESSION_DAYS = 180;

export async function currentUser(request, env) {
  return unsign(getCookie(request, SESSION), env.SESSION_SECRET);
}

// Enregistre / met à jour le lead dans la base D1 (binding "DB").
const SCHEMA = `CREATE TABLE IF NOT EXISTS leads (
  discord_id TEXT PRIMARY KEY, username TEXT, display_name TEXT, email TEXT,
  verified INTEGER DEFAULT 0, newsletter INTEGER DEFAULT 0,
  riot TEXT DEFAULT '', rank TEXT DEFAULT '', role TEXT DEFAULT '', locale TEXT DEFAULT '',
  first_login TEXT, last_login TEXT, logins INTEGER DEFAULT 0)`;

export async function saveLead(env, d) {
  if (!env.DB) return;
  try {
    await env.DB.prepare(SCHEMA).run();
    const now = new Date().toISOString();
    if (d.type === 'login') {
      await env.DB.prepare(`INSERT INTO leads (discord_id, username, display_name, email, verified, newsletter, locale, first_login, last_login, logins)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, 1)
        ON CONFLICT(discord_id) DO UPDATE SET username = ?2, display_name = ?3, email = ?4, verified = ?5,
          newsletter = MAX(newsletter, ?6), locale = ?7, last_login = ?8, logins = logins + 1`)
        .bind(d.discord_id, d.username, d.display_name, d.email, d.verified ? 1 : 0, d.newsletter ? 1 : 0, d.locale, now).run();
    } else if (d.type === 'profile') {
      await env.DB.prepare('UPDATE leads SET riot = ?2, rank = ?3, role = ?4 WHERE discord_id = ?1')
        .bind(d.discord_id, d.riot, d.rank, d.role).run();
    }
  } catch (e) { console.log('db error', e && e.message); }
}

export function sameSecret(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

// Page où revenir après la connexion : "/matchups?champ=akali" (ou ancien format "#/...")
export const safeReturn = (r) => {
  if (typeof r !== 'string' || r.length > 200) return '/';
  if (r.startsWith('#/')) return r.slice(1);
  if (r.startsWith('/') && !r.startsWith('//') && !r.startsWith('/\\')) return r;
  return '/';
};
export const withParam = (path, kv) => path + (path.includes('?') ? '&' : '?') + kv;
