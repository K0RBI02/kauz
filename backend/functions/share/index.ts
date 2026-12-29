// Kauz – öffentlicher Teil-Link (nur lesen, ohne Konto).
// Deploy: siehe docs/DEVELOPMENT.md → Public links
// Aufruf: GET /functions/v1/share?sid=<16-stellige Teil-ID>
//
// Antwortet nur, wenn die Teil-ID existiert, nicht abgelaufen ist und die Seite nicht im
// Papierkorb liegt. Ausgeliefert wird nur diese eine Seite: Titel, Art und Yjs-Inhalt.
// Die Leseseite in web/ setzt daraus die Leseansicht zusammen.
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as Y from 'npm:yjs@13.6.27';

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

// The secret key of the project. Projects that only have the old keys still get SUPABASE_SERVICE_ROLE_KEY.
const secretKey = () => {
  const keys: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  return keys.default ?? Object.values(keys)[0] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
};

/**
 * The stored updates still contain text that was deleted or overwritten since. Whoever has the link gets only what the
 * page shows now, so nothing but the current content leaves the server.
 */
function currentContent(updates: string[]): string {
  const doc = new Y.Doc();
  doc.transact(() => updates.forEach((u) => Y.applyUpdate(doc, Uint8Array.from(atob(u), (c) => c.charCodeAt(0)))));
  // Tables keep a second copy for editing together, also of deleted tables. The reading page doesn't use it.
  doc.transact(() => [...doc.share.keys()].filter((name) => name !== 'default').forEach((name) => doc.getMap(name).clear()));
  // Parts whose beginning is missing can't be shown, but would be sent along
  doc.store.pendingStructs = null;
  doc.store.pendingDs = null;
  let text = '';
  for (const byte of Y.encodeStateAsUpdate(doc)) text += String.fromCharCode(byte);
  return btoa(text);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'GET') return json(405, { error: 'method' });

  const sid = new URL(req.url).searchParams.get('sid') ?? '';
  // Gleiche Antwort für „falsches Format“, „gibt es nicht“ und „abgelaufen“: verrät nichts.
  const gone = () => json(404, { error: 'Dieser Link ist ungültig oder abgelaufen.' });
  if (!/^[a-z0-9]{16}$/.test(sid)) return gone();

  const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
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

  // The server hands out 1000 rows at a time. A missing one could be the one that deletes something.
  const updates: string[] = [];
  for (let more = true; more; ) {
    const { data, error } = await db
      .from('page_updates')
      .select('data')
      .eq('page_id', page.id)
      .order('created_at')
      .order('id')
      .range(updates.length, updates.length + 999);
    if (error) return json(500, { error: 'Seite konnte nicht geladen werden.' });
    updates.push(...data.map((u) => u.data));
    more = data.length > 0;
  }

  return json(200, {
    page: { id: page.id, kind: page.kind, title: page.title, updated_at: page.updated_at },
    // Bearbeiten und Kommentieren gehen nur mit Konto, also in der App
    role: share.role,
    exp: share.exp,
    updates: [currentContent(updates)]
  });
});
