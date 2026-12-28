import * as Y from 'yjs';

function docOf(...updates: Uint8Array[]): Y.Doc | null {
  const doc = new Y.Doc();
  doc.transact(() => updates.forEach((u) => Y.applyUpdate(doc, u)));
  // Something is still on its way to this device
  return doc.store.pendingStructs || doc.store.pendingDs ? null : doc;
}

/**
 * Merges updates into one and drops everything that was overwritten or deleted since. `others` are the updates that stay
 * as they are; they are needed because the own ones build on them. Returns null if the result would not be the same page.
 */
export function squash(own: Uint8Array[], others: Uint8Array[]): Uint8Array | null {
  const doc = docOf(...others, ...own);
  if (!doc) return null;
  const clients = new Set(own.flatMap((u) => Y.decodeUpdate(u).structs.map((s) => s.id.client)));
  const foreign = new Map([...Y.decodeStateVector(Y.encodeStateVector(doc))].filter(([client]) => !clients.has(client)));
  const merged = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(foreign));
  const check = docOf(...others, merged);
  return check && Y.equalSnapshots(Y.snapshot(doc), Y.snapshot(check)) ? merged : null;
}
