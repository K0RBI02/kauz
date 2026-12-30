import { AgentMarks } from '../ui/agentMarks';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { InputRule, mergeAttributes, Node, type JSONContent } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { Awareness } from 'y-protocols/awareness';
import { caretOf } from './live';
import { initial, tone } from '../ui/people';
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type ReactNodeViewProps } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ySyncPluginKey, prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { rid } from '../lib/ids';
import { readSpoken } from '../lib/spoken';
import { changePage, createPage, saveUpdate } from '../lib/pages';
import { docSchema } from './docSchema';
import { usePageDoc, type Props } from './usePageDoc';
import { lineBelow, othersIn, ownLine } from './ownLine';
import { useUndo } from './undo';
import { isGuest, useKnownPeople } from '../ui/protoPeople';
import { ALL_ID, ALL_PERSON, findMention, MentionList, mentionName, mentionOptions, TYPED_MENTION } from '../ui/mention';
import { useTaskSync, withNewIds } from './taskSync';

/*
 * Protokoll = Folge von Zeilen. Jede Zeile hat eine feste 16-stellige ID (Sprungmarke,
 * Aufgaben-ID), eine Art (Notiz, Beschluss, Aufgabe), die Uhrzeit, zu der sie entstand,
 * und bei Aufgaben „erledigt“.
 *   „!“ am Zeilenanfang   → Beschluss
 *   „[]“ oder „@ “ am Zeilenanfang → Aufgabe, „@Name “ → Aufgabe für die Person
 *   Klick auf das Zeichen links: Notiz → Beschluss → Aufgabe → erledigt → Notiz
 */

export type LineKind = 'note' | 'decision' | 'task';
export type LineInfo = {
  id: string;
  kind: LineKind;
  done: boolean;
  assignee: string | null;
  t: string | null;
  text: string;
  content: JSONContent[];
};
export type Member = { user_id: string; name: string; email: string };
export type ProtoApi = {
  lines: () => LineInfo[];
  append: (text: string) => void;
  /** Names speech recognition should expect */
  names: () => string[];
  /** Makes the line with the cursor a decision or task, or a note again. */
  mark: (kind: LineKind) => void;
};

/** Wer gerade angemeldet ist – für die Farbe der Personen-Chips (du = blau). */
let meId = '';

const nowIso = () => new Date().toISOString();

const ProtoDocument = Document.extend({ content: 'line+' });

