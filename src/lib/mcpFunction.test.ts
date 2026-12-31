import { describe, expect, it, vi } from 'vitest';
import { transformWithOxc } from 'vite';
import { getSchema } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { ySyncPluginKey, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import type { Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
vi.mock('@tauri-apps/api/path', () => ({ appDataDir: () => '' }));
vi.mock('@powersync/tauri-plugin', () => import('../test/powersync'));
import source from '../../backend/functions/mcp/index.ts?raw';
import { docSchema } from '../editor/docSchema';
import { protoExtensions } from '../editor/proto';
import { anchorOf, blocksOf, blockText, findBlock } from '../editor/commentAnchor';
import { sealed, SheetStore, withIds } from '../editor/sheetStore';
import { calc, parseGrid } from '../editor/sheetEngine';
import { tasksOf } from '../editor/taskSync';
import { some, stopsOf } from '../editor/agentCursor';
import { fromBase64, toBase64 } from './pages';
import { tasksIn } from './tasks';

type Op = { action: string; block?: string; after?: string; text?: string; cells?: { cell: string; value: string }[] };
type Saved = { data: string; undo: string | null; tasks: { id: string }[]; gone: string[] };
type Comment = { id: string; author: string; text: string; at: string; anchor: string | null; mine: boolean; counts: boolean; question: boolean; resolved?: boolean };
type Page = { anchor(ref: string): string; threads(c: Comment[]): { ref?: string; about: string; list: Comment[] }[]; doc: Y.Doc; blocks(): { ref: string; text: string }[]; text(): string; results(): string[]; applyAll(ops: Op[]): Saved; finish(id: string): Saved };
const js = (await transformWithOxc(source.replace(/^import .*$/gm, ''), 'mcp.ts')).code;
const { Page, news } = new Function('Deno', 'createClient', 'Y', 'calc', 'SheetStore', `${js}\nreturn { Page, news };`)({ env: { get: () => '' }, serve: () => undefined }, () => ({}), Y, calc, SheetStore) as {
  Page: new (updates: string[], kind: string, people: { id: string; name: string }[]) => Page;
  news: (page: Page, comments: Comment[], known: string[]) => string[];
};

const ANNA = 'aaaaaaaa-0000-0000-0000-000000000001';
const people = [
  { id: ANNA, name: 'Anna Berger' },
  { id: 'claude', name: 'Claude' }
];
const schemas = { doc: docSchema(), proto: getSchema(protoExtensions()) };
/** The page as the editor of the app reads it. Fails if anything in it does not belong there. */
function shown(doc: Y.Doc, kind: 'doc' | 'proto' = 'doc'): PMNode {
  const before = Y.encodeStateVector(doc);
  const node = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment('default'), schemas[kind]);
  node.check();
  // The editor throws out what it can't read
  expect(Y.encodeStateVector(doc)).toEqual(before);
  return node;
}
const open = (updates: string[], kind = 'doc') => new Page(updates, kind, people);
const write = (text: string, kind = 'doc') => open([], kind).applyAll([{ action: 'insert', after: 'end', text }]).data;
const docOf = (...updates: string[]) => {
  const doc = new Y.Doc();
  updates.forEach((u) => Y.applyUpdate(doc, fromBase64(u)));
  return doc;
};

const RICH = `## Angebot *Huber*
Ein **fetter** und ~~alter~~ Satz mit [Link](https://kauz.test/a_b), \`code\` und ==wichtig==.<br>Zweite Zeile, 2\\*3.
- Eins
  - Tiefer
  1. Nummer
- Zwei
- [ ] Beton bestellen @Anna {bis 2026-12-31}
- [x] Fertig
  - [ ] Teil @Claude
> Zitat
### Unten
\`\`\`js
const a = "**kein Fett**";
\`\`\`
---`;

describe('text from Claude in a document', () => {
  it('becomes what the editor would have made', () => {
    const doc = docOf(write(RICH));
    const node = shown(doc);
    expect(node.content.content.map((n) => n.type.name)).toEqual(['heading', 'paragraph', 'bulletList', 'taskList', 'blockquote', 'heading', 'codeBlock', 'divider', 'paragraph']);
    expect(node.child(0).attrs.level).toBe(2);
    const marks = new Map<string, string>();
    node.child(1).forEach((n) => n.marks.forEach((m) => marks.set(m.type.name, n.text!)));
    expect(Object.fromEntries(marks)).toEqual({ bold: 'fetter', strike: 'alter', link: 'Link', code: 'code', highlight: 'wichtig' });
    expect(node.child(1).textBetween(0, node.child(1).content.size, '', '|')).toContain('.|Zweite Zeile, 2*3.');
    expect(node.child(6).textContent).toBe('const a = "**kein Fett**";');
    expect(tasksOf(node).map(({ id: _id, ...t }) => t)).toEqual([
      { text: 'Beton bestellen', done: false, assignee: ANNA, due: '2026-12-31' },
      { text: 'Teil', done: false, assignee: 'claude', due: null }
    ]);
    expect(tasksIn(doc)).toEqual(tasksOf(node));
  });

  it('reads the same again', () => {
    const first = open([write(RICH)]).text();
    expect(open([write(first)]).text()).toBe(first);
    expect(first).toContain('- [ ] Beton bestellen @Anna {bis 2026-12-31}');
  });

  it('keeps out links that are none', () => {
    const node = shown(docOf(write('[x](javascript:alert(1)) und [y](data:text/html,1)')));
    node.descendants((n) => void expect(n.marks).toHaveLength(0));
  });

  it('does not take ordinary signs for commands', () => {
    const doc = docOf();
    const p = new Y.XmlElement('paragraph');
    doc.getXmlFragment('default').insert(0, [p]);
    p.insert(0, [new Y.XmlText('1. Januar: 2*3*4 | \\ `x` und ~~')]);
    const text = open([toBase64(Y.encodeStateAsUpdate(doc))]).text();
    const node = shown(docOf(write(text)));
    expect(node.childCount).toBe(1);
    expect(node.textContent).toBe('1. Januar: 2*3*4 | \\ `x` und ~~');
  });
});

describe('changing a page', () => {
  const page = write('## Titel\nHallo zusammen am Montag\n- [ ] Milch @Anna\n- [ ] Brot @Anna\n- [ ] Käse');

  it('changes only the words that are different', () => {
    const p = open([page]);
    const saved = p.applyAll([{ action: 'replace', block: p.blocks()[1].ref, text: 'Hallo zusammen am **Dienstag**' }]);
    // Meanwhile somebody writes in the same line
    const other = docOf(page);
    const updates: string[] = [];
    other.on('update', (u: Uint8Array) => updates.push(toBase64(u)));
    ((other.getXmlFragment('default').get(1) as Y.XmlElement).get(0) as Y.XmlText).insert(5, ' ihr');
    expect(shown(docOf(page, saved.data, ...updates)).child(1).textContent).toBe('Hallo ihr zusammen am Dienstag');
  });

  it('keeps tasks the same tasks', () => {
    const p = open([page]);
    const before = tasksOf(shown(p.doc));
    const saved = p.applyAll([{ action: 'replace', block: p.blocks()[2].ref, text: '- [ ] Eier @Anna\n- [ ] Milch @Anna\n- [x] Brot @Anna\n- [ ] Käse' }]);
    const after = tasksOf(shown(docOf(page, saved.data)));
    expect(after.map((t) => [t.text, t.done])).toEqual([['Eier', false], ['Milch', false], ['Brot', true]]);
    expect(saved.gone).toEqual([]);
    expect(new Set(after.map((t) => t.id)).size).toBe(3);
    expect(before.every((t) => after.some((x) => x.id === t.id))).toBe(true);
    expect(saved.tasks.length).toBeGreaterThan(0);
  });

  it('takes a change back without touching what others wrote since', () => {
    const p = open([page]);
    const [head, line, list] = p.blocks();
    const saved = p.applyAll([
      { action: 'delete', block: head.ref },
      { action: 'replace', block: line.ref, text: 'Ganz anders' },
      { action: 'insert', after: list.ref, text: 'Neu von Claude' }
    ]);
    const doc = docOf(page, saved.data);
    expect(shown(doc).textContent).toBe('Ganz andersMilchBrotKäseNeu von Claude');
    const mine = new Y.XmlElement('paragraph');
    mine.insert(0, [new Y.XmlText('Von Anna')]);
    doc.getXmlFragment('default').push([mine]);
    Y.applyUpdate(doc, fromBase64(saved.undo!));
    expect(shown(doc).textContent).toBe('TitelHallo zusammen am MontagMilchBrotKäseVon Anna');
    // The same again changes nothing
    Y.applyUpdate(doc, fromBase64(saved.undo!));
    expect(shown(doc).childCount).toBe(5);
  });

  it('refuses blocks that somebody has changed, and then changes nothing', () => {
    const p = open([page]);
    const { ref } = p.blocks()[1];
    const later = docOf(page);
    ((later.getXmlFragment('default').get(1) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'X');
    const now = open([toBase64(Y.encodeStateAsUpdate(later))]);
    expect(() => now.applyAll([{ action: 'delete', block: ref }])).toThrow(/changed/);
    expect(now.text()).toContain('XHallo');
  });

  it('ticks off a task', () => {
    const p = open([page]);
    const [milk] = tasksOf(shown(p.doc));
    expect(tasksOf(shown(docOf(page, p.finish(milk.id).data)))[0].done).toBe(true);
  });
});

describe('minutes', () => {
  it('get a line for every point', () => {
    const data = write('Begrüßung\n! Zaun wird grün\n- [ ] Farbe holen @Anna\n- Noch was', 'proto');
    const node = shown(docOf(data), 'proto');
    expect(node.content.content.map((n) => [n.attrs.kind, n.textContent, n.attrs.assignee ?? null])).toEqual([
      ['note', 'Begrüßung', null],
      ['decision', 'Zaun wird grün', null],
      ['task', 'Farbe holen', ANNA],
      ['note', 'Noch was', null]
    ]);
    const p = open([data], 'proto');
    const [, line] = p.blocks();
    const id = node.child(1).attrs.id;
    const next = shown(docOf(data, p.applyAll([{ action: 'replace', block: line.ref, text: '! Zaun wird rot' }]).data), 'proto');
    expect([next.child(1).attrs.id, next.child(1).attrs.kind, next.child(1).textContent]).toEqual([id, 'decision', 'Zaun wird rot']);
  });
});

describe('tables', () => {
  const page = write('| Material | Menge | Preis |\n|---|---|---|\n| Pfosten | 12 | 1.234,50 € |\n| Tor | 1 | =B2*2 |');
  const gridOf = (doc: Y.Doc) => {
    const json = shown(doc).firstChild!.attrs.grid as string;
    return new SheetStore(doc).read(json)!.grid;
  };

  it('come from Markdown', () => {
    const json = shown(docOf(page)).firstChild!.attrs.grid as string;
    expect(parseGrid(json)).not.toBeNull();
    const g = gridOf(docOf(page));
    expect([g.name, g.cols.map((c) => [c.name, c.fmt]), g.rows.map((r) => r.cells)]).toEqual([
      'Tabelle1',
      [['Material', 'text'], ['Menge', 'number'], ['Preis', 'eur']],
      [['Pfosten', '12', '1.234,50 €'], ['Tor', '1', '=B2*2']]
    ]);
  });

  it('only add up where a total was written', () => {
    expect(gridOf(docOf(page)).foot).toEqual(['', '', '']);
    const g = gridOf(docOf(write('| Material | Preis |\n|---|---|\n| Pfosten | 240 € |\n| Tor | 890 € |\n| **Summe** | 1.130 € |')));
    expect([g.rows.length, g.foot]).toEqual([2, ['Summe', null]]);
  });

  it('take cells and new rows, also when others have worked in them', () => {
    // The way the app keeps a table that has been changed: cells in the shared map
    const doc = docOf(page);
    const store = new SheetStore(doc);
    const el = doc.getXmlFragment('default').get(0) as Y.XmlElement;
    const id = store.newId('Tabelle1', () => false);
    const raw = JSON.parse(el.getAttribute('grid')!);
    el.setAttribute('grid', JSON.stringify({ ...raw, id, cols: raw.cols.map((c: object, i: number) => ({ ...c, id: 'c' + i, p: i + 1 })), rows: raw.rows.map((r: object, i: number) => ({ ...r, p: i + 1 })) }));
    doc.getMap('sheets').set(`${id}|v:${raw.rows[0].k}:c1`, '15');

    for (const start of [page, toBase64(Y.encodeStateAsUpdate(doc))]) {
      const p = open([start]);
      const saved = p.applyAll([
        { action: 'cells', block: p.blocks()[0].ref, cells: [{ cell: 'C2', value: '99' }, { cell: 'A4', value: 'Beton' }, { cell: 'B4', value: '3' }, { cell: 'A1', value: 'Teil' }] }
      ]);
      const g = gridOf(docOf(start, saved.data));
      expect(g.cols[0].name).toBe('Teil');
      expect(g.rows.map((r) => r.cells)).toEqual([['Pfosten', start === page ? '12' : '15', '99'], ['Tor', '1', '=B2*2'], ['Beton', '3', '']]);
      const back = gridOf(docOf(start, saved.data, saved.undo!));
      expect(back.rows).toHaveLength(2);
      expect(back.rows[0].cells[2]).toBe('1.234,50 €');
    }
  });

  it('get a name that formulas can use, also one of their own', () => {
    const p = open([write('Kosten je Teil:\nTable "Kosten"\n| Teil | Preis |\n|---|---|\n| Tor | 890 € |\n\nTabelle "Plan"\n\n| Teil | Menge |\n|---|---|\n| Tor | 2 |\n\n| Teil | Zusammen |\n|---|---|\n| Tor | =Kosten!B2*Plan!B2 |')]);
    expect(p.blocks().map((b) => b.text.split('\n')[0].slice(0, 15))).toEqual(['Kosten je Teil:', 'Table "Kosten" ', 'Table "Plan" (r', 'Table "Tabelle1', '']);
    expect(p.results()).toEqual(['Tabelle1: B2 = 1.780']);
    const table = (name: string) => [{ action: 'insert', text: `Table "${name}"\n| A | B |\n|---|---|\n| x | 1 |` }];
    expect(() => p.applyAll(table('kosten'))).toThrow(/already/);
    expect(() => p.applyAll(table('Meine Kosten'))).toThrow(/no name/);
  });

  it('show what the formulas come to', () => {
    const p = open([write('| Teil | Menge | Summe |\n|---|---|---|\n| Tor | 2 | =B2*890 |\n| Zaun | 3 | =B3/0 |\n| Text | 1 | =OJE( |')]);
    expect(p.results()).toEqual(['Tabelle1: C2 = 1.780; C3 = #FEHLER; C4 = #FEHLER']);
    expect(p.blocks()[0].text).toMatch(/\nResults: C2 = 1\.780/);
    const total = open([write('| Teil | Preis |\n|---|---|\n| Tor | 890 € |\n| Zaun | 110 € |\n| Summe | 1 € |')]);
    expect(total.results()).toEqual(['Tabelle1: total B = 1.000,00 €']);
  });

  it('go back to the old value, also when the app has saved the page in between', () => {
    const doc = docOf(page);
    const el = doc.getXmlFragment('default').get(0) as Y.XmlElement;
    const store = new SheetStore(doc);
    const before = store.read(el.getAttribute('grid')!)!.grid;
    const id = 'n:test';
    const withIt = withIds(before);
    el.setAttribute('grid', sealed(withIt, id));
    const after = structuredClone(withIt);
    after.rows[0].cells[0] = 'Pfahl';
    store.save(id, withIt, after, 'anna');
    const start = toBase64(Y.encodeStateAsUpdate(doc));

    const p = open([start]);
    const saved = p.applyAll([{ action: 'cells', block: p.blocks()[0].ref, cells: [{ cell: 'B2', value: '20' }, { cell: 'A4', value: 'Beton' }] }]);
    const now = docOf(start, saved.data);
    const node = now.getXmlFragment('default').get(0) as Y.XmlElement;
    // Nothing left to do for the device that opens it next
    expect(new SheetStore(now).isCurrent(node.getAttribute('grid')!)).toBe(true);
    expect(gridOf(now).rows.map((r) => r.cells.slice(0, 2))).toEqual([['Pfahl', '20'], ['Tor', '1'], ['Beton', '']]);
    node.setAttribute('grid', new SheetStore(now).copy(node.getAttribute('grid')!));
    Y.applyUpdate(now, fromBase64(saved.undo!));
    expect(gridOf(now).rows.map((r) => r.cells.slice(0, 2))).toEqual([['Pfahl', '12'], ['Tor', '1']]);
  });

  it('can not be replaced or deleted', () => {
    const p = open([page]);
    expect(() => p.applyAll([{ action: 'delete', block: p.blocks()[0].ref }])).toThrow(/Tables/);
  });
});

describe('the cursor of Claude', () => {
  /** What stands at each place: the text before it in its block, or the name of the block */
  const places = (doc: Y.Doc, update: string) =>
    stopsOf(doc, fromBase64(update)).map((s) => {
      const rel = Y.createRelativePositionFromJSON('cursor' in s ? s.cursor : s.block);
      const at = Y.createAbsolutePositionFromRelativePosition(rel, doc)!;
      if (!('cursor' in s)) return ((at.type as Y.XmlFragment).toArray()[at.index] as Y.XmlElement).nodeName;
      return (at.type as Y.XmlText).toDelta().map((d: { insert: string }) => d.insert).join('').slice(0, at.index) + '|';
    });
  const base = write('## Titel\nHallo Welt\n\n- [ ] Milch\n- [ ] Brot\n\n| Teil | Menge |\n|---|---|\n| Tor | 1 |\n\nEnde');

  it('goes where something has changed, from top to bottom', () => {
    const p = open([base]);
    const [, line, list, table] = p.blocks();
    const saved = p.applyAll([
      { action: 'insert', after: 'end', text: 'Ganz unten' },
      { action: 'cells', block: table.ref, cells: [{ cell: 'B2', value: '5' }] },
      { action: 'replace', block: line.ref, text: 'Hallo schöne Welt' },
      { action: 'replace', block: list.ref, text: '- [ ] Milch\n- [x] Brot' }
    ]);
    expect(places(docOf(base, saved.data), saved.data)).toEqual(['Hallo schöne |', 'Brot|', 'sheet', 'Ganz unten|']);
  });

  it('is found again if the change came in another way before, and leaves out what is gone', () => {
    const p = open([base]);
    const saved = p.applyAll([{ action: 'insert', after: 'start', text: 'Neu' }]);
    const doc = docOf(base, saved.data);
    Y.applyUpdate(doc, fromBase64(saved.data));
    expect(places(doc, saved.data)).toEqual(['Neu|']);
    doc.getXmlFragment('default').delete(0, 1);
    expect(places(doc, saved.data)).toEqual([]);
    expect(places(docOf(base), saved.data)).toEqual([]);
  });

  it('does not visit hundreds of places', () => {
    const l = some(Array.from({ length: 200 }, (_, i) => i));
    expect([l.length, l[0], l.at(-1)]).toEqual([12, 0, 199]);
    expect(some([1, 2])).toEqual([1, 2]);
  });
});

describe('comments', () => {
  const page = write(RICH + '\n\nTable "Kosten"\n| Teil | Preis |\n|---|---|\n| Tor | 890 € |\n\nEnde');
  /** What the app needs to find the place of a comment */
  const editorOf = (doc: Y.Doc) => {
    vi.spyOn(ySyncPluginKey, 'getState').mockReturnValue({ type: doc.getXmlFragment('default'), doc } as never);
    return { state: { doc: shown(doc) }, view: { nodeDOM: () => null } } as unknown as Editor;
  };
  const says = (id: string, anchor: string, more: Partial<Comment> = {}): Comment => ({ id, anchor, author: 'Anna', text: id, at: '', mine: false, counts: true, question: false, ...more });

  it('are at the same place as in the app', () => {
    const p = open([page]);
    const editor = editorOf(p.doc);
    const blocks = blocksOf(editor);
    const refs = p.blocks().map((b) => b.ref);
    expect(refs).toHaveLength(blocks.length);
    blocks.forEach((b, i) => {
      if (!blockText(editor, b)) return expect(() => p.anchor(refs[i])).toThrow(/empty/);
      expect(p.anchor(refs[i])).toBe(anchorOf(editor, b));
      expect(findBlock(editor, p.anchor(refs[i]))).toEqual(b);
      expect(p.threads([says('a', anchorOf(editor, b))])[0].ref).toBe(refs[i]);
    });
    vi.restoreAllMocks();
  });

  it('stay one conversation when the text changes in between', () => {
    const p = open([page]);
    const line = p.blocks()[1];
    const before = p.anchor(line.ref);
    const saved = p.applyAll([{ action: 'replace', block: line.ref, text: 'Ein **fetter** Satz, ganz neu' }]);
    const now = open([page, saved.data]);
    const after = now.anchor(now.blocks()[1].ref);
    expect(after).not.toBe(before);
    expect(now.threads([says('q', before), says('r', after), says('x', 'Gibt es nicht\u20631.1')]).map((t) => t.list.map((c) => c.id))).toEqual([['q', 'r'], ['x']]);
  });

  it('tell what is new since the last one that is known', () => {
    const p = open([page]);
    const [a, b] = [p.anchor(p.blocks()[0].ref), p.anchor(p.blocks()[1].ref)];
    const q = says('q', a, { mine: true, question: true });
    expect(news(p, [q, says('other', b), says('own', a, { mine: true })], ['q'])).toEqual([]);
    const [text] = news(p, [q, says('r1', a), says('r2', a, { counts: false })], ['q']);
    expect(text).toContain('Anna (comment r1): r1');
    expect(text).toContain('Anna (comment r2, may not edit this page): r2');
    expect(news(p, [q, says('r1', a)], ['r1'])).toEqual([]);
    expect(news(p, [{ ...q, resolved: true }], ['q'])[0]).toMatch(/Ticked off/);
    expect(news(p, [], ['q'])[0]).toMatch(/deleted/);
  });
});
