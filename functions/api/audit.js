import { currentUser, json, sameSecret } from '../_shared.js';

// Masterclass « Les clés pour monter en elo » : audit OP.GG gratuit, 5 places par semaine.
// GET  /api/audit                → places restantes cette semaine (+ si l'utilisateur connecté a déjà une demande)
// POST /api/audit                → envoie une demande (connexion Discord obligatoire)
// GET  /api/audit?key=LEADS_KEY  → export CSV des demandes (même clé que /api/leads)
// Notification facultative : variable AUDIT_WEBHOOK = URL d'un webhook Discord.
// Membre du Discord obligatoire : variables DISCORD_BOT_TOKEN (bot présent sur le serveur)
// et DISCORD_GUILD_ID (ID du serveur). Sans ces deux variables, la vérification est désactivée.

const LIMIT = 5;
const COOLDOWN_DAYS = 30; // une demande par personne tous les 30 jours

const SCHEMA = `CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, week TEXT, discord_id TEXT, username TEXT,
  opgg TEXT, rank TEXT, goal TEXT, role TEXT, champs TEXT, issue TEXT, created_at TEXT)`;

const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');

// Semaine du lundi 00:00 au dimanche 23:59, heure de Paris. Renvoie la date du lundi (AAAA-MM-JJ).
function parisWeek(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
    .formatToParts(now).map(x => [x.type, x.value]));
  const dow = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[p.weekday] ?? 0;
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - dow));
  return d.toISOString().slice(0, 10);
}

// true = membre, false = pas membre, null = vérification désactivée ou Discord injoignable (on laisse passer).
async function isMember(env, userId) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) return null;
  try {
    const r = await fetch(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}/members/${userId}`,
      { headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } });
    if (r.ok) return true;
    if (r.status === 404) return false;
    console.log('guild check', r.status);
  } catch (e) { console.log('guild check error', e && e.message); }
  return null;
}

async function ready(env) {
  await env.DB.prepare(SCHEMA).run();
}

async function usedThisWeek(env, week) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM audits WHERE week = ?1').bind(week).first();
  return (r && r.n) || 0;
}

const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = ' ' + s;
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'db' }, 503);
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  await ready(env);

  if (key !== null) {
    if (!sameSecret(key, env.LEADS_KEY || '')) return new Response('Accès refusé', { status: 403 });
    const rows = (await env.DB.prepare('SELECT * FROM audits ORDER BY id DESC').all()).results || [];
    const cols = [['week', 'Semaine du'], ['created_at', 'Reçu le'], ['username', 'Pseudo Discord'], ['discord_id', 'Discord ID'], ['opgg', 'OP.GG / Riot ID'], ['rank', 'Rang'], ['goal', 'Objectif'], ['role', 'Rôle'], ['champs', 'Champions'], ['issue', 'Ce qui bloque']];
    const lines = [cols.map(c => c[1]).join(',')];
    for (const r of rows) lines.push(cols.map(([k]) => cell(k === 'discord_id' && r[k] ? 'ID ' + r[k] : r[k])).join(','));
    return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' } });
  }

  const week = parisWeek();
  const used = await usedThisWeek(env, week);
  let mine = false, member = null;
  const u = await currentUser(request, env);
  if (u) {
    const since = new Date(Date.now() - COOLDOWN_DAYS * 864e5).toISOString();
    mine = !!(await env.DB.prepare('SELECT id FROM audits WHERE discord_id = ?1 AND created_at > ?2 LIMIT 1').bind(u.id, since).first());
    member = await isMember(env, u.id);
  }
  return json({ ok: true, limit: LIMIT, left: Math.max(0, LIMIT - used), mine, member, week });
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.DB) return json({ ok: false, error: 'db' }, 503);
  const u = await currentUser(request, env);
  if (!u) return json({ ok: false, error: 'login' }, 401);
  let b = {};
  try { b = await request.json(); } catch {}
  const d = {
    opgg: clean(b.opgg, 200), rank: clean(b.rank, 40), goal: clean(b.goal, 120),
    role: clean(b.role, 30), champs: clean(b.champs, 150), issue: clean(b.issue, 800),
  };
  if (!d.opgg || !d.rank || !d.goal) return json({ ok: false, error: 'fields' }, 400);
  if ((await isMember(env, u.id)) === false) return json({ ok: false, error: 'discord' }, 403);

  await ready(env);
  const since = new Date(Date.now() - COOLDOWN_DAYS * 864e5).toISOString();
  const already = await env.DB.prepare('SELECT id FROM audits WHERE discord_id = ?1 AND created_at > ?2 LIMIT 1').bind(u.id, since).first();
  if (already) return json({ ok: false, error: 'already' }, 409);

  const week = parisWeek();
  const now = new Date().toISOString();
  // Insertion seulement s'il reste une place cette semaine (vérification et ajout en une seule requête).
  const res = await env.DB.prepare(`INSERT INTO audits (week, discord_id, username, opgg, rank, goal, role, champs, issue, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
    WHERE (SELECT COUNT(*) FROM audits WHERE week = ?1) < ?11`)
    .bind(week, u.id, clean(u.name, 60), d.opgg, d.rank, d.goal, d.role, d.champs, d.issue, now, LIMIT).run();
  if (!res.meta || !res.meta.changes) return json({ ok: false, error: 'full', left: 0 }, 409);

  const left = Math.max(0, LIMIT - (await usedThisWeek(env, week)));
  if (env.AUDIT_WEBHOOK) {
    const field = (name, value) => ({ name, value: (value || '—').slice(0, 1000), inline: false });
    waitUntil(fetch(env.AUDIT_WEBHOOK, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'Audit OP.GG', allowed_mentions: { parse: [] },
        embeds: [{
          title: '🎯 Nouvelle demande d’audit OP.GG',
          description: `<@${u.id}> (${clean(u.name, 60)}) · ${LIMIT - left}/${LIMIT} cette semaine`,
          color: 0xD7FF4F,
          fields: [field('OP.GG / Riot ID', d.opgg), field('Rang', d.rank), field('Objectif', d.goal), field('Rôle', d.role), field('Champions', d.champs), field('Ce qui bloque', d.issue)],
          timestamp: now,
        }],
      }),
    }).catch(() => {}));
  }
  return json({ ok: true, left });
}