const Line = Node.create<{ members: () => Member[]; awareness: Awareness | null }>({
  name: 'line',

  addOptions() {
    return { members: () => [], awareness: null };
  },
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      id: { default: null, parseHTML: (el) => el.getAttribute('data-lid'), renderHTML: (a) => ({ 'data-lid': a.id }) },
      kind: { default: 'note', parseHTML: (el) => el.getAttribute('data-kind') ?? 'note', renderHTML: (a) => ({ 'data-kind': a.kind }) },
      t: { default: null, parseHTML: (el) => el.getAttribute('data-t'), renderHTML: (a) => ({ 'data-t': a.t }) },
      assignee: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-assignee'),
        renderHTML: (a) => (a.assignee ? { 'data-assignee': a.assignee } : {})
      },
      done: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-done') === 'true',
        renderHTML: (a) => ({ 'data-done': a.done ? 'true' : 'false' })
      }
    };
  },

  parseHTML: () => [{ tag: 'div[data-line]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-line': '' }), 0],

  addNodeView() {
    return ReactNodeViewRenderer(LineView);
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { $from, empty } = this.editor.state.selection;
        const node = $from.parent;
        if (node.type.name !== 'line') return false;
        // Leere Beschluss-/Aufgabenzeile: Enter macht sie wieder zur Notiz
        if (empty && node.content.size === 0 && node.attrs.kind !== 'note') {
          return this.editor.commands.updateAttributes('line', { kind: 'note', done: false });
        }
        if (empty && node.content.size === 0) return true;
        // At the start of a line there is a new one above, a task or decision stays what it is
        if (empty && $from.parentOffset === 0) {
          const above = this.editor.state.doc.resolve($from.before()).nodeBefore;
          if (above && above.content.size === 0) return true;
          return this.editor.commands.insertContentAt($from.before(), { type: 'line', attrs: { id: rid(), t: nowIso() } }, { updateSelection: false });
        }
        // Never cut through a sentence somebody else is still writing
        if (empty && ($from.parentOffset === node.content.size || othersIn(this.editor.state, this.options.awareness, $from.before(), $from.after()))) {
          this.editor.view.dispatch(lineBelow(this.editor.state, this.options.awareness, $from.after()));
          return true;
        }
        return this.editor
          .chain()
          .splitBlock({ keepMarks: false })
          .updateAttributes('line', { id: rid(), kind: 'note', t: nowIso(), done: false, assignee: null })
          .run();
      }
    };
  },

  addInputRules() {
    const toKind = (find: RegExp, kind: LineKind) =>
      new InputRule({
        find,
        handler: ({ state, range }) => {
          const $pos = state.doc.resolve(range.from);
          if ($pos.parent.type.name !== 'line') return null;
          state.tr.delete(range.from, range.to);
          state.tr.setNodeMarkup($pos.before(), undefined, { ...$pos.parent.attrs, kind, done: false });
        }
      });
    // „@Name “ irgendwo in der Zeile: Aufgabe für diese Person. Am Zeilenanfang wird der Name
    // zum Chip vor dem Text (wie im Prototyp), mitten im Satz bleibt er als „@Name“ stehen.
    const mention = new InputRule({
      find: TYPED_MENTION,
      handler: ({ state, match, range }) => {
        const $pos = state.doc.resolve(range.from);
        if ($pos.parent.type.name !== 'line') return null;
        const q = match[1].toLowerCase();
        const m = findPerson(this.options.members(), q);
        if (!m) return null;
        // am Zeilenanfang wird die Person (auch „alle“) zum Chip
        const atStart = range.from === $pos.start();
        if (atStart) state.tr.delete(range.from, range.to);
        // The browser likes to put a no-break space behind the name
        else state.tr.insertText(' ', range.to - 1, range.to);
        state.tr.setNodeMarkup($pos.before(), undefined, { ...$pos.parent.attrs, kind: 'task', assignee: m.user_id });
      }
    });
    return [toKind(/^!$/, 'decision'), toKind(/^\[\]$/, 'task'), toKind(/^@\s$/, 'task'), mention];
  },

  addProseMirrorPlugins() {
    // Jede Zeile braucht eine eindeutige ID und eine Uhrzeit (auch nach Einfügen/Teilen).
    const { members } = this.options;
    return [
      ownLine(this.options.awareness),
      // People who are known look the same in the middle of a sentence as at the start of a line
      new Plugin({ props: { decorations: (state) => DecorationSet.create(state.doc, chipsIn(state.doc, members())) } }),
      new Plugin({
        props: {
          transformPasted: withNewIds,
          // „! Text“ with a space works like „!Text“
          handleTextInput: (view, _from, _to, text) => {
            const line = view.state.selection.$from.parent;
            return text === ' ' && line.type.name === 'line' && line.attrs.kind !== 'note' && line.content.size === 0;
          }
        },
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((tr) => tr.docChanged && !tr.getMeta(ySyncPluginKey))) return null;
          const seen = new Set<string>();
          const tr = state.tr;
          state.doc.forEach((node, pos) => {
            if (node.type.name !== 'line') return;
            const id = node.attrs.id as string | null;
            if (id && !seen.has(id)) {
              seen.add(id);
              if (!node.attrs.t) tr.setNodeMarkup(pos, undefined, { ...node.attrs, t: nowIso() });
              return;
            }
            const fresh = rid();
            seen.add(fresh);
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: fresh, t: node.attrs.t ?? nowIso() });
          });
          return tr.docChanged ? tr : null;
        }
      })
    ];
  }
});

