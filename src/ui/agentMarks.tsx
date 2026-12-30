// What agents have changed, at the edge of the page right where it is. Everybody ticks it off for themselves.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { placesOf, runEnd, spotsOf } from '../editor/agentPlaces';
import { agentHistory, tickAgent, undoAgent, useServer, type AgentEdit } from '../lib/agent';
import { AGENT_IDS, agentOf, AGENTS } from '../lib/agents';
import { fromBase64 } from '../lib/pages';
import { ts, toast, useWatch } from './hooks';
import { initial, tone } from './people';

type Shown = { blocks: number[]; /** Room for the note below this block */ below: number | null; host: HTMLElement };

const KEY = new PluginKey<Shown | null>('agentMarks');
const nearest = (n: number, count: number) => Math.max(0, Math.min(n, count - 1));

function plugin() {
  return new Plugin<Shown | null>({
    key: KEY,
    state: { init: () => null, apply: (tr, old) => (tr.getMeta(KEY) === undefined ? old : (tr.getMeta(KEY) as Shown | null)) },
    props: {
      decorations(state) {
        const s = KEY.getState(state);
        if (!s) return null;
        const out: Decoration[] = [];
        state.doc.forEach((node, pos, i) => {
          if (s.blocks.includes(i)) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'agm-on' }));
          if (s.below === i) out.push(Decoration.widget(pos + node.nodeSize, s.host, { side: -1, key: 'agm', ignoreSelection: true, stopEvent: () => true }));
        });
        return DecorationSet.create(state.doc, out);
      }
    }
  });
}

