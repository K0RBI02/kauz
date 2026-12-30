// Where on a page an agent has changed something. Nothing is stored for this: the update that takes the
// change back names everything the change has added, and what was removed with its neighbours.
import * as Y from 'yjs';

export type Places = { /** Positions of the changed blocks */ blocks: number[]; /** Something was removed after this block, -1 at the start */ gone: number | null };

type Struct = Y.Item | Y.GC;

/** The struct at an ID, null if this device does not have it. */
function at(doc: Y.Doc, id: Y.ID): Struct | null {
  const list = (doc.store.clients.get(id.client) ?? []) as Struct[];
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = list[mid];
    if (id.clock < s.id.clock) hi = mid - 1;
    else if (id.clock >= s.id.clock + s.length) lo = mid + 1;
    else return s;
  }
  return null;
}

/** The block on the page something belongs to. */
function blockOf(s: Struct | null, root: Y.XmlFragment): Y.Item | null {
  let item = s instanceof Y.Item ? s : null;
  while (item && item.parent !== root) item = (item.parent as Y.AbstractType<unknown> | null)?._item ?? null;
  return item;
}

const typeOf = (item: Y.Item) => (item.content instanceof Y.ContentType ? item.content.type : null);
const isBlank = (t: unknown) => t instanceof Y.XmlElement && t.nodeName === 'paragraph' && !t.toArray().some((c) => !(c instanceof Y.XmlText) || c.length);

export function placesOf(doc: Y.Doc, root: Y.XmlFragment, undo: Uint8Array): Places {
  const { structs, ds } = Y.decodeUpdate(undo);
  const order = new Map(root.toArray().map((t, i) => [t as unknown, i]));
  const found = new Set<number>();
  ds.clients.forEach((ranges, client) => {
    for (const { clock, len } of ranges)
      for (let c = clock; c < clock + len; ) {
        const s = at(doc, Y.createID(client, c));
        if (!s) break;
        const block = blockOf(s, root);
        const i = block && !block.deleted ? order.get(typeOf(block)) : undefined;
        if (i !== undefined) found.add(i);
        c = s.id.clock + s.length;
      }
  });
  // The empty line below a table comes along by itself
  const full = [...found].filter((i) => !isBlank(root.get(i)));
  const blocks = (full.length ? full : [...found]).sort((a, b) => a - b);

  let gone: number | null = null;
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue;
    let near: Y.Item | null = null;
    if (s.origin) {
      const o = at(doc, s.origin);
      if (!(o instanceof Y.Item) || o.parent !== root) continue;
      for (near = o; near?.deleted; ) near = near.left;
    } else if (s.rightOrigin) {
      const r = at(doc, s.rightOrigin);
      if (!(r instanceof Y.Item) || r.parent !== root || r.parentSub !== null) continue;
    } else if (typeof s.parent !== 'string') continue;
    const i = near ? (order.get(typeOf(near)) ?? -1) : -1;
    // Replaced by something else, which is marked already
    if (!found.has(i) && !found.has(i + 1)) gone ??= i;
  }
  return { blocks, gone };
}

/** All changes that start at the same block */
export type Spot<M> = { at: number; marks: M[] };

/** Where the icons go, from the top of the page. */
export function spotsOf<M extends { places: Places }>(marks: M[]): Spot<M>[] {
  const out = new Map<number, M[]>();
  for (const m of marks) {
    const { blocks, gone } = m.places;
    // One icon per run of blocks, not one per line
    const starts = blocks.filter((b) => !blocks.includes(b - 1));
    if (!starts.length && gone !== null) starts.push(Math.max(0, gone));
    for (const at of starts) out.set(at, [...(out.get(at) ?? []), m]);
  }
  return [...out].map(([at, list]) => ({ at, marks: list })).sort((a, b) => a.at - b.at);
}

/** Where the run of neighbouring blocks that starts at `from` ends. */
export function runEnd(blocks: number[], from: number): number {
  let end = from;
  while (blocks.includes(end + 1)) end++;
  return end;
}
