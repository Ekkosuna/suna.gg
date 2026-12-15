import { sameSecret } from '../_shared.js';

// Export CSV des leads, protégé par la clé LEADS_KEY : /api/leads?key=...
// Dans Google Sheets : =IMPORTDATA("https://suna.gg/api/leads?key=TA_CLE")
const COLS = [
  ['discord_id', 'Discord ID'], ['username', 'Pseudo Discord'], ['display_name', 'Nom affiché'], ['email', 'E-mail'],
  ['verified', 'E-mail vérifié'], ['newsletter', 'Newsletter'], ['riot', 'Pseudo Riot'], ['rank', 'Rang'], ['role', 'Rôle'],
  ['locale', 'Langue'], ['first_login', 'Première connexion'], ['last_login', 'Dernière connexion'], ['logins', 'Nb connexions'],
];
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = ' ' + s; // évite l'injection de formules dans le tableur
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

// "15/12/2026 à 03:07" (heure de Paris), gardé en texte par le tableur
const parisDate = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} à ${p.hour}:${p.minute}`;
};

export async function onRequestGet({ request, env }) {
  const key = new URL(request.url).searchParams.get('key') || '';
  if (!sameSecret(key, env.LEADS_KEY || '')) return new Response('Accès refusé', { status: 403 });
  if (!env.DB) return new Response('Base non reliée', { status: 503 });
  let rows = [];
  try {
    rows = (await env.DB.prepare('SELECT * FROM leads ORDER BY first_login DESC').all()).results || [];
  } catch { rows = []; }
  const lines = [COLS.map(c => c[1]).join(',')];
  for (const r of rows) {
    lines.push(COLS.map(([k]) => {
      let v = r[k];
      if (k === 'verified' || k === 'newsletter') v = v ? 'oui' : 'non';
      if ((k === 'first_login' || k === 'last_login') && v) v = parisDate(v);
      if (k === 'discord_id' && v) v = 'ID ' + v; // texte, sinon le tableur arrondit les 18-19 chiffres
      return cell(v);
    }).join(','));
  }
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' } });
}
