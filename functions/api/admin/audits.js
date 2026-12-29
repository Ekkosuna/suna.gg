import { json, sameSecret } from '../../_shared.js';
import { resReady, botDM } from '../../_resources.js';

// Page admin /admin-audits (clé LEADS_KEY dans l'en-tête x-admin-key).
// GET  /api/admin/audits                      → demandes d'audit + PDF déjà déposés
// POST /api/admin/audits (multipart: audit_id, file[, notify]) → dépose le PDF dans le compte du joueur et lui envoie un MP via le bot
const MAX = 15 * 1024 * 1024;

const ok = (request, env) => sameSecret(request.headers.get('x-admin-key') || '', env.LEADS_KEY || '');

export async function onRequestGet({ request, env }) {
  if (!ok(request, env)) return json({ ok: false, error: 'key' }, 403);
  if (!env.DB) return json({ ok: false, error: 'db' }, 503);
  await resReady(env);
  let audits = [];
  try { audits = (await env.DB.prepare('SELECT id, week, discord_id, username, opgg, rank, role, created_at FROM audits ORDER BY id DESC LIMIT 200').all()).results || []; } catch {}
  const files = (await env.DB.prepare("SELECT id, audit_id, filename, created_at, dm FROM resources WHERE kind = 'audit'").all()).results || [];
  const byAudit = Object.fromEntries(files.map(f => [f.audit_id, f]));
  return json({ ok: true, storage: !!env.FILES, bot: !!env.DISCORD_BOT_TOKEN, audits: audits.map(a => ({ ...a, file: byAudit[a.id] || null })) });
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!ok(request, env)) return json({ ok: false, error: 'key' }, 403);
  if (!env.DB || !env.FILES) return json({ ok: false, error: 'storage' }, 503);
  const form = await request.formData().catch(() => null);
  const file = form && form.get('file');
  const auditId = form && parseInt(form.get('audit_id'), 10);
  if (!file || typeof file === 'string' || !auditId) return json({ ok: false, error: 'fields' }, 400);
  if (file.size > MAX) return json({ ok: false, error: 'size' }, 413);
  const buf = await file.arrayBuffer();
  if (new TextDecoder().decode(buf.slice(0, 5)) !== '%PDF-') return json({ ok: false, error: 'pdf' }, 400);

  const a = await env.DB.prepare('SELECT id, discord_id, username FROM audits WHERE id = ?1').bind(auditId).first();
  if (!a) return json({ ok: false, error: 'audit' }, 404);
  await resReady(env);

  const key = `audits/${a.discord_id}/${a.id}-${Date.now()}.pdf`;
  await env.FILES.put(key, buf, { httpMetadata: { contentType: 'application/pdf' } });
  const now = new Date().toISOString();
  const filename = (file.name || 'Audit OPGG.pdf').slice(0, 120);
  const prev = await env.DB.prepare("SELECT id, r2_key FROM resources WHERE kind = 'audit' AND audit_id = ?1").bind(a.id).first();
  if (prev) {
    await env.DB.prepare('UPDATE resources SET r2_key = ?2, filename = ?3, size = ?4, created_at = ?5 WHERE id = ?1').bind(prev.id, key, filename, buf.byteLength, now).run();
    waitUntil(env.FILES.delete(prev.r2_key).catch(() => {}));
  } else {
    await env.DB.prepare("INSERT INTO resources (discord_id, audit_id, kind, title, r2_key, filename, size, created_at) VALUES (?1, ?2, 'audit', ?3, ?4, ?5, ?6, ?7)")
      .bind(a.discord_id, a.id, 'Ton audit OP.GG', key, filename, buf.byteLength, now).run();
  }

  let dm = 'skip';
  if (form.get('notify') !== '0') {
    const origin = new URL(request.url).origin;
    dm = await botDM(env, a.discord_id, `Salut ! Ton audit OP.GG est prêt 🎯\nTu le trouves dans ton compte, section « Mes ressources » : ${origin}/compte\nBonne lecture, et applique les points dès ta prochaine game. — Ekkosuna`);
    await env.DB.prepare("UPDATE resources SET dm = ?2 WHERE kind = 'audit' AND audit_id = ?1").bind(a.id, dm).run();
  }
  return json({ ok: true, dm, replaced: !!prev });
}
