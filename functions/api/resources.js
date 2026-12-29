import { currentUser, json } from '../_shared.js';
import { resReady } from '../_resources.js';

// GET /api/resources        → ressources du joueur connecté
// GET /api/resources?id=12  → téléchargement du fichier (seulement le sien)
export async function onRequestGet({ request, env }) {
  const u = await currentUser(request, env);
  if (!u) return json({ ok: false, error: 'login' }, 401);
  if (!env.DB) return json({ ok: true, items: [] });
  await resReady(env);
  const id = new URL(request.url).searchParams.get('id');
  if (id) {
    const r = await env.DB.prepare('SELECT * FROM resources WHERE id = ?1 AND discord_id = ?2').bind(id, u.id).first();
    if (!r) return new Response('Introuvable', { status: 404 });
    const f = await env.DB.prepare('SELECT data FROM resource_files WHERE resource_id = ?1').bind(r.id).first();
    if (!f || !f.data) return new Response('Introuvable', { status: 404 });
    return new Response(new Uint8Array(f.data), { headers: {
      'content-type': 'application/pdf', 'cache-control': 'private, no-store',
      'content-disposition': `inline; filename="${(r.filename || 'audit.pdf').replace(/[^\w .-]/g, '')}"`,
    } });
  }
  const rows = (await env.DB.prepare('SELECT id, kind, title, filename, size, created_at FROM resources WHERE discord_id = ?1 ORDER BY id DESC').bind(u.id).all()).results || [];
  return json({ ok: true, items: rows });
}
