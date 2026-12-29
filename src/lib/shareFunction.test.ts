import { expect, it, vi } from 'vitest';
import { transformWithOxc } from 'vite';
import * as Y from 'yjs';
import { toBase64 } from './pages';
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import source from '../../backend/functions/share/index.ts?raw';

/** Runs the edge function with a page made of these updates. The database hands out 1000 rows at a time. */
async function share(updates: string[], env: Record<string, string>) {
  let handler!: (r: Request) => Promise<Response>;
  let usedKey = '';
  const rows: Record<string, unknown> = {
    shares: { page_id: 'p', role: 'read', exp: null },
    pages: { id: 'p', kind: 'doc', title: 'Angebot', updated_at: '', trash_at: null }
  };
  const table = (name: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      order: () => q,
      maybeSingle: async () => ({ data: rows[name] }),
      range: async (from: number, to: number) => ({ data: updates.slice(from, Math.min(to + 1, from + 1000)).map((data) => ({ data })) })
    };
    return q;
  };
  const js = (await transformWithOxc(source.replace(/^import .*$/gm, ''), 'share.ts')).code;
  new Function('Deno', 'createClient', 'Y', js)(
    { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => (handler = h) },
    (_url: string, key: string) => ((usedKey = key), { from: table }),
    Y
  );
  const body = await (await handler(new Request('https://x.test/share?sid=abcdefghijklmnop'))).json();
  const bytes = (body.updates as string[]).map((u) => Uint8Array.from(atob(u), (c) => c.charCodeAt(0)));
  const doc = new Y.Doc();
  bytes.forEach((u) => Y.applyUpdate(doc, u));
  return { usedKey, sent: bytes.map((b) => new TextDecoder().decode(b)).join(''), shown: doc.getXmlFragment('default').toString() };
}

function page(edit: (text: Y.XmlText, doc: Y.Doc) => void) {
  const doc = new Y.Doc();
  const updates: string[] = [];
  doc.on('update', (u: Uint8Array) => updates.push(toBase64(u)));
  const text = new Y.XmlText();
  const p = new Y.XmlElement('paragraph');
  doc.getXmlFragment('default').insert(0, [p]);
  p.insert(0, [text]);
  edit(text, doc);
  return updates;
}

it('sends only what the page shows now', async () => {
  const updates = page((text, doc) => {
    text.insert(0, 'Preis: SECRET 900 €');
    text.delete(7, 7);
    doc.getMap('sheets').set('deleted table', 'SECRET');
  });
  expect(updates.map(atob).join('')).toContain('SECRET');
  const { sent, shown } = await share(updates, { SUPABASE_SERVICE_ROLE_KEY: 'old' });
  expect(shown).toBe('<paragraph>Preis: 900 €</paragraph>');
  expect(sent).not.toContain('SECRET');
});

it('takes in more than 1000 changes', async () => {
  const updates = page((text) => {
    for (let i = 0; i < 1100; i++) text.insert(i, 'x');
    text.delete(0, 1099);
  });
  expect((await share(updates, {})).shown).toBe('<paragraph>x</paragraph>');
});

it('prefers the new secret key', async () => {
  const old = { SUPABASE_SERVICE_ROLE_KEY: 'old' };
  expect((await share([], old)).usedKey).toBe('old');
  expect((await share([], { ...old, SUPABASE_SECRET_KEYS: '{}' })).usedKey).toBe('old');
  expect((await share([], { ...old, SUPABASE_SECRET_KEYS: '{"default":"sb_secret_1"}' })).usedKey).toBe('sb_secret_1');
});
