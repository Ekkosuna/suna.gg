import { sign, unsign, getCookie, cookie, OSTATE, SESSION, SESSION_DAYS, saveLead, withParam } from '../../_shared.js';

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const fail = (why) => {
    console.log('login failed:', why);
    return new Response(null, { status: 302, headers: { Location: '/?login=err', 'Set-Cookie': cookie(OSTATE, '', 0) } });
  };
  const st = await unsign(getCookie(request, OSTATE), env.SESSION_SECRET);
  const code = url.searchParams.get('code');
  if (!st || !code || url.searchParams.get('state') !== st.s) return fail('state');

  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${url.origin}/auth/discord/callback`,
    }),
  });
  if (!tokenRes.ok) return fail('token ' + tokenRes.status);
  const { access_token } = await tokenRes.json();

  const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
  if (!meRes.ok) return fail('me ' + meRes.status);
  const u = await meRes.json();

  const name = u.global_name || u.username;
  const avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null;
  const session = await sign({ id: u.id, name, avatar, exp: Date.now() + SESSION_DAYS * 864e5 }, env.SESSION_SECRET);

  waitUntil(saveLead(env, {
    type: 'login',
    discord_id: u.id,
    username: u.username,
    display_name: name,
    email: u.email || '',
    verified: !!u.verified,
    newsletter: !!st.nl,
    locale: u.locale || '',
  }));

  const headers = new Headers({ Location: withParam(st.r || '/', 'login=ok') });
  headers.append('Set-Cookie', cookie(SESSION, session, SESSION_DAYS * 86400));
  headers.append('Set-Cookie', cookie(OSTATE, '', 0));
  return new Response(null, { status: 302, headers });
}
