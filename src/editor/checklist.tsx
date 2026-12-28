// Checkliste im Dokument wie im Prototyp: jeder Punkt kann eine Person und einen Termin haben.
// Beim Drüberfahren „+ Person“ / „+ Termin“, rechts im Punkt Chips; „@Name “ weist zu, „//“ öffnet den Termin,
// Strg+Enter hakt ab. Punkte mit Person oder Termin landen als Aufgabe beim Empfänger.
import { useEffect, useRef, useState } from 'react';
import { Extension, type Editor } from '@tiptap/core';
import { TaskItem } from '@tiptap/extension-list';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { createPortal } from 'react-dom';
import { initial, tone } from '../ui/people';
import { Calendar } from '../ui/DocChrome';
import { findMention, ALL_ID, TYPED_MENTION } from '../ui/mention';
import type { TaskItem as SyncItem } from '../lib/pages';

export type Person = { user_id: string; name: string; email: string };

const ID = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

/** Checklisten-Punkt mit Person (who) und Termin (due). */
export const DocTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      cid: { default: null, keepOnSplit: false, parseHTML: (el) => el.getAttribute('data-cid'), renderHTML: (a) => (a.cid ? { 'data-cid': a.cid } : {}) },
      who: { default: null, keepOnSplit: false, parseHTML: (el) => el.getAttribute('data-who'), renderHTML: (a) => (a.who ? { 'data-who': a.who } : {}) },
      due: { default: null, keepOnSplit: false, parseHTML: (el) => el.getAttribute('data-due'), renderHTML: (a) => (a.due ? { 'data-due': a.due } : {}) }
    };
  },
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Enter': () => {
        const { $from } = this.editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const n = $from.node(d);
          if (n.type.name === this.name) {
            const pos = $from.before(d);
            this.editor.view.dispatch(this.editor.state.tr.setNodeAttribute(pos, 'checked', !n.attrs.checked));
            return true;
          }
        }
        return false;
      }
    };
  }
});

// ── Personen, Chips, Eingaben ──────────────────────────────────────────────

type Meta = { people: Person[]; me: string; open?: (pos: number, kind: 'who' | 'due', rect: DOMRect) => void };
const metas = new WeakMap<Editor, Meta>();
export const chkMeta = (e: Editor) => {
  let m = metas.get(e);
  if (!m) metas.set(e, (m = { people: [], me: '' }));
  return m;
};

