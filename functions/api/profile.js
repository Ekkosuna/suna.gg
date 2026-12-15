import { currentUser, json, saveLead } from '../_shared.js';

const clean = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export async function onRequestPost({ request, env, waitUntil }) {
  const u = await currentUser(request, env);
  if (!u) return json({ ok: false }, 401);
  let body = {};
  try { body = await request.json(); } catch {}
  waitUntil(saveLead(env, { type: 'profile', discord_id: u.id, riot: clean(body.riot, 40), rank: clean(body.rank, 30), role: clean(body.role, 20) }));
  return json({ ok: true });
}
