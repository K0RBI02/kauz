// Fude – öffentlicher Teil-Link (nur lesen, ohne Konto).
// Deploy: supabase functions deploy share --no-verify-jwt
// Aufruf: GET /functions/v1/share?sid=<16-stellige Teil-ID>
//
// Antwortet nur, wenn die Teil-ID existiert, nicht abgelaufen ist und die Seite nicht im
// Papierkorb liegt. Ausgeliefert wird nur diese eine Seite: Titel, Art und Yjs-Inhalt.
// Die Webseite getfude.app/s/<id> setzt daraus die Leseansicht zusammen.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type'
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'GET') return json(405, { error: 'method' });

  const sid = new URL(req.url).searchParams.get('sid') ?? '';
  // Gleiche Antwort für „falsches Format“, „gibt es nicht“ und „abgelaufen“: verrät nichts.
  const gone = () => json(404, { error: 'Dieser Link ist ungültig oder abgelaufen.' });
  if (!/^[a-z0-9]{16}$/.test(sid)) return gone();

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false }
  });

  const { data: share } = await db.from('shares').select('page_id, role, exp').eq('id', sid).maybeSingle();
  if (!share) return gone();
  if (share.exp && Date.parse(share.exp) <= Date.now()) return gone();

  const { data: page } = await db
    .from('pages')
    .select('id, kind, title, updated_at, trash_at')
    .eq('id', share.page_id)
    .maybeSingle();
  if (!page || page.trash_at) return gone();

  const { data: updates, error } = await db
    .from('page_updates')
    .select('data')
    .eq('page_id', page.id)
    .order('created_at');
  if (error) return json(500, { error: 'Seite konnte nicht geladen werden.' });

  return json(200, {
    page: { id: page.id, kind: page.kind, title: page.title, updated_at: page.updated_at },
    // Bearbeiten und Kommentieren gehen nur mit Konto, also in der App
    role: share.role,
    exp: share.exp,
    updates: (updates ?? []).map((u) => u.data)
  });
});
