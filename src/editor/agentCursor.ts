import * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { Agent } from '../lib/agents';
import { LIVE } from './live';

/**
 * Agents write through the server and have no cursor of their own. When a change from one arrives in an open page, its
 * cursor goes through the changed places here, so that one can see where it was. It exists on this device only.
 */
const STEP = 650;
const STAY = 6000;
const MOST = 12;

/** A place in the text, or a whole block without text (table, chart). */
export type Stop = { cursor: unknown } | { block: unknown };

/** The places a change concerns, in the order of the page. Asks the change itself, because it may already be in the page. */
export function stopsOf(doc: Y.Doc, update: Uint8Array): Stop[] {
  const root = doc.getXmlFragment('default');
  const sheets = doc.getMap('sheets');
  const texts = new Map<Y.XmlText, Y.ID | null>();
  const blocks = new Set<unknown>();
  const tables = new Set<string>();

  for (const { id } of Y.decodeUpdate(update).structs) {
    let item: Y.Item;
    try {
      item = Y.getItem(doc.store, id) as unknown as Y.Item;
    } catch {
      continue; // Not in the page (yet)
    }
    const parent = item.parent as unknown;
    if (item.deleted || !parent) continue;
    if (parent === sheets) tables.add(String(item.parentSub).split('|')[0]);
    else if (parent instanceof Y.XmlText) texts.set(parent, item.lastId);
    else {
      const type = (item.content as { type?: unknown }).type;
      if (parent instanceof Y.XmlElement && item.parentSub !== null) blocks.add(parent);
      else if (type instanceof Y.XmlElement) blocks.add(type);
    }
  }

  const out: Stop[] = [];
  let empty: Stop | null = null;
  root.toArray().forEach((top, i) => {
    if (!(top instanceof Y.XmlElement)) return;
    const inside = [top, ...top.createTreeWalker(() => true)] as unknown[];
    const found = inside.filter((n): n is Y.XmlText => n instanceof Y.XmlText && texts.has(n));
    // Only a property has changed, for example a task was ticked off
    for (const n of inside) {
      if (!blocks.has(n) || !(n instanceof Y.XmlElement)) continue;
      const own = [...n.createTreeWalker(() => true)].find((c) => c instanceof Y.XmlText) as Y.XmlText | undefined;
      if (own && !found.includes(own)) found.push(own);
    }
    if (found.length) {
      const order = inside.filter((n) => found.includes(n as Y.XmlText)) as Y.XmlText[];
      for (const t of order) out.push({ cursor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, after(t, texts.get(t) ?? null))) });
      return;
    }
    const block = { block: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(root, i)) };
    const table = top.nodeName === 'sheet' && [...tables].some((id) => String(top.getAttribute('grid') ?? '').includes(JSON.stringify(id)));
    if (table || (blocks.has(top) && ['sheet', 'chart', 'linechart', 'divider'].includes(top.nodeName))) out.push(block);
    else if (blocks.has(top)) empty = block;
  });
  return out.length || !empty ? out : [empty];
}

/** Index right after the character with this ID, or at the end. */
function after(text: Y.XmlText, id: Y.ID | null): number {
  if (!id) return text.length;
  let at = 0;
  for (let n = text._start; n; n = n.right) {
    if (!n.deleted && n.countable) at += n.length;
    if (n.id.client === id.client && n.id.clock <= id.clock && id.clock < n.id.clock + n.length) return at;
  }
  return text.length;
}

/** Many places: some of them, always with the first and the last one. */
export const some = <T>(list: T[], most = MOST): T[] =>
  list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.round((i * (list.length - 1)) / (most - 1))]);

/** Moves the cursor. Call `show` for every change of this agent, `stop` when the page closes. */
export function agentCursor(awareness: Awareness, agent: Agent) {
  // Far below the random numbers of real devices
  const CLIENT = agent.bit;
  let queue: Stop[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (stop: Stop | null) => {
    const { states, meta } = awareness;
    const had = states.has(CLIENT);
    if (!stop && !had) return;
    if (stop) {
      const at = 'cursor' in stop ? { anchor: stop.cursor, head: stop.cursor } : null;
      states.set(CLIENT, { user: { id: agent.user_id, name: agent.name, color: '#1F1E1D' }, cursor: at, block: 'block' in stop ? stop.block : null });
      // Otherwise it counts as somebody whose connection broke off
      meta.set(CLIENT, { clock: 0, lastUpdated: Date.now() });
    } else {
      states.delete(CLIENT);
      meta.delete(CLIENT);
    }
    const change = { added: stop && !had ? [CLIENT] : [], updated: stop && had ? [CLIENT] : [], removed: stop ? [] : [CLIENT] };
    // As if it came from outside, so that it is not sent to the others: they have their own
    awareness.emit('change', [change, LIVE]);
    awareness.emit('update', [change, LIVE]);
  };
  const next = () => {
    const stop = queue.shift();
    set(stop ?? null);
    timer = stop ? setTimeout(next, queue.length ? STEP : STAY) : undefined;
  };

  return {
    show(stops: Stop[]) {
      if (!stops.length) return;
      queue = some([...queue, ...stops]);
      clearTimeout(timer);
      // After the editor has taken over the change
      timer = setTimeout(next, 30);
    },
    stop() {
      clearTimeout(timer);
      queue = [];
      set(null);
    }
  };
}
