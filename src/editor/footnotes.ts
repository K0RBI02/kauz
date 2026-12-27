// Fußnoten im Dokument: „[^1]“ im Text wird hochgestellt, eine Zeile „[^1]: …“ ist die Erklärung dazu.
// Die Nummern gelten je Abschnitt (Überschrift bis zur nächsten Überschrift oder zum nächsten Trenner):
// Erklärungen wandern ans Ende ihres Abschnitts (nach Nummer sortiert), sobald man den Abschnitt verlässt.
// Im Dokument selbst bleibt der Text so, wie er geschrieben wurde; nur die Darstellung ändert sich.
import { unSup } from './sheetEngine';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { ySyncPluginKey } from '@tiptap/y-tiptap';

const REF = /\[\^(\d{1,3})\](?!:)/g;
const DEF = /^\[\^(\d{1,3})\]:\s?/;

/** Hochgestellte Ziffern für Stellen, an denen nur Text geht (Tabellenzellen). */
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export const supNum = (n: string) => n.replace(/\d/g, (d) => SUP[+d]);
export const footnoteText = (s: string) => s.replace(REF, (_m, n: string) => supNum(n));

const isDef = (n: PMNode) => n.type.name === 'paragraph' && DEF.test(n.textContent);
const isBoundary = (n: PMNode) => n.type.name === 'heading' || n.type.name === 'divider';

function decorate(state: EditorState): DecorationSet {
  const decos: Decoration[] = [];
  const { from, to } = state.selection;
  const inRange = (a: number, b: number) => from <= b && to >= a;
  let prevDef = false;
  state.doc.forEach((node, offset) => {
    const def = isDef(node);
    if (def) {
      decos.push(Decoration.node(offset, offset + node.nodeSize, { class: prevDef ? 'kfn-def' : 'kfn-def kfn-first' }));
      const m = DEF.exec(node.textContent)!;
      const a = offset + 1;
      // Beim Bearbeiten der Zeile die Schreibweise zeigen, sonst nur die hochgestellte Nummer
      if (!inRange(offset, offset + node.nodeSize)) decos.push(Decoration.inline(a, a + m[0].length, { class: 'kfn-mark', 'data-n': m[1] }));
    }
    prevDef = def;
  });
  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    REF.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REF.exec(node.text))) {
      const a = pos + m.index;
      const b = a + m[0].length;
      if (inRange(a, b)) continue;
      decos.push(Decoration.inline(a, b, { class: 'kfn-ref', 'data-n': m[1] }));
    }
  });
  return DecorationSet.create(state.doc, decos);
}

/** Abschnitte der obersten Ebene: [start, end) als Indizes der Kinder. */
function sections(doc: PMNode) {
  const out: [number, number][] = [];
  let s = 0;
  doc.forEach((n, _o, i) => {
    if (i > s && isBoundary(n)) {
      out.push([s, i]);
      s = i;
    }
  });
  out.push([s, doc.childCount]);
  return out;
}

/**
 * Erklärungen ans Ende ihres Abschnitts bringen (nicht im Abschnitt, in dem gerade geschrieben wird).
 * Verschoben werden nur die Erklärungs-Zeilen selbst; Tabellen, Diagramme und Text dazwischen bleiben
 * unangetastet (sonst würden sie neu angelegt und Änderungen anderer daran gingen verloren).
 * Doppelte Erklärungen (gleicher Text, z. B. nach gleichzeitigem Ordnen auf zwei Geräten) fallen weg.
 */
function tidy(state: EditorState): Transaction | null {
  const doc = state.doc;
  const sel = state.selection.$from;
  const cursorIdx = sel.depth >= 1 ? sel.index(0) : -1;
  const starts: number[] = [];
  doc.forEach((_n, o) => starts.push(o));
  let tr: Transaction | null = null;
  for (const [a, b] of sections(doc).reverse()) {
    // solange man im Abschnitt schreibt, bleibt alles, wo es ist; geordnet wird beim Verlassen
    if (cursorIdx >= a && cursorIdx < b) continue;
    const defs: { i: number; n: number; t: string }[] = [];
    for (let i = a; i < b; i++) {
      const c = doc.child(i);
      if (isDef(c)) defs.push({ i, n: +DEF.exec(c.textContent)![1], t: c.textContent.trim() });
    }
    if (!defs.length) continue;
    // Ende des Inhalts: letzter Knoten, der weder Erklärung noch leerer Absatz ist
    let last = a - 1;
    for (let i = a; i < b; i++) {
      const c = doc.child(i);
      if (!isDef(c) && !(c.type.name === 'paragraph' && !c.textContent.trim() && c.childCount === 0)) last = i;
    }
    const seen = new Set<string>();
    const keep = defs.filter((d) => (seen.has(d.t) ? false : (seen.add(d.t), true)));
    const sorted = [...keep].sort((x, y) => x.n - y.n);
    const inPlace = keep.length === defs.length && defs.every((d, k) => d.i === last + 1 + k && d.i === sorted[k].i);
    if (inPlace) continue;
    tr = tr ?? state.tr;
    // Einfügestelle: direkt hinter dem Inhalt (vor leeren Absätzen am Abschnittsende)
    const at = last >= a ? starts[last] + doc.child(last).nodeSize : starts[a];
    const nodes = sorted.map((d) => doc.child(d.i));
    for (const d of [...defs].reverse()) {
      const from = tr.mapping.map(starts[d.i]);
      const to = tr.mapping.map(starts[d.i] + doc.child(d.i).nodeSize);
      tr.delete(from, to);
    }
    tr.insert(tr.mapping.map(at, -1), Fragment.from(nodes));
  }
  return tr;
}

export const Footnotes = Extension.create({
  name: 'footnotes',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('footnotes'),
        // Darstellung nur neu berechnen, wenn sich Text oder Auswahl geändert hat
        state: {
          init: (_c, state) => decorate(state),
          apply: (tr, old, _o, state) => (tr.docChanged || tr.selectionSet ? decorate(state) : old)
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
          // „^“ + Ziffer wird auf manchen Systemen sofort zu „¹“: hinter „[“ als „^1“ einsetzen
          handleTextInput(view, from, to, text) {
            if (!/^[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/.test(text)) return false;
            const before = view.state.doc.textBetween(Math.max(0, from - 12), from, '\n', '\n');
            const m = /\[(\^\d*)?$/.exec(before);
            if (!m) return false;
            const digits = unSup(text);
            view.dispatch(view.state.tr.insertText(m[1] ? digits : '^' + digits, from, to));
            return true;
          }
        },
        appendTransaction(trs, _old, state) {
          // nur eigene Änderungen ordnen, nie die von anderen Geräten (sonst doppelt)
          if (trs.some((t) => t.getMeta(ySyncPluginKey) || t.getMeta('footnotes'))) return null;
          if (!trs.some((t) => t.docChanged || t.selectionSet)) return null;
          const tr = tidy(state);
          return tr ? tr.setMeta('footnotes', true).setMeta('addToHistory', false) : null;
        }
      })
    ];
  }
});
