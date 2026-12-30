// Kauz – Status für Statusseiten (z. B. WUNK) und Monitoring.
// Deploy: supabase functions deploy status --no-verify-jwt
// Aufruf: GET oder POST /functions/v1/status  (flache Felder; ?format=nested für gruppierte Ausgabe)
//
// Öffentlich (ohne Token): Gesamtstatus und je Baustein ok/Antwortzeit, dazu die neueste App-Version.
// Mit „Authorization: Bearer <STATUS_TOKEN>“ zusätzlich Zahlen (Konten, Teams, Seiten, aktive Geräte).
// Keine Inhalte, keine Namen, keine E-Mail-Adressen.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   STATUS_TOKEN          beliebiges langes Geheimnis für die Zahlen (optional)
//   STATUS_POWERSYNC_URL  z. B. https://6b07….powersync.journeyapps.com (optional, sonst ohne Sync-Prüfung)
//   STATUS_GITHUB_REPO    z. B. K0RBI02/kauz (optional, Standard K0RBI02/kauz)
//   STATUS_GITHUB_TOKEN   Lese-Token, nötig wenn das Repo privat ist (optional, sonst ohne App-Version)
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type'
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });

// The secret key of the project. Projects that only have the old keys still get SUPABASE_SERVICE_ROLE_KEY.
const secretKey = () => {
  const keys: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  return keys.default ?? Object.values(keys)[0] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
};

type Check = { ok: boolean; latency_ms: number; error?: string };

async function timed(f: () => Promise<void>, ms = 5000): Promise<Check> {
  const t0 = performance.now();
  try {
    await Promise.race([f(), new Promise((_r, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung')), ms))]);
    return { ok: true, latency_ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { ok: false, latency_ms: Math.round(performance.now() - t0), error: String((e as Error).message ?? e).slice(0, 120) };
  }
}

// Neueste Version von GitHub, 10 Minuten zwischengespeichert (GitHub erlaubt ohne Login 60 Abrufe pro Stunde)
let rel: { at: number; v: { tag: string; name: string; published_at: string } | null } = { at: 0, v: null };
let relErr = '';
async function latestRelease() {
  if (Date.now() - rel.at < 10 * 60_000) return rel.v;
  const repo = Deno.env.get('STATUS_GITHUB_REPO') || 'K0RBI02/kauz';
  try {
    const gh = Deno.env.get('STATUS_GITHUB_TOKEN');
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=1`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'kauz-status', ...(gh ? { Authorization: `Bearer ${gh}` } : {}) }
    });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    const x = (await r.json())?.[0];
    // Nur Treffer merken; Fehler (z. B. Token fehlt noch) nicht 10 Minuten festhalten
    if (x) rel = { at: Date.now(), v: { tag: x.tag_name, name: x.name, published_at: x.published_at ?? x.created_at } };
    else relErr = 'keine Releases';
  } catch (e) {
    relErr = String((e as Error).message ?? e);
    return rel.v;
  }
  return rel.v;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'GET' && req.method !== 'POST') return json(405, { error: 'method' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const key = secretKey();
  const db = createClient(url, key, { auth: { persistSession: false } });

  const token = Deno.env.get('STATUS_TOKEN') ?? '';
  const auth = req.headers.get('authorization') ?? '';
  const detailed = token.length >= 16 && auth === `Bearer ${token}`;

  const ps = (Deno.env.get('STATUS_POWERSYNC_URL') ?? '').replace(/\/+$/, '');

  const [database, login, sync, version] = await Promise.all([
    timed(async () => {
      // Kein HEAD: sonst fehlt bei einem Fehler die Meldung
      const { error, status } = await db.from('workspaces').select('id').limit(1);
      if (error) throw new Error(`${status} ${error.code ?? ''} ${error.message || error.hint || 'ohne Meldung'}`.trim());
    }),
    timed(async () => {
      const r = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    }),
    ps
      ? timed(async () => {
          const r = await fetch(`${ps}/probes/liveness`);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
        })
      : Promise.resolve(null),
    latestRelease()
  ]);

  const components: Record<string, Check> = { database, login };
  if (sync) components.sync = sync;
  const bad = Object.values(components).filter((c) => !c.ok).length;
  const status = bad === 0 ? 'ok' : bad === Object.keys(components).length ? 'down' : 'degraded';

  // Flach, damit Statusseiten wie WUNK jedes Feld direkt anzeigen können (keine verschachtelten Objekte).
  // ?format=nested liefert die Bausteine gruppiert.
  const nested = new URL(req.url).searchParams.get('format') === 'nested';
  const body: Record<string, unknown> = {
    service: 'kauz',
    status,
    ok: bad === 0,
    checked_at: new Date().toISOString(),
    app_version: version?.tag ?? null,
    app_released_at: version?.published_at ?? null
  };
  if (!version && relErr) body.app_error = relErr;
  for (const [k, c] of Object.entries(components)) {
    body[`${k}_ok`] = c.ok;
    body[`${k}_ms`] = c.latency_ms;
    if (c.error) body[`${k}_error`] = c.error;
  }
  if (nested) body.components = components;

  if (detailed) {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const errs: string[] = [];
    const count = async (t: string, f?: (q: any) => any) => {
      let q = db.from(t).select('*', { count: 'exact' }).limit(1);
      if (f) q = f(q);
      const { count: n, error, status } = await q;
      if (error) errs.push(`${t}: ${status} ${error.message || error.code || ''}`.trim());
      return n ?? 0;
    };
    const [accounts, teams, pages, protocols, devices, active24h, edits24h] = await Promise.all([
      count('profiles', (q) => q.not('email', 'like', '%@agent.invalid')),
      count('workspaces', (q) => q.eq('kind', 'team')),
      count('pages', (q) => q.is('trash_at', null).eq('kind', 'doc')),
      count('pages', (q) => q.is('trash_at', null).eq('kind', 'proto')),
      count('approved_sessions'),
      count('approved_sessions', (q) => q.gte('seen_at', since)),
      count('page_updates', (q) => q.gte('created_at', since))
    ]);
    const stats = { accounts, teams, documents: pages, protocols, devices, devices_active_24h: active24h, edits_24h: edits24h };
    if (nested) body.stats = stats;
    else Object.assign(body, stats);
    if (errs.length) body.stats_errors = errs.join('; ');
  }

  return json(200, body);
});