const key = new PluginKey('kchips');
const fmtDue = (due: string) => new Date(due + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
const daysTo = (due: string) => {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return Math.round((new Date(due + 'T00:00:00').getTime() - t.getTime()) / 864e5);
};

function chipsDom(editor: Editor, node: PMNode, pos: number) {
  const meta = chkMeta(editor);
  const el = document.createElement('span');
  el.className = 'kchips';
  el.contentEditable = 'false';
  const who = node.attrs.who as string | null;
  const due = node.attrs.due as string | null;
  const done = !!node.attrs.checked;
  if (who) {
    const p = meta.people.find((x) => x.user_id === who);
    const t = tone(who, meta.me);
    const nm = who === meta.me ? 'Du' : (p?.name || p?.email || 'Jemand').split(/\s/)[0];
    const s = document.createElement('span');
    s.className = 'kchip-who';
    s.dataset.k = 'who';
    s.dataset.pos = String(pos);
    // ohne innerHTML: der Name kommt von anderen Personen
    const av = document.createElement('span');
    av.className = 'kav';
    av.style.background = t.bg;
    av.style.color = t.fg;
    av.textContent = initial(p?.name || p?.email || '?');
    s.append(av);
    s.append(nm);
    el.append(s);
  }
  if (due) {
    const d = daysTo(due);
    const s = document.createElement('span');
    s.className = 'kchip-due';
    s.dataset.k = 'due';
    s.dataset.pos = String(pos);
    s.style.background = !done && d <= 1 ? '#FBE4E1' : '#E7E7E3';
    s.title = d < 0 ? `überfällig seit ${-d} ${d === -1 ? 'Tag' : 'Tagen'}` : d === 0 ? 'heute fällig' : `noch ${d} ${d === 1 ? 'Tag' : 'Tage'}`;
    s.textContent = fmtDue(due);
    el.append(s);
  }
  return el;
}

/** Chips rechts im Punkt, „@Name “ und „//“ beim Tippen. */
export const ChecklistChips = Extension.create({
  name: 'kchips',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key,
        props: {
          decorations: (state) => {
            const decos: Decoration[] = [];
            state.doc.descendants((n, pos) => {
              if (n.type.name !== 'taskItem') return true;
              if (n.attrs.who || n.attrs.due) {
                const first = n.firstChild;
                const at = first ? pos + 1 + first.nodeSize - 1 : pos + 1;
                decos.push(
                  Decoration.widget(at, () => chipsDom(editor, n, pos), {
                    side: 1,
                    ignoreSelection: true,
                    key: `c${pos}-${n.attrs.who}-${n.attrs.due}-${n.attrs.checked}-${chkMeta(editor).people.length}`
                  })
                );
              }
              return true;
            });
            return DecorationSet.create(state.doc, decos);
          },
          handleDOMEvents: {
            mousedown: (_view, e) => {
              const c = (e.target as Element)?.closest?.('.kchips [data-k]') as HTMLElement | null;
              if (!c || !editor.isEditable) return false;
              e.preventDefault();
              chkMeta(editor).open?.(Number(c.dataset.pos), c.dataset.k as 'who' | 'due', c.getBoundingClientRect());
              return true;
            }
          },
          handleTextInput: (view, from, _to, text) => {
            const { state } = view;
            const $f = state.doc.resolve(from);
            let itemPos = -1;
            for (let d = $f.depth; d > 0; d--)
              if ($f.node(d).type.name === 'taskItem') {
                itemPos = $f.before(d);
                break;
              }
            if (itemPos < 0) return false;
            const before = $f.parent.textBetween(0, $f.parentOffset, undefined, '￼') + text;
            // „//“ → Termin wählen, but not in the middle of a web address
            if (/(^|\s)\/\/$/.test(before)) {
              const tr = state.tr.delete(from - 1, from);
              view.dispatch(tr);
              const dom = view.nodeDOM(itemPos) as HTMLElement | null;
              if (dom) setTimeout(() => chkMeta(editor).open?.(itemPos, 'due', dom.getBoundingClientRect()), 0);
              return true;
            }
            // „@Name “ → Person zuweisen
            const m = TYPED_MENTION.exec(before);
            if (m) {
              const p = findMention(chkMeta(editor).people, m[1]);
              if (!p || p.user_id === ALL_ID) return false;
              const start = from - (m[1].length + 1);
              const tr = state.tr.delete(start, from).setNodeAttribute(itemPos, 'who', p.user_id);
              if (!state.doc.nodeAt(itemPos)?.attrs.cid) tr.setNodeAttribute(itemPos, 'cid', ID());
              view.dispatch(tr);
              return true;
            }
            return false;
          }
        }
      })
    ];
  }
});

/** Punkte mit Person oder Termin, für die Aufgaben-Tabelle. */
export function docTasks(doc: PMNode): SyncItem[] {
  const out: SyncItem[] = [];
  doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.cid && (n.attrs.who || n.attrs.due))
      out.push({ id: n.attrs.cid, text: (n.firstChild?.textContent ?? '').trim(), done: !!n.attrs.checked, assignee: n.attrs.who ?? null, due: n.attrs.due ?? null });
    return true;
  });
  return out;
}

// ── Hover-Knöpfe und Auswahl (Person, Termin) ─────────────────────────────

