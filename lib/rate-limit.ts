/**
 * Limiteur de débit en mémoire (fenêtre fixe).
 * Sur Vercel, chaque instance serverless a sa propre mémoire : c'est une
 * protection "au mieux" contre le brute-force. Pour une limite stricte et
 * partagée, remplacer le Map par Upstash Redis / Vercel KV.
 */
type Entry = { count: number; resetAt: number };
const store = new Map<string, Entry>();

function purge(now: number) {
  if (store.size < 500) return;
  for (const [k, v] of store) if (v.resetAt <= now) store.delete(k);
}

/** Vrai si la clé a atteint `max` échecs dans la fenêtre. */
export function isLimited(key: string, max: number): { limited: boolean; retryAfter: number } {
  const now = Date.now();
  const e = store.get(key);
  if (!e || e.resetAt <= now) return { limited: false, retryAfter: 0 };
  return { limited: e.count >= max, retryAfter: Math.ceil((e.resetAt - now) / 1000) };
}

export function hit(key: string, windowMs: number) {
  const now = Date.now();
  purge(now);
  const e = store.get(key);
  if (!e || e.resetAt <= now) store.set(key, { count: 1, resetAt: now + windowMs });
  else e.count += 1;
}

export function reset(key: string) {
  store.delete(key);
}
