import { cookie, SESSION } from '../_shared.js';

export async function onRequestPost() {
  return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(SESSION, '', 0) } });
}
