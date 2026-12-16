// Quiz Ekko : quiz du jour (10 questions, les mêmes pour tout le monde, classement quotidien)
// et entraînement libre. La banque est côté serveur : les réponses du quiz du jour ne sont
// envoyées qu'une fois la question répondue.
import { currentUser, json } from '../_shared.js';
import { BANK } from '../_quizbank.js';

const PER_DAY = 10;
const EPOCH = Date.UTC(2026, 11, 1); // jour 0 du cycle

const SCHEMA = `CREATE TABLE IF NOT EXISTS quiz_plays (
  day TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT, avatar TEXT,
  answers TEXT DEFAULT '', score INTEGER DEFAULT 0, started INTEGER, finished INTEGER,
  PRIMARY KEY (day, user_id))`;

// Date du jour à Paris, au format AAAA-MM-JJ
export function parisDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const dayIndex = (day) => Math.floor((Date.parse(day + 'T00:00:00Z') - EPOCH) / 864e5);

// Générateur pseudo-aléatoire déterministe (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seededShuffle(arr, seed) {
  const r = rng(seed), a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const hash = (s) => {
  let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  // brassage final (murmur3) : sinon deux jours proches donnent des ordres trop semblables
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
};

// Les 10 questions du jour : on parcourt la banque sans répétition, puis on remélange à chaque cycle.
export function dailyIds(day) {
  const d = Math.max(0, dayIndex(day));
  const per = Math.floor(BANK.length / PER_DAY);
  const cycle = Math.floor(d / per), slot = d % per;
  const perm = seededShuffle(BANK.map((_, i) => i), 0x5EED + cycle * 7919);
  return perm.slice(slot * PER_DAY, slot * PER_DAY + PER_DAY);
}
// Ordre des réponses : fixe pour une question donnée un jour donné (le même pour tout le monde)
const optOrder = (day, id) => seededShuffle([0, 1, 2, 3], hash(day + ':' + id));

function publicQ(day, id) {
  const q = BANK[id], order = optOrder(day, id);
  return { c: q.c, fr: { q: q.fr.q, a: order.map(k => q.fr.a[k]) }, en: { q: q.en.q, a: order.map(k => q.en.a[k]) } };
}
const goodIndex = (day, id) => optOrder(day, id).indexOf(0);
const expl = (id) => ({ fr: BANK[id].fr.e, en: BANK[id].en.e });

async function db(env) { if (!env.DB) return null; await env.DB.prepare(SCHEMA).run(); return env.DB; }

function stateOf(day, ids, row) {
  const picks = row && row.answers ? row.answers.split(',').map(Number) : [];
  return {
    answers: picks.map((k, i) => ({ k, good: goodIndex(day, ids[i]), e: expl(ids[i]) })),
    score: row ? row.score : 0,
    done: !!(row && row.finished),
    time: row && row.finished ? row.finished - row.started : null,
  };
}

