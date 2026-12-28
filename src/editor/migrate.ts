// Ältere Dokumente: einfache Tabellen werden zu Tabellen-Modulen, alte Diagramme zu Balken mit Formeln.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { calc, newGrid, type Calc, type Grid } from './sheetEngine';
import { specFromOld } from './chart';
import { tables as sheetTables } from './tables';

const looksNum = (s: string) => /^-?[\d.,]+\s*%?$/.test(s.trim());

function gridFromTable(t: PMNode, name: string): Grid {
  const rows: string[][] = [];
  t.forEach((row) => {
    const cells: string[] = [];
    row.forEach((c) => cells.push(c.textContent.trim()));
    rows.push(cells);
  });
  const head = rows[0] ?? [];
  const body = rows.slice(1);
  const n = Math.max(1, head.length, ...body.map((r) => r.length));
  const g = newGrid(name);
  g.cols = Array.from({ length: n }, (_x, ci) => {
    const vals = body.map((r) => r[ci] ?? '').filter(Boolean);
    const numeric = ci > 0 && vals.length > 0 && vals.every(looksNum);
    const pctCol = numeric && vals.every((v) => /%\s*$/.test(v));
    return { name: head[ci] ?? '', align: numeric ? 'right' : 'left', fmt: pctCol ? 'percent' : numeric ? 'number' : 'text' };
  });
  g.rows = (body.length ? body : [[]]).map((r, i) => ({ k: name + 'r' + i, cells: Array.from({ length: n }, (_x, ci) => r[ci] ?? ''), st: Array(n).fill(null) }));
  g.foot = Array.from({ length: n }, (_x, ci) => (ci === 0 ? 'Gesamt' : g.cols[ci].fmt === 'text' ? '' : null));
  g.footSt = Array(n).fill(null);
  g.headSt = Array(n).fill(null);
  g.note = '';
  return g;
}

/** Einmal nach dem Laden: altes Format umbauen. Gibt true zurück, wenn etwas geändert wurde. */
export function migrateDoc(editor: Editor): boolean {
  const { state } = editor;
  const sheetType = state.schema.nodes.sheet;
  if (!sheetType) return false;
  const tables: { pos: number; node: PMNode }[] = [];
  const charts: { pos: number; node: PMNode }[] = [];
  const calcs: Calc[] = [];
  const used = new Set<string>();
  state.doc.descendants((n, pos) => {
    if (n.type.name === 'table') {
      tables.push({ pos, node: n });
      return false;
    }
    if (n.type.name === 'sheet') {
      const g = sheetTables(editor).find((t) => t.pos === pos)?.grid;
      if (g) {
        calcs.push(calc(g));
        used.add(g.name.toLowerCase());
      }
      return false;
    }
    if (n.type.name === 'chart' && !n.attrs.spec) charts.push({ pos, node: n });
    return true;
  });
  if (!tables.length && !charts.length) return false;

  const rename = new Map<string, string>();
  const grids = tables.map(({ node }, i) => {
    const old = (node.attrs.name as string) || `Tabelle ${i + 1}`;
    let nm = old.replace(/[^A-Za-z0-9ÄÖÜäöüß_]/g, '') || 'Tabelle';
    if (!/^[A-Za-zÄÖÜäöüß]/.test(nm)) nm = 'T' + nm;
    let k = 1;
    const base = nm;
    while (used.has(nm.toLowerCase())) nm = base + ++k;
    used.add(nm.toLowerCase());
    rename.set(old.toLowerCase(), nm);
    const g = gridFromTable(node, nm);
    calcs.push(calc(g));
    return g;
  });
  const by = new Map(calcs.map((c) => [c.name.toLowerCase(), c]));
  const reg = { byName: (nm?: string) => (nm ? by.get(nm.toLowerCase()) : calcs[0]) ?? null };

  const tr = state.tr;
  for (const { pos, node } of charts) {
    const a = node.attrs as { table: string; label: number; values: string; ref: number };
    const spec = specFromOld({ ...a, table: rename.get((a.table || '').toLowerCase()) ?? a.table }, reg, calcs.map((c) => c.name));
    tr.setNodeAttribute(pos, 'spec', JSON.stringify(spec));
  }
  // von hinten ersetzen, damit die Positionen stimmen
  tables
    .map((t, i) => ({ ...t, g: grids[i] }))
    .sort((x, y) => y.pos - x.pos)
    .forEach(({ pos, node, g }) => tr.replaceWith(pos, pos + node.nodeSize, sheetType.create({ grid: JSON.stringify(g) })));
  tr.setMeta('addToHistory', false);
  editor.view.dispatch(tr);
  return true;
}