/** „@Name“ in the text, for people who are known. */
export function namesIn(text: string, people: Member[]): { from: number; to: number; who: Member }[] {
  return [...text.matchAll(/(?<![\p{L}\d._-])@([\p{L}\d_-]+)/gu)].flatMap((m) => {
    const name = m[1].toLowerCase();
    const who = name === ALL ? ALL_P : people.find((p) => mentionName(p).toLowerCase() === name);
    return who ? [{ from: m.index, to: m.index + m[0].length, who }] : [];
  });
}

function chipsIn(doc: PMNode, people: Member[]): Decoration[] {
  const out: Decoration[] = [];
  doc.forEach((line, pos) =>
    line.forEach((child, offset) => {
      if (!child.text?.includes('@')) return;
      for (const { from, to, who } of namesIn(child.text, people)) {
        const { bg, fg } = toneOf(who.user_id);
        const at = pos + 1 + offset;
        out.push(
          Decoration.inline(at + from, at + to, {
            class: `kmname${who.user_id === meId ? ' kmme' : ''}`,
            'data-av': who.user_id === ALL ? '@' : initial(who.name || who.email),
            style: `--av-bg: ${bg}; --av-fg: ${fg}`
          })
        );
      }
    })
  );
  return out;
}

const hm = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const KIND_NAME: Record<LineKind, string> = { note: 'Notiz', decision: 'Beschluss', task: 'Aufgabe' };
const PH: Record<LineKind, string> = {
  note: 'Weiterschreiben …',
  decision: 'Beschluss …',
  task: 'Aufgabe …'
};

const ALL = ALL_ID;
const ALL_P = ALL_PERSON;
const findPerson = findMention;
const toneOf = (id: string) => (id === ALL ? { bg: '#E0DFDA', fg: '#3F3C39' } : tone(id, meId));

/** The lines are drawn again when somebody new is known. */
const People = createContext<Member[]>([]);