async function board(DB, day, uid) {
  const { results } = await DB.prepare(`SELECT user_id, name, avatar, score, finished - started AS t FROM quiz_plays
    WHERE day = ?1 AND finished IS NOT NULL ORDER BY score DESC, t ASC, finished ASC LIMIT 50`).bind(day).all();
  const rows = (results || []).map((r, i) => ({ rank: i + 1, name: r.name || 'Joueur', avatar: r.avatar || null, score: r.score, time: r.t, me: r.user_id === uid }));
  const total = (await DB.prepare('SELECT COUNT(*) AS n FROM quiz_plays WHERE day = ?1 AND finished IS NOT NULL').bind(day).first())?.n || 0;
  let me = rows.find(r => r.me) || null;
  if (!me && uid) {
    const mine = await DB.prepare('SELECT score, finished - started AS t, finished FROM quiz_plays WHERE day = ?1 AND user_id = ?2 AND finished IS NOT NULL').bind(day, uid).first();
    if (mine) {
      const better = await DB.prepare(`SELECT COUNT(*) AS n FROM quiz_plays WHERE day = ?1 AND finished IS NOT NULL AND
        (score > ?2 OR (score = ?2 AND (finished - started) < ?3) OR (score = ?2 AND (finished - started) = ?3 AND finished < ?4))`).bind(day, mine.score, mine.t, mine.finished).first();
      me = { rank: (better?.n || 0) + 1, score: mine.score, time: mine.t, me: true };
    }
  }
  return { day, total, rows, me };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url), a = url.searchParams.get('a') || 'today';
  const today = parisDay(), ids = dailyIds(today);
  const u = await currentUser(request, env);

  if (a === 'practice') {
    // Entraînement : 10 questions au hasard hors quiz du jour, avec les réponses
    const pool = BANK.map((_, i) => i).filter(i => !ids.includes(i));
    const pick = seededShuffle(pool, (Math.random() * 2 ** 32) >>> 0).slice(0, PER_DAY);
    return json({ qs: pick.map(id => { const q = BANK[id]; return { c: q.c, fr: q.fr, en: q.en }; }) });
  }

  const DB = await db(env);
  if (a === 'board') {
    if (!DB) return json({ error: 'db' }, 503);
    let day = url.searchParams.get('day') || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) day = today;
    return json(await board(DB, day, u && u.id));
  }

  // Quiz du jour
  const base = { day: today, n: PER_DAY, size: BANK.length };
  if (!u) return json({ ...base, login: true });
  if (!DB) return json({ error: 'db' }, 503);
  const row = await DB.prepare('SELECT * FROM quiz_plays WHERE day = ?1 AND user_id = ?2').bind(today, u.id).first();
  // Pas encore lancé : on n'envoie pas les questions, le chrono démarre au clic sur « Lancer le quiz »
  if (!row) return json({ ...base, start: true });
  return json({ ...base, qs: ids.map(id => publicQ(today, id)), ...stateOf(today, ids, row), started: row.started, now: Date.now() });
}

export async function onRequestPost({ request, env }) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: 'login' }, 401);
  const DB = await db(env);
  if (!DB) return json({ error: 'db' }, 503);
  let body; try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  const today = parisDay(), ids = dailyIds(today);
  if (body.start) {
    // Lancement du quiz : le chrono démarre maintenant (une seule fois par jour)
    await DB.prepare('INSERT OR IGNORE INTO quiz_plays (day, user_id, name, avatar, started) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(today, u.id, u.name || 'Joueur', u.avatar || null, Date.now()).run();
    const row = await DB.prepare('SELECT * FROM quiz_plays WHERE day = ?1 AND user_id = ?2').bind(today, u.id).first();
    return json({ day: today, n: PER_DAY, size: BANK.length, qs: ids.map(id => publicQ(today, id)), ...stateOf(today, ids, row), started: row.started, now: Date.now() });
  }
  // Le client envoie le jour affiché : si minuit est passé entre-temps, on le signale
  if (body.day && body.day !== today) return json({ error: 'newday' }, 409);
  const i = Number(body.i), k = Number(body.k);
  if (!Number.isInteger(i) || !Number.isInteger(k) || k < 0 || k > 3 || i < 0 || i >= PER_DAY) return json({ error: 'bad' }, 400);
  const row = await DB.prepare('SELECT * FROM quiz_plays WHERE day = ?1 AND user_id = ?2').bind(today, u.id).first();
  if (!row) return json({ error: 'start' }, 409);
  const picks = row.answers ? row.answers.split(',') : [];
  if (row.finished || picks.length !== i) return json({ error: 'order', ...stateOf(today, ids, row) }, 409);
  const good = goodIndex(today, ids[i]), ok = k === good;
  picks.push(String(k));
  const score = row.score + (ok ? 1 : 0), done = picks.length === PER_DAY, now = Date.now();
  // Mise à jour conditionnelle : une seule réponse par question, même en cas de double clic
  const res = await DB.prepare(`UPDATE quiz_plays SET answers = ?3, score = ?4, finished = ?5, name = ?6, avatar = ?7
    WHERE day = ?1 AND user_id = ?2 AND answers = ?8 AND finished IS NULL`)
    .bind(today, u.id, picks.join(','), score, done ? now : null, u.name || 'Joueur', u.avatar || null, row.answers || '').run();
  if (!res.meta || !res.meta.changes) {
    const cur = await DB.prepare('SELECT * FROM quiz_plays WHERE day = ?1 AND user_id = ?2').bind(today, u.id).first();
    return json({ error: 'order', ...stateOf(today, ids, cur) }, 409);
  }
  const out = { ok, good, e: expl(ids[i]), score, done };
  if (done) { out.time = now - row.started; out.board = await board(DB, today, u.id); }
  return json(out);
}
