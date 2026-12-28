// Connects the tables of a document (sheetStore) with the editor: read, save, keep the copies in the nodes up to date.
import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';
import type { Doc, UndoManager } from 'yjs';
import { calc, type Calc, type Grid, type Registry } from './sheetEngine';
import { sealed, sheetStore, withIds, type SheetStore } from './sheetStore';

export type TableNode = { pos: number; json: string; id: string | null; grid: Grid };

const undoManager = (editor: Editor) => yUndoPluginKey.getState(editor.state)?.undoManager as UndoManager | undefined;

function storeOf(editor: Editor): SheetStore {
  const store = sheetStore(ySyncPluginKey.getState(editor.state)!.doc as Doc);
  const undo = undoManager(editor);
  if (undo && !undo.scope.includes(store.map)) undo.addToScope(store.map);
  return store;
}

const found = new WeakMap<Editor, { doc: PMNode; version: number; list: TableNode[] }>();

/** All tables in document order, with everything that belongs to them. */
export function tables(editor: Editor): TableNode[] {
  const store = storeOf(editor);
  const { doc } = editor.state;
  const hit = found.get(editor);
  if (hit?.doc === doc && hit.version === store.version) return hit.list;
  const list: TableNode[] = [];
  const seen = new Set<string>();
  doc.descendants((node, pos) => {
    if (node.type.name !== 'sheet') return !node.isTextblock;
    const json = node.attrs.grid as string;
    let t = store.read(json);
    if (t?.id && seen.has(t.id)) t = store.read(json, false);
    if (t?.id) seen.add(t.id);
    if (t) list.push({ pos, json, ...t });
    return false;
  });
  found.set(editor, { doc, version: store.version, list });
  return list;
}

export const tableNames = (editor: Editor) => tables(editor).map((t) => t.grid.name);
export const tableByName = (editor: Editor, name: string) => tables(editor).find((t) => t.grid.name.toLowerCase() === name.toLowerCase())?.grid ?? null;

function setCopy(editor: Editor, pos: number, json: string) {
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'grid', json).setMeta('addToHistory', false));
}

export function saveTables(editor: Editor, changes: { table: TableNode; grid: Grid }[]) {
  if (!editor.isEditable) return;
  const store = storeOf(editor);
  for (const { table, grid } of changes) {
    const after = withIds(grid);
    let { id } = table;
    if (!id) {
      // The node first: only with the ID in it do other devices look into the map
      id = store.newId(table.grid.name, (x) => tables(editor).some((t) => t.id === x));
      setCopy(editor, table.pos, sealed(after, id));
    } else if (store.wasEdited(table.json)) setCopy(editor, table.pos, store.copy(table.json));
    store.save(id, table.grid, after, ySyncPluginKey);
  }
}

/** Deleting a row right after typing should be its own step for undo. */
export const newUndoStep = (editor: Editor) => undoManager(editor)?.stopCapturing();

/** Brings the copies in the nodes up to date. Not part of the undo history. */
export function updateCopies(editor: Editor) {
  if (editor.isDestroyed || !editor.isEditable) return;
  const store = storeOf(editor);
  const tr = editor.state.tr;
  for (const t of tables(editor)) if (t.id && !store.isCurrent(t.json)) tr.setNodeAttribute(t.pos, 'grid', store.copy(t.json));
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false));
}

/**
 * Own changes reach the copy after a short pause. If someone else's change has not reached it after a few seconds, for
 * example because that device went offline, any other device does it.
 */
export function useTableCopies(editor: Editor | null) {
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest = 0;
    const plan = (own: boolean) => {
      const now = Date.now();
      if (!timer) latest = now + 10_000;
      clearTimeout(timer);
      const wait = own ? Math.min(1500, latest - now) : 4000 + Math.random() * 4000;
      timer = setTimeout(() => {
        timer = undefined;
        if (editor.isDestroyed) return;
        if (editor.view.composing) plan(true);
        else updateCopies(editor);
      }, wait);
    };
    const off = storeOf(editor).subscribe(plan);
    let last = tables(editor);
    const onUpdate = () => {
      const list = tables(editor);
      if (list.some((t, i) => t.json !== last[i]?.json)) plan(false);
      last = list;
    };
    editor.on('update', onUpdate);
    const onHide = () => document.visibilityState === 'hidden' && updateCopies(editor);
    document.addEventListener('visibilitychange', onHide);
    plan(false);
    return () => {
      clearTimeout(timer);
      off();
      editor.off('update', onUpdate);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [editor]);

  // Layout effect: has to run before the document stops saving
  useLayoutEffect(() => {
    if (!editor) return;
    return () => updateCopies(editor);
  }, [editor]);
}

// ── Hooks for the modules ──────────────────────────────────────────────────

function useChanges(editor: Editor) {
  return useCallback(
    (f: () => void) => {
      editor.on('transaction', f);
      const off = storeOf(editor).subscribe(f);
      return () => {
        editor.off('transaction', f);
        off();
      };
    },
    [editor]
  );
}

/** Current content of the table at this position. */
export function useTable(editor: Editor, getPos: () => number | undefined, json: string): Grid | null {
  return useSyncExternalStore(useChanges(editor), () => {
    const pos = getPos();
    return (tables(editor).find((t) => t.pos === pos) ?? storeOf(editor).read(json))?.grid ?? null;
  });
}

type Registered = { reg: Registry; names: string[] };
const registries = new WeakMap<Editor, { grids: Grid[]; value: Registered }>();

function registry(editor: Editor): Registered {
  const grids = tables(editor).map((t) => t.grid);
  const hit = registries.get(editor);
  if (hit && hit.grids.length === grids.length && grids.every((g, i) => g === hit.grids[i])) return hit.value;
  const calcs: Calc[] = [];
  const by = new Map<string, Calc>();
  // jede Tabelle rechnet mit dem Register, damit Bezüge zwischen Tabellen gehen
  const reg: Registry = { byName: (nm?: string) => (nm ? by.get(nm.toLowerCase()) : calcs[0]) ?? null };
  for (const g of grids) {
    const c = calc(g, reg);
    calcs.push(c);
    if (!by.has(g.name.toLowerCase())) by.set(g.name.toLowerCase(), c);
  }
  const value = { reg, names: calcs.map((c) => c.name) };
  registries.set(editor, { grids, value });
  return value;
}

/** Alle Tabellen im Dokument (Name → Rechenkern). Ohne Namen in der Formel: die erste Tabelle. */
export function useRegistry(editor: Editor): Registered {
  return useSyncExternalStore(useChanges(editor), () => registry(editor));
}
