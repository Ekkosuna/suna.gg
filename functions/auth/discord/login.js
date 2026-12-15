import { sign, cookie, OSTATE, safeReturn } from '../../_shared.js';

export async function onRequestGet({ request, env }) {
  if (!env.DISCORD_CLIENT_ID || !env.SESSION_SECRET) return new Response('Connexion Discord pas encore configurée.', { status: 503 });
  const url = new URL(request.url);
  const state = crypto.randomUUID();
  const st = await sign({ s: state, r: safeReturn(url.searchParams.get('r')), nl: url.searchParams.get('nl') === '1', exp: Date.now() + 10 * 60 * 1000 }, env.SESSION_SECRET);
  const auth = new URL('https://discord.com/oauth2/authorize');
  auth.searchParams.set('client_id', env.DISCORD_CLIENT_ID);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('redirect_uri', `${url.origin}/auth/discord/callback`);
  auth.searchParams.set('scope', 'identify email');
  auth.searchParams.set('state', state);
  auth.searchParams.set('prompt', 'none');
  return new Response(null, { status: 302, headers: { Location: auth.toString(), 'Set-Cookie': cookie(OSTATE, st, 600) } });
}
