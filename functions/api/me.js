import { currentUser, json } from '../_shared.js';

export async function onRequestGet({ request, env }) {
  const u = await currentUser(request, env);
  return json({ user: u ? { id: u.id, name: u.name, avatar: u.avatar } : null });
}