const when = (iso: string) => {
  const d = new Date(ts(iso));
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}, ${time}`;
};

type Props = { editor: Editor; page: { id: string; workspace_id: string }; userId: string; mayUndo: boolean };

export function AgentMarks({ editor, page, userId, mayUndo }: Props) {
  const server = useServer();
  const [n] = useWatch<{ n: number }>(`SELECT count(*) AS n FROM page_updates WHERE page_id = ? AND created_by IN (${AGENT_IDS})`, [page.id]);
  const [list, setList] = useState<AgentEdit[]>([]);
  useEffect(() => {
    // Without a connection there is nothing to show. The page itself works on
    if (server >= 22 && n?.n) agentHistory(page.id).then(setList, () => undefined);
  }, [server, page.id, n?.n]);
  const open = useMemo(() => list.filter((e) => e.undo && !e.undone_at && !e.seen).map((e) => ({ edit: e, undo: fromBase64(e.undo!) })), [list]);
  if (!open.length) return null;
  const drop = (ids: string[]) => setList((l) => l.filter((e) => !ids.includes(e.id)));
  return <Layer editor={editor} page={page} userId={userId} mayUndo={mayUndo} open={open} drop={drop} />;
}

function Layer({ editor, page, userId, mayUndo, open, drop }: Props & { open: { edit: AgentEdit; undo: Uint8Array }[]; drop: (ids: string[]) => void }) {
  const [, bump] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useRef<HTMLDivElement>(null);
  const leave = useRef(0);
  const host = useMemo(() => {
    const el = document.createElement('div');
    el.className = 'agm-below';
    el.contentEditable = 'false';
    return el;
  }, []);

  useEffect(() => {
    editor.registerPlugin(plugin());
    const again = () => bump((x) => x + 1);
    again();
    editor.on('update', again);
    window.addEventListener('resize', again);
    // Tables and charts grow without a change of the text
    const t = setInterval(again, 1500);
    return () => {
      editor.off('update', again);
      window.removeEventListener('resize', again);
      clearInterval(t);
      if (!editor.isDestroyed) editor.unregisterPlugin(KEY);
    };
  }, [editor]);

  const y = ySyncPluginKey.getState(editor.state);
  const count = editor.state.doc.childCount;
  const spots = y?.doc
    ? spotsOf(open.map(({ edit, undo }) => ({ edit, places: placesOf(y.doc, y.type, undo) })))
    : [];
  const active = spots.find((s) => s.at === (hover ?? pinned)) ?? null;
  const box = base.current?.getBoundingClientRect();
  // On the phone, the page is scaled down
  const scale = box && base.current!.offsetWidth ? box.width / base.current!.offsetWidth : 1;
  // Beside the text if there is room, otherwise below the block
  const beside = !!box && box.left >= 236;
  const blocks = active ? [...new Set(active.marks.flatMap((m) => m.places.blocks))] : [];
  const last = active ? (blocks.length ? nearest(runEnd(blocks, active.at), count) : nearest(active.at, count)) : null;
  const below = active && !beside && pinned === active.at ? last : null;

  const sig = active ? `${blocks.join()}|${below}` : '';
  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(KEY, sig ? { blocks, below, host } : null).setMeta('addToHistory', false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, sig, host]);
  useEffect(() => {
    if (pinned === null) return;
    const down = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('.agm-ic, .agm-note')) setPinned(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPinned(null);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key);
    };
  }, [pinned]);

  const act = async (run: () => Promise<unknown>, ids: string[], text?: string) => {
    setBusy(true);
    try {
      await run();
      setHover(null);
      setPinned(null);
      drop(ids);
      if (text) toast(text);
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      toast(/fetch|network|load failed/i.test(m) ? 'Keine Verbindung. Dafür braucht es Internet.' : m);
    } finally {
      setBusy(false);
    }
  };
  const enter = (at: number) => {
    clearTimeout(leave.current);
    setHover(at);
  };
  const out = () => {
    leave.current = window.setTimeout(() => setHover(null), 160);
  };
  useEffect(() => () => clearTimeout(leave.current), []);

  const note = active && (
    <div className="agm-note" data-beside={beside || undefined} role="group" aria-label="Änderungen" style={scale < 0.99 ? { zoom: 1 / scale } : undefined}>
      {active.marks.map(({ edit, places }) => (
        <div key={edit.id} className="agm-e">
          <span className="agm-t">
            {edit.summary || (places.blocks.length ? 'Bearbeitet' : 'Etwas gelöscht')}
            <span className="agm-m">
              für {edit.person.split(/\s/)[0]} · {when(edit.created_at)}
            </span>
          </span>
          <span className="agm-b">
            {mayUndo && (
              <button type="button" disabled={busy} title="Zurücknehmen" aria-label={`Zurücknehmen: ${edit.summary}`} onClick={() => act(() => undoAgent(edit, page, userId), [edit.id], 'Zurückgenommen.')}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
                </svg>
              </button>
            )}
            <button type="button" disabled={busy} title="Abhaken" aria-label={`Abhaken: ${edit.summary}`} onClick={() => act(() => tickAgent([edit.id]), [edit.id])}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </button>
          </span>
        </div>
      ))}
    </div>
  );

  // Comments sit in the same margin
  const taken = [...document.querySelectorAll('.kbub')].map((b) => b.getBoundingClientRect());
  const place = (at: number) => {
    let pos = 0;
    for (let i = 0; i < Math.min(at, count - 1); i++) pos += editor.state.doc.child(i).nodeSize;
    const el = editor.view.nodeDOM(pos);
    const r = el instanceof HTMLElement ? el.getBoundingClientRect() : null;
    if (!r || !box) return null;
    return { top: (r.top - box.top) / scale, low: taken.some((b) => Math.abs(b.top - r.top) < 30) };
  };
  return (
    <div ref={base} className="agm screen-only" contentEditable={false}>
      {spots.map((s) => {
        const p = place(s.at);
        if (!p) return null;
        const agent = agentOf(s.marks[0].edit.agent) ?? AGENTS[0];
        const t = tone(agent.user_id);
        const on = active?.at === s.at;
        return (
          <div
            key={s.at}
            className="agm-spot"
            data-on={on || undefined}
            data-low={p.low || undefined}
            style={{ top: p.top }}
            onPointerEnter={(e) => e.pointerType === 'mouse' && enter(s.at)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && out()}
          >
            <button
              type="button"
              className="agm-ic"
              style={{ background: t.bg, color: t.fg, ...(scale < 0.99 ? { zoom: 0.8 / scale } : {}) }}
              aria-expanded={on}
              aria-label={`${agent.name}: ${s.marks.map((m) => m.edit.summary).join(', ')}`}
              onClick={() => setPinned(pinned === s.at ? null : s.at)}
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && beside && setPinned(s.at)}
            >
              {initial(agent.name)}
            </button>
            {on && beside && note}
          </div>
        );
      })}
      {below !== null && createPortal(note, host)}
    </div>
  );
}
