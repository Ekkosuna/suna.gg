// Ressources du compte (audits OP.GG en PDF) : index et fichiers dans D1 (binding DB), 1,9 Mo max par fichier.
export const RES_SCHEMA = `CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT, audit_id INTEGER, kind TEXT, title TEXT,
  r2_key TEXT, filename TEXT, size INTEGER, created_at TEXT, dm TEXT)`;

const FILES_SCHEMA = 'CREATE TABLE IF NOT EXISTS resource_files (resource_id INTEGER PRIMARY KEY, data BLOB)';

export async function resReady(env) {
  await env.DB.prepare(RES_SCHEMA).run();
  await env.DB.prepare(FILES_SCHEMA).run();
}

// Message privé envoyé par le bot. Renvoie 'ok', 'closed' (MP fermés), 'off' (bot non configuré) ou 'err'.
export async function botDM(env, userId, content) {
  if (!env.DISCORD_BOT_TOKEN) return 'off';
  const H = { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' };
  try {
    const ch = await fetch('https://discord.com/api/v10/users/@me/channels', { method: 'POST', headers: H, body: JSON.stringify({ recipient_id: userId }) });
    if (!ch.ok) { console.log('dm channel', ch.status); return 'err'; }
    const { id } = await ch.json();
    const m = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, { method: 'POST', headers: H, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) });
    if (m.ok) return 'ok';
    const e = await m.json().catch(() => ({}));
    if (e.code === 50007) return 'closed';
    console.log('dm send', m.status, e.code);
  } catch (e) { console.log('dm error', e && e.message); }
  return 'err';
}
