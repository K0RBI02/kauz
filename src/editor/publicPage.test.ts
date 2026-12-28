import { describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import * as Y from 'yjs';

vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import { toBase64 } from '../lib/pages';
import { docSchema } from './docSchema';
import * as sheet from './webEntry';
import page from '../../web/s.html?raw';
import copy from '../../web/404.html?raw';

/** Runs the script of web/s.html with a shared page and returns the content it shows. */
async function show(...content: JSONContent[]): Promise<string> {
  const doc = prosemirrorJSONToYDoc(docSchema(), { type: 'doc', content }, 'default');
  const body = { page: { id: 'p', kind: 'doc', title: 'Angebot', updated_at: '2026-12-28T10:00:00Z' }, updates: [toBase64(Y.encodeStateAsUpdate(doc))] };
  const elements: Record<string, { innerHTML: string }> = {};
  const given = {
    ...sheet,
    Y,
    document: { getElementById: (id: string) => (elements[id] ??= { innerHTML: '' }) },
    location: { pathname: '/s/abcdefghijklmnop', search: '' },
    window: {},
    fetch: async () => ({ ok: true, json: async () => body })
  };
  const script = page
    .split('<script type="module">')[1]
    .split('</script>')[0]
    .replace(/^ *import .*$/gm, '');
  new Function(...Object.keys(given), script)(...Object.values(given));
  await vi.waitFor(() => expect(elements.main.innerHTML).not.toBe(''));
  return elements.main.innerHTML.split('</div>\n')[1].trim();
}
const text = (value: string, ...marks: JSONContent['marks'] & object) => ({ type: 'text', text: value, marks });
const paragraph = (...content: JSONContent[]) => ({ type: 'paragraph', content });
const link = (href: string) => ({ type: 'link', attrs: { href } });

describe('public page', () => {
  it('shows links and formats like the app', async () => {
    const html = await show(
      { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [text('Preise')] },
      { ...paragraph(text('neu', { type: 'underline' }), text(' und '), text('wichtig', { type: 'highlight' })), attrs: { textAlign: 'right' } },
      paragraph(text('Mehr', link('https://kauz.app/?a=1&b=2')))
    );
    expect(html).toBe(
      '<h2 style="text-align:center">Preise</h2>' +
        '<p style="text-align:right"><u>neu</u> und <mark>wichtig</mark></p>' +
        '<p><a href="https://kauz.app/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">Mehr</a></p>'
    );
  });

  it('shows a link in a footnote', async () => {
    const html = await show(paragraph(text('[^1]: Quelle '), text('kauz.app', link('http://kauz.app'))));
    expect(html).toContain('<sup class="fn">1</sup> Quelle <a href="http://kauz.app/" ');
  });

  it('leaves out links that would run something', async () => {
    for (const href of [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      'java\nscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//example.com',
      ''
    ])
      expect(await show(paragraph(text('Mehr', link(href))))).toBe('<p>Mehr</p>');
  });

  it('is the same under both addresses', () => {
    expect(copy).toBe(page);
  });
});