function LineView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const people = useContext(People);
  const kind = node.attrs.kind as LineKind;
  const who = node.attrs.assignee
    ? node.attrs.assignee === ALL
      ? ALL_P
      : people.find((m) => m.user_id === node.attrs.assignee)
    : undefined;
  const done = !!node.attrs.done;
  const editable = editor.isEditable;
  const pos = typeof getPos === 'function' ? getPos() : undefined;
  const isLast = pos !== undefined && pos + node.nodeSize === editor.state.doc.content.size;
  const showPh = node.content.size === 0 && (isLast || kind !== 'note');

  const cycle = () => {
    if (kind === 'note') updateAttributes({ kind: 'decision', done: false });
    else if (kind === 'decision') updateAttributes({ kind: 'task', done: false });
    else if (!done) updateAttributes({ done: true });
    else updateAttributes({ kind: 'note', done: false, assignee: null });
  };

  return (
    <NodeViewWrapper className="pr-line" data-empty={!editable && node.content.size === 0 && !who ? '' : undefined} data-kind={kind} data-done={done} data-lid={node.attrs.id}>
      <span className="pr-time" contentEditable={false} title={node.attrs.t ? new Date(node.attrs.t).toLocaleString('de-DE') : ''}>
        {hm(node.attrs.t)}
      </span>
      <button
        className="pr-mark"
        contentEditable={false}
        disabled={!editable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={cycle}
        title={editable ? 'Klick: Notiz → Beschluss → Aufgabe → erledigt' : KIND_NAME[kind]}
        aria-label={`Art der Zeile: ${KIND_NAME[kind]}${kind === 'task' && done ? ', erledigt' : ''}`}
      >
        {kind === 'note' && <span className="pr-dot" />}
        {kind === 'decision' && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 3l9 9-9 9-9-9z" />
          </svg>
        )}
        {kind === 'task' && (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {/* abgehakt: gefüllt in Schwarz mit hellem Haken, wie die Checkboxen im Dokument */}
            <rect x="4" y="4" width="16" height="16" rx="4" fill={done ? '#1F1E1D' : 'none'} stroke={done ? '#1F1E1D' : 'currentColor'} />
            {done && <path d="M8 12.4l2.8 2.8 5.2-5.7" stroke="#F2F3F1" strokeWidth="2.4" />}
          </svg>
        )}
      </button>
      <div className="pr-txt-wrap">
        {kind === 'task' && who && !namesIn(node.textContent, people).some((n) => n.who.user_id === who.user_id) && (
          <span className={`kmchip${who.user_id === meId ? ' kmme' : ''}`} contentEditable={false} title={`Aufgabe für ${who.name || who.email}`}>
            <span
              className="kmav"
              style={{ background: toneOf(who.user_id).bg, color: toneOf(who.user_id).fg }}
            >
              {who.user_id === ALL ? '@' : initial(who.name || who.email)}
            </span>
            {(who.name || who.email).split(/\s/)[0]}
          </span>
        )}
        <div className="pr-txt-in">
          {showPh && editable && (
            <span className="pr-ph" contentEditable={false} aria-hidden="true">
              {PH[kind]}
            </span>
          )}
          <NodeViewContent className="pr-txt" />
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export function protoExtensions(members: () => Member[] = () => [], awareness: Awareness | null = null) {
  return [ProtoDocument, Line.configure({ members, awareness }), Text, Bold, Italic];
}

/** Alle Zeilen mit Art, Text und Inhalt. */
export function linesOf(doc: { forEach: (f: (n: any) => void) => void }): LineInfo[] {
  const out: LineInfo[] = [];
  doc.forEach((n) => {
    if (n.type.name !== 'line') return;
    out.push({
      id: n.attrs.id,
      kind: n.attrs.kind,
      done: !!n.attrs.done,
      assignee: n.attrs.assignee ?? null,
      t: n.attrs.t,
      text: n.textContent,
      content: (n.toJSON().content ?? []) as JSONContent[]
    });
  });
  return out;
}

/** Aus den Zeilen eines Protokolls ein Dokument bauen: Beschlüsse, Aufgaben, Notizen. */
export function buildDocJSON(lines: LineInfo[], members: Member[]): JSONContent {
  const filled = lines.filter((l) => l.text.trim());
  const para = (l: LineInfo): JSONContent => ({ type: 'paragraph', content: l.content.length ? l.content : undefined });
  const h = (text: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
  const content: JSONContent[] = [];
  const dec = filled.filter((l) => l.kind === 'decision');
  const tasks = filled.filter((l) => l.kind === 'task');
  const notes = filled.filter((l) => l.kind === 'note');
  if (dec.length) {
    content.push(h('Beschlüsse'), { type: 'bulletList', content: dec.map((l) => ({ type: 'listItem', content: [para(l)] })) });
  }
  if (tasks.length) {
    content.push(h('Aufgaben'), {
      type: 'taskList',
      content: tasks.map((l) => {
        // The task itself stays in the minutes, an item without `cid` is not a second one.
        // Guests and "alle" are no accounts, their names go into the text.
        const who = members.some((m) => m.user_id === l.assignee) ? l.assignee : null;
        const name = l.assignee === ALL ? ALL : l.assignee && isGuest(l.assignee) ? l.assignee.slice(5) : null;
        const text = para(l);
        if (name && !l.text.includes('@')) text.content = [{ type: 'text', text: `@${name} ` }, ...l.content];
        return { type: 'taskItem', attrs: { checked: l.done, who }, content: [text] };
      })
    });
  }
  if (notes.length) content.push(h('Notizen'), ...notes.map(para));
  if (!content.length) content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

type ToDoc = {
  lines: LineInfo[];
  members: Member[];
  title: string;
  protoId: string;
  folderId: string | null;
  workspaceId: string;
  userId: string;
};
const making = new Map<string, Promise<string>>();

/** „Als Dokument ausarbeiten“: legt ein Dokument mit Verweis auf das Protokoll an. A double click still makes only one. */
export function protoToDoc(opts: ToDoc): Promise<string> {
  const running = making.get(opts.protoId) ?? createDoc(opts).finally(() => making.delete(opts.protoId));
  making.set(opts.protoId, running);
  return running;
}

async function createDoc(opts: ToDoc) {
  const id = await createPage(opts.workspaceId, opts.userId, 'doc', {
    title: opts.title || 'Protokoll ausgearbeitet',
    folderId: opts.folderId,
    fromPageId: opts.protoId
  });
  const ydoc = prosemirrorJSONToYDoc(docSchema(), buildDocJSON(opts.lines, opts.members), 'default');
  await saveUpdate(id, opts.workspaceId, opts.userId, Y.encodeStateAsUpdate(ydoc));
  ydoc.destroy();
  return id;
}

// ── Diktat ─────────────────────────────────────────────────────────────────

// The point in "3. Mai", "z. B. Beton" or "Dr. Huber" does not end a sentence
const SENTENCE_END = /(?<=[.!?])(?<!(?:(?<![\d.,])\d{1,2}|(?<!\p{L})(?:\p{Ll}|\p{Ll}\.\s?\p{Lu}|Dr|Prof|Hr|Fr|St|ca|inkl|bzw|evtl))\.)\s+(?=[A-ZÄÖÜ])/u;

type Spoken = { attrs: { id: string; t: string; done: boolean; kind: LineKind; assignee: string | null }; text: string };

/** „Beschluss“ and what is said after a short break belong together, that is why an empty sign before it gets the text. */
function spokenLines(text: string, people: Member[]): Spoken[] {
  const out: Spoken[] = [];
  for (const sentence of text.split(SENTENCE_END).map((x) => x.trim()).filter(Boolean)) {
    const { kind, assignee, text } = readSpoken(sentence, people);
    const last = out.at(-1);
    if (last && !last.text && kind === 'note') last.text = text;
    else if (text || kind !== 'note') out.push({ attrs: { id: rid(), kind, assignee, t: nowIso(), done: false }, text });
  }
  return out;
}

/** Like `append` of the editor, for minutes that are not open any more. */
export const addSpoken = (pageId: string, userId: string, text: string) =>
  changePage(pageId, userId, (doc) => {
    const all = doc.getXmlFragment('default');
    const last = all.toArray().pop();
    if (last instanceof Y.XmlElement && last.nodeName === 'line' && last.toArray().every((c) => !(c as Y.XmlText).length)) all.delete(all.length - 1);
    all.push(
      spokenLines(text, []).map(({ attrs, text }) => {
        const line = new Y.XmlElement('line');
        for (const [name, value] of Object.entries(attrs)) if (value !== null) line.setAttribute(name, value as string);
        if (text) line.insert(0, [new Y.XmlText(text)]);
        return line;
      })
    );
  });

// ── Editor ─────────────────────────────────────────────────────────────────

export function ProtoEditor(
  props: Props & {
    onLines?: (l: LineInfo[]) => void;
    editorRef?: React.MutableRefObject<ProtoApi | null>;
    members?: Member[];
    onDoc?: (d: Y.Doc | null) => void;
    /** Puts the cursor into minutes that are still empty. */
    startWriting?: boolean;
  }
) {
  const { ydoc, loaded, awareness } = usePageDoc(props);
  meId = props.userId;
  const { onDoc } = props;
  useEffect(() => {
    onDoc?.(loaded ? ydoc : null);
    return () => onDoc?.(null);
  }, [ydoc, loaded, onDoc]);
  if (!loaded) return <div className="pr-lines" aria-busy="true" />;
  return <LoadedProto key={props.pageId} ydoc={ydoc} awareness={awareness} {...props} />;
}

function LoadedProto({
  ydoc,
  awareness,
  readOnly,
  pageId,
  workspaceId,
  userId,
  onLines,
  editorRef,
  members,
  startWriting
}: Props & {
  startWriting?: boolean;
  members?: Member[];
  onDoc?: (d: Y.Doc | null) => void;
  ydoc: Y.Doc;
  awareness: Awareness;
  onLines?: (l: LineInfo[]) => void;
  editorRef?: React.MutableRefObject<ProtoApi | null>;
}) {
  const saveTasks = useTaskSync({ pageId, workspaceId, userId });
  // Wer sich mit „@“ zuweisen lässt: Mitglieder, alle bekannten Personen und die Gäste aus „Dabei“
  const known = useKnownPeople(userId);
  const [guests, setGuests] = useState<string[]>([]);
  useEffect(() => {
    const meta = ydoc.getMap<string[]>('meta');
    const read = () => setGuests(((meta.get('people') as string[] | undefined) ?? []).filter(isGuest));
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [ydoc]);
  const pool: Member[] = [...(members ?? [])];
  for (const k of known) if (!pool.some((m) => m.user_id === k.user_id)) pool.push(k);
  for (const g of guests) pool.push({ user_id: g, name: g.slice(5), email: '' });
  const membersRef = useRef<Member[]>(pool);
  membersRef.current = pool;
  const names = pool.map((p) => p.user_id + p.name).join();
  // The same list as long as nobody is new, so that not every line is drawn again with every letter
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const people = useMemo(() => pool, [names]);
  const [sug, setSug] = useState<{ from: number; to: number; q: string; x: number; y: number; i: number } | null>(null);
  const sugRef = useRef(sug);
  sugRef.current = sug;
  const sugList = (q: string) => mentionOptions(membersRef.current, userId, q);
  const editor = useEditor(
    {
      editable: !readOnly,
      extensions: [...protoExtensions(() => membersRef.current, awareness), Collaboration.configure({ document: ydoc }), caretOf(CollaborationCaret, awareness)],
      editorProps: {
        attributes: { class: 'pr-lines', spellcheck: 'true', lang: 'de', 'aria-label': 'Protokoll' },
        // Personen-Auswahl nach „@“: Pfeile, Enter/Tab übernehmen, Escape schließt
        handleKeyDown: (_view, e) => {
          const s = sugRef.current;
          if (!s) return false;
          const list = sugList(s.q);
          if (!list.length) return false;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const d = e.key === 'ArrowDown' ? 1 : -1;
            setSug({ ...s, i: (s.i + d + list.length) % list.length });
            return true;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            pickRef.current?.(list[Math.min(s.i, list.length - 1)]);
            return true;
          }
          if (e.key === 'Escape') {
            setSug(null);
            return true;
          }
          return false;
        }
      },
      onCreate: ({ editor }) => {
        onLines?.(linesOf(editor.state.doc));
        if (startWriting && editor.isEditable && editor.state.doc.childCount === 1 && !editor.state.doc.textContent) editor.commands.focus('end');
      },
      onUpdate: ({ editor, transaction }) => {
        onLines?.(linesOf(editor.state.doc));
        // Aufgaben-Tabelle nur bei eigenen Änderungen abgleichen, nicht bei eingehenden
        if (!transaction.getMeta(ySyncPluginKey)?.isChangeOrigin) saveTasks(editor);
      }
    },
    [ydoc, readOnly]
  );

  useUndo(editor);
  // The names come from the database and can be there later than the lines
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [editor, names]);

  // „@…“ vor dem Cursor erkennen und die Auswahl am Cursor zeigen
  useEffect(() => {
    if (!editor) return;
    const scan = () => {
      const { state, view } = editor;
      const { $from, empty } = state.selection;
      if (!empty || $from.parent.type.name !== 'line' || !editor.isEditable) return setSug(null);
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
      const m = /(?:^|\s)@([\p{L}\d._-]*)$/u.exec(before);
      if (!m) return setSug(null);
      const from = $from.pos - m[1].length - 1;
      const c = view.coordsAtPos(from);
      setSug((old) => ({ from, to: $from.pos, q: m[1], x: c.left, y: c.bottom + 6, i: old && old.from === from ? old.i : 0 }));
    };
    editor.on('selectionUpdate', scan);
    editor.on('update', scan);
    editor.on('blur', () => setTimeout(() => setSug(null), 150));
    return () => {
      editor.off('selectionUpdate', scan);
      editor.off('update', scan);
    };
  }, [editor]);

  const pick = (p: Member) => {
    const s = sugRef.current;
    if (!editor || !s) return;
    const { state } = editor;
    const $pos = state.doc.resolve(s.from);
    const line = $pos.parent;
    const atStart = s.from === $pos.start();
    const tr = state.tr;
    if (atStart) tr.delete(s.from, s.to);
    else tr.insertText(`@${mentionName(p)} `, s.from, s.to);
    tr.setNodeMarkup($pos.before(), undefined, { ...line.attrs, kind: 'task', assignee: p.user_id });
    editor.view.dispatch(tr);
    editor.commands.focus();
    setSug(null);
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const shown = sug ? sugList(sug.q) : [];
  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = editor
      ? {
          lines: () => linesOf(editor.state.doc),
          names: () => membersRef.current.map(mentionName).filter(Boolean),
          mark: (kind) => {
            if (!editor.isFocused) {
              // The command waits for the next frame, the first letter would be lost
              editor.view.focus();
              editor.commands.setTextSelection(editor.state.doc.content.size - 1);
              const { $from } = editor.state.selection;
              if ($from.parent.content.size) editor.view.dispatch(lineBelow(editor.state, awareness, $from.after()));
            }
            const { attrs } = editor.state.selection.$from.parent;
            const next = attrs.kind === kind ? 'note' : kind;
            editor.commands.updateAttributes('line', { kind: next, done: false, assignee: next === 'task' ? attrs.assignee : null });
          },
          // Dictation goes to the end, above the empty line where somebody may be about to write
          append: (text: string) => {
            const { tr, schema, doc } = editor.state;
            const spoken = spokenLines(text, membersRef.current);
            const last = doc.lastChild;
            if (!spoken.length || !last) return;
            const free = last.content.size === 0;
            let at = doc.content.size - (free ? last.nodeSize : 0);
            // A sign said on its own waits for its text
            const open = free && last.attrs.kind !== 'note' ? last : doc.resolve(at).nodeBefore;
            if (open && open.content.size === 0 && open.attrs.kind !== 'note' && spoken[0].text && spoken[0].attrs.kind === 'note') {
              const start = open === last ? at : at - open.nodeSize;
              tr.insertText(spoken.shift()!.text, start + 1);
              at = open === last ? tr.doc.content.size : tr.mapping.map(at);
            }
            tr.insert(at, spoken.map((l) => schema.nodes.line.create(l.attrs, l.text ? schema.text(l.text) : null)));
            editor.view.dispatch(tr);
          }
        }
      : null;
  }, [editor, editorRef, awareness]);

  return (
    <>
      {editor && <AgentMarks editor={editor} page={{ id: pageId, workspace_id: workspaceId }} userId={userId} mayUndo={!readOnly} />}
      <People.Provider value={people}>
        <EditorContent editor={editor} />
      </People.Provider>
      {sug && shown.length > 0 && (
        <MentionList options={shown} active={sug.i} me={userId} onPick={pick} className="kment pr-atpop" style={{ position: 'fixed', left: sug.x, top: sug.y }} />
      )}
    </>
  );
}

/** Laufzeit der Besprechung als „0:42“. */
export function useDuration(start: string, end: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (end) return;
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, [end]);
  const ms = Math.max(0, (end ? Date.parse(end) : now) - Date.parse(start));
  const min = Math.floor(ms / 60000);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
}