const svgPlus = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export function ChecklistLayer({ editor, people, me }: { editor: Editor; people: Person[]; me: string }) {
  const [hov, setHov] = useState<{ pos: number; x: number; y: number; who: boolean; due: boolean } | null>(null);
  const [pop, setPop] = useState<{ pos: number; kind: 'who' | 'due'; x: number; y: number; up: boolean; left: boolean } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // Personen bekannt machen und Chips neu zeichnen
  useEffect(() => {
    const m = chkMeta(editor);
    m.people = people;
    m.me = me;
    m.open = (pos, kind, r) => {
      const H = kind === 'due' ? 390 : 230,
        W = kind === 'due' ? 290 : 200;
      const up = r.bottom + 6 + H > window.innerHeight && r.top - 6 - H > 0;
      const left = r.right - W < 8;
      setHov(null);
      setPop({ pos, kind, x: Math.max(8, Math.round(left ? r.left : r.right - W)), y: Math.round(up ? window.innerHeight - r.top + 6 : r.bottom + 6), up, left });
    };
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('kchips', 1));
  }, [editor, people, me]);

  useEffect(() => {
    const mv = (e: MouseEvent) => {
      if (!editor.isEditable) return;
      const t = e.target as Element | null;
      if (t?.closest?.('.kchkov') || pop) return;
      const li = t?.closest?.('.kbody ul[data-type="taskList"] > li') as HTMLElement | null;
      if (!li || !editor.view.dom.contains(li)) return setHov(null);
      let pos: number;
      try {
        pos = editor.view.posAtDOM(li, 0) - 1;
      } catch {
        return;
      }
      const n = editor.state.doc.nodeAt(pos);
      if (!n || n.type.name !== 'taskItem') return setHov(null);
      const r = li.getBoundingClientRect();
      const ch = li.querySelector(':scope .kchips');
      const right = ch ? ch.getBoundingClientRect().left - 8 : r.right;
      setHov((h) => (h && h.pos === pos && h.x === Math.round(right) ? h : { pos, x: Math.round(right), y: Math.round(r.top + 13), who: !!n.attrs.who, due: !!n.attrs.due }));
    };
    document.addEventListener('mousemove', mv, { passive: true });
    return () => document.removeEventListener('mousemove', mv);
  }, [editor, pop]);

  useEffect(() => {
    if (!pop) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.target instanceof Element && popRef.current?.contains(e.target)) return;
      setPop(null);
    };
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('mousedown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [pop]);

  const set = (pos: number, attr: 'who' | 'due' | 'checked', val: unknown) => {
    const n = editor.state.doc.nodeAt(pos);
    if (!n || n.type.name !== 'taskItem') return;
    const tr = editor.state.tr.setNodeAttribute(pos, attr, val);
    if (!n.attrs.cid) tr.setNodeAttribute(pos, 'cid', ID());
    editor.view.dispatch(tr);
  };

  const node = pop ? editor.state.doc.nodeAt(pop.pos) : null;
  const order = [...people].sort((a, b) => (a.user_id === me ? -1 : b.user_id === me ? 1 : (a.name || a.email).localeCompare(b.name || b.email)));

  return createPortal(
    <>
      {hov && !pop && (!hov.who || !hov.due) && (
        <div className="kchkov knp" style={{ left: hov.x, top: hov.y }}>
          {!hov.who && (
            <button className="kb" onMouseDown={(e) => (e.preventDefault(), chkMeta(editor).open?.(hov.pos, 'who', (e.currentTarget as HTMLElement).getBoundingClientRect()))}>
              {svgPlus}Person
            </button>
          )}
          {!hov.due && (
            <button className="kb" onMouseDown={(e) => (e.preventDefault(), chkMeta(editor).open?.(hov.pos, 'due', (e.currentTarget as HTMLElement).getBoundingClientRect()))}>
              {svgPlus}Termin
            </button>
          )}
        </div>
      )}
      {pop && node && (
        <div
          ref={popRef}
          className="kpop knp kchkpop"
          style={pop.up ? { left: pop.x, bottom: pop.y } : { left: pop.x, top: pop.y }}
        >
          {pop.kind === 'who' ? (
            <div role="listbox" aria-label="Person zuweisen" className="kchk-people">
              {order.map((p) => {
                const t = tone(p.user_id, me);
                const on = node.attrs.who === p.user_id;
                return (
                  <button
                    key={p.user_id}
                    className="ki"
                    role="option"
                    aria-selected={on}
                    style={{ background: on ? '#E7E7E3' : undefined }}
                    onClick={() => {
                      set(pop.pos, 'who', on ? null : p.user_id);
                      setPop(null);
                    }}
                  >
                    <span className="kchk-av" style={{ background: t.bg, color: t.fg }}>
                      {initial(p.name || p.email)}
                    </span>
                    {p.user_id === me ? 'Du' : (p.name || p.email).split(/\s/)[0]}
                  </button>
                );
              })}
              {node.attrs.who && (
                <button
                  className="ki"
                  style={{ color: '#6B6863' }}
                  onClick={() => {
                    set(pop.pos, 'who', null);
                    setPop(null);
                  }}
                >
                  Niemand
                </button>
              )}
            </div>
          ) : (
            <div role="dialog" aria-label="Termin festlegen" style={{ width: 270, padding: '6px 6px 4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 0 6px 6px' }}>
                <span style={{ fontSize: 12, color: '#6B6863' }}>Termin</span>
                <button className="kb kcal-nav" onClick={() => setPop(null)} aria-label="Schließen" title="Schließen">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <Calendar
                value={node.attrs.due}
                onPick={(d) => {
                  set(pop.pos, 'due', d);
                  setPop(null);
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button
                  className="kb ktext"
                  onClick={() => {
                    set(pop.pos, 'due', null);
                    setPop(null);
                  }}
                >
                  Kein Termin
                </button>
                <button
                  className="kd ksmall"
                  onClick={() => {
                    set(pop.pos, 'checked', !node.attrs.checked);
                    setPop(null);
                  }}
                >
                  {node.attrs.checked ? 'Wieder offen' : 'Erledigt'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>,
    document.body
  );
}
