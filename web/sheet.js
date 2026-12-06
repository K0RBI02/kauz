// src/editor/sheetEngine.ts
const LET = (i) => String.fromCharCode(65 + i);
const colIdx = (L) => L.toUpperCase().charCodeAt(0) - 65;
/** „1.060“, „62,5 %“ → Zahl (Prozent als Anteil). Nicht lesbar → 0, wie im Prototyp. */
const num = (v) => {
	let s = String(v ?? "").trim();
	const isP = /%\s*$/.test(s);
	s = s.replace(/%\s*$/, "").trim();
	if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
	else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
	const n = parseFloat(s);
	return isNaN(n) ? 0 : isP ? n / 100 : n;
};
const de = (n, d) => n.toLocaleString("de-DE", { maximumFractionDigits: d ?? 0 });
const pct = (n) => de(Math.round(n * 10) / 10, 1) + " %";
let seq = 0;
const rid = () => Date.now().toString(36) + (seq++).toString(36);
function newGrid(name) {
	const k = rid();
	return {
		name,
		cols: [
			{
				name: "Spalte A",
				align: "left",
				fmt: "text"
			},
			{
				name: "Spalte B",
				align: "right",
				fmt: "number"
			},
			{
				name: "Spalte C",
				align: "right",
				fmt: "number"
			}
		],
		rows: [
			0,
			1,
			2
		].map((i) => ({
			k: k + "r" + i,
			cells: [
				"",
				"",
				""
			],
			st: [
				null,
				null,
				null
			]
		})),
		foot: [
			"Gesamt",
			null,
			null
		],
		footSt: [
			null,
			null,
			null
		],
		headSt: [
			null,
			null,
			null
		],
		note: ""
	};
}
/** Lücken auffüllen, damit alle Listen gleich lang sind. */
function norm(G) {
	const n = G.cols.length;
	const fill = (a, v) => {
		const b = (a ?? []).slice(0, n);
		while (b.length < n) b.push(v);
		return b;
	};
	G.rows.forEach((r) => {
		r.cells = fill(r.cells, "");
		r.st = fill(r.st, null);
	});
	G.foot = fill(G.foot, null);
	G.footSt = fill(G.footSt, null);
	G.headSt = fill(G.headSt, null);
	return G;
}
const clone = (G) => norm(JSON.parse(JSON.stringify(G)));
function parseGrid(s) {
	if (!s) return null;
	try {
		const g = JSON.parse(s);
		return g && Array.isArray(g.cols) && Array.isArray(g.rows) ? norm(g) : null;
	} catch {
		return null;
	}
}
function calc(g) {
	const nR = g.rows.length;
	const footRow = nR + 2;
	const stOf = (ri, ci, isFoot) => ((isFoot ? g.footSt : g.rows[ri]?.st) ?? [])[ci] ?? {};
	const fmtOf = (ri, ci, isFoot) => stOf(ri, ci, isFoot).fmt ?? g.cols[ci]?.fmt ?? "number";
	const alOf = (ri, ci, isFoot) => stOf(ri, ci, isFoot).al ?? g.cols[ci]?.align ?? "right";
	const rawAt = (ci, row) => {
		if (row === 1) return String(g.cols[ci]?.name ?? "");
		if (row >= 2 && row <= nR + 1) {
			const s = String(g.rows[row - 2].cells[ci] ?? "");
			return s.trim().startsWith("=") ? s.replace(/@/g, String(row)) : s;
		}
		if (row === footRow) {
			const f = g.foot[ci];
			if (f == null) return ci === 0 ? "" : `=SUMME(${LET(ci)}2:${LET(ci)}${nR + 1})`;
			const s = String(f);
			return s.trim().startsWith("=") ? s.replace(/#/g, String(footRow)) : s;
		}
		return "";
	};
	const evalCell = (ci, row, depth = 0) => {
		const raw = rawAt(ci, row).trim();
		if (!raw.startsWith("=")) return num(raw);
		if (depth > 10) return NaN;
		let ex = raw.slice(1).toUpperCase();
		let bad = false;
		ex = ex.replace(/SUMME\(\s*([A-Z])(\d+)\s*:\s*([A-Z])(\d+)\s*\)/g, (_m, c1, r1, c2, r2) => {
			let sum = 0;
			const a = colIdx(c1), b = colIdx(c2);
			for (let x = Math.min(a, b); x <= Math.max(a, b); x++) for (let y = Math.min(+r1, +r2); y <= Math.max(+r1, +r2); y++) {
				const v = evalCell(x, y, depth + 1);
				if (Number.isNaN(v)) bad = true;
				else sum += v || 0;
			}
			return `(${sum})`;
		});
		ex = ex.replace(/([A-Z])(\d+)/g, (_m, c, r) => {
			const v = evalCell(colIdx(c), +r, depth + 1);
			if (Number.isNaN(v)) bad = true;
			return `(${v || 0})`;
		});
		ex = ex.replace(/,/g, ".");
		if (bad || !/^[0-9+\-*/(). ]*$/.test(ex)) return NaN;
		try {
			const v = Function(`return (${ex})`)();
			return isFinite(v) ? v : NaN;
		} catch {
			return NaN;
		}
	};
	const display = (ci, row) => {
		const raw = rawAt(ci, row);
		if (row === 1) return raw;
		const isF = raw.trim().startsWith("=");
		const isFoot = row === footRow;
		const f = fmtOf(row - 2, ci, isFoot);
		if (f === "text" && !isF) return raw;
		if (!isF && (raw.trim() === "" || isNaN(parseFloat(raw.replace(",", ".").replace("%", ""))))) return raw;
		const v = evalCell(ci, row);
		if (isNaN(v)) return isF ? "#FEHLER" : raw;
		return f === "percent" ? pct(v * 100) : de(v, 2);
	};
	return {
		name: g.name,
		nR,
		footRow,
		rowsK: g.rows.map((r) => r.k),
		rawAt,
		evalCell,
		display,
		fmtOf,
		alOf,
		stOf
	};
}
const shiftRefs = (raw, map) => String(raw).replace(/([A-Za-z])(\d+|@|#)/g, (m, c, r, off, whole) => off > 0 && /[A-Za-z]/.test(whole[off - 1]) ? m : map(c.toUpperCase(), r));
const colShift = (at, delta) => (raw) => raw == null ? raw : String(raw).startsWith("=") ? shiftRefs(raw, (c, r) => (colIdx(c) >= at ? LET(Math.max(0, colIdx(c) + delta)) : c) + r) : raw;
const rowShift = (at, delta) => (raw) => raw == null ? raw : String(raw).startsWith("=") ? shiftRefs(raw, (c, r) => /^\d+$/.test(r) && +r >= at ? c + Math.max(2, +r + delta) : c + r) : raw;
const delShift = (del) => (raw) => {
	if (raw == null || !String(raw).startsWith("=")) return raw;
	return String(raw).replace(/([A-Za-z])(\d+)\s*:\s*([A-Za-z])(\d+)/g, (_m, c1, r1, c2, r2) => {
		let a = +r1, b = +r2;
		if (a > del) a--;
		if (b >= del) b--;
		if (b < a) b = a;
		return c1.toUpperCase() + a + ":" + c2.toUpperCase() + b;
	}).replace(/(^|[^A-Za-z:])([A-Za-z])(\d+)(?!\s*:)/g, (_m, pre, c, r) => pre + c.toUpperCase() + (+r > del ? +r - 1 : +r));
};
const mapAll = (G, f) => {
	G.rows.forEach((r) => r.cells = r.cells.map(f));
	G.foot = G.foot.map(f);
	return G;
};
function insertRow(G, at) {
	G = clone(G);
	mapAll(G, rowShift(at + 2, 1));
	G.rows.splice(at, 0, {
		k: rid(),
		cells: G.cols.map(() => ""),
		st: G.cols.map(() => null)
	});
	return [G, (c, r) => c + (r >= at + 2 ? r + 1 : r)];
}
function deleteRow(G, at) {
	G = clone(G);
	G.rows.splice(at, 1);
	mapAll(G, delShift(at + 2));
	return [G, (c, r) => c + (r > at + 2 ? r - 1 : r)];
}
function insertCol(G, at) {
	if (G.cols.length >= 26) return null;
	G = clone(G);
	mapAll(G, colShift(at, 1));
	G.cols.splice(at, 0, {
		name: "Neue Spalte",
		align: "right",
		fmt: "number"
	});
	G.rows.forEach((r) => {
		r.cells.splice(at, 0, "");
		r.st.splice(at, 0, null);
	});
	G.foot.splice(at, 0, null);
	G.footSt.splice(at, 0, null);
	G.headSt.splice(at, 0, null);
	return [G, (c, r) => (colIdx(c) >= at ? LET(colIdx(c) + 1) : c) + r];
}
function deleteCol(G, at) {
	if (G.cols.length <= 1) return null;
	G = clone(G);
	G.cols.splice(at, 1);
	G.rows.forEach((r) => {
		r.cells.splice(at, 1);
		r.st.splice(at, 1);
	});
	G.foot.splice(at, 1);
	G.footSt.splice(at, 1);
	G.headSt.splice(at, 1);
	mapAll(G, colShift(at + 1, -1));
	return [G, (c, r) => (colIdx(c) > at ? LET(colIdx(c) - 1) : c) + r];
}
function sortCol(G, ci, dir) {
	const C = calc(G);
	G = clone(G);
	const keyed = G.rows.map((r, i) => ({
		r,
		v: C.evalCell(ci, i + 2),
		t: C.rawAt(ci, i + 2)
	}));
	keyed.sort((x, y) => {
		const nx = isNaN(x.v) || x.t.trim() === "" || G.cols[ci].fmt === "text";
		const a = nx ? x.t.toLowerCase() : x.v, b = nx ? y.t.toLowerCase() : y.v;
		return (a > b ? 1 : a < b ? -1 : 0) * dir;
	});
	G.rows = keyed.map((k) => k.r);
	return G;
}
/** Stil setzen. r: Tabellenzeile (2…, Gesamt = nR+2), c: Spalte. */
function applyStyle(G, cx, key, val) {
	G = clone(G);
	const put = (arr, ci) => {
		const o = { ...arr[ci] ?? {} };
		if (val == null) delete o[key];
		else o[key] = val;
		arr[ci] = Object.keys(o).length ? o : null;
	};
	const rowArr = (r) => r === G.rows.length + 2 ? G.footSt : G.rows[r - 2].st;
	if (cx.scope === "col") {
		if (key === "fmt") G.cols[cx.c].fmt = val || "number";
		if (key === "al") G.cols[cx.c].align = val || "right";
		const strip = (arr) => {
			const o = { ...arr[cx.c] ?? {} };
			delete o[key];
			if (key === "bg" && val) o.bg = val;
			arr[cx.c] = Object.keys(o).length ? o : null;
		};
		G.rows.forEach((r) => strip(r.st));
		strip(G.footSt);
		if (key === "bg") put(G.headSt, cx.c);
	} else if (cx.scope === "row") {
		const arr = rowArr(cx.r);
		G.cols.forEach((_c, ci) => put(arr, ci));
	} else put(rowArr(cx.r), cx.c);
	return G;
}
/** Bezüge „Alt!…“ in Formeln umbenennen. */
const renameRefs = (v, oldName, newName) => v.replace(new RegExp(oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "!", "gi"), newName + "!");
/** Bezüge „Name!C3“ mit einer Verschiebung umschreiben. */
const shiftNamedRefs = (v, name, map) => v.trim().startsWith("=") ? v.replace(new RegExp("(" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "!)([A-Za-z])(\\d+)", "gi"), (_m, pfx, c, r) => pfx + map(c.toUpperCase(), +r)) : v;
const REFRE = () => /(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)(?:\s*:\s*([A-Za-z])(\d+))?/g;
function fxNum(s, R) {
	const str = String(s ?? "").trim();
	if (!str) return null;
	if (!str.startsWith("=")) {
		const isP = /%\s*$/.test(str);
		const t = str.replace(/%\s*$/, "").trim();
		if (!/^[-+]?[0-9.,]+$/.test(t)) return NaN;
		const v = num(t);
		return isP ? v / 100 : v;
	}
	const flag = { bad: false };
	const refVal = (nm, c1, r1, c2, r2) => {
		const T = R.byName(nm);
		if (!T) {
			flag.bad = true;
			return 0;
		}
		if (!c2) return T.evalCell(colIdx(c1), +r1) || 0;
		let sum = 0;
		const a = colIdx(c1), b = colIdx(c2);
		for (let x = Math.min(a, b); x <= Math.max(a, b); x++) for (let y = Math.min(+r1, +r2); y <= Math.max(+r1, +r2); y++) sum += T.evalCell(x, y) || 0;
		return sum;
	};
	let ex = str.slice(1).replace(/SUMME\(([^)]*)\)/gi, (_m, inner) => {
		let sum = 0;
		String(inner).replace(REFRE(), (mm, nm, c1, r1, c2, r2) => {
			sum += refVal(nm, c1, r1, c2, r2);
			return mm;
		});
		return `(${sum})`;
	});
	ex = ex.replace(REFRE(), (_m, nm, c1, r1, c2, r2) => `(${refVal(nm, c1, r1, c2, r2)})`);
	ex = ex.replace(/,/g, ".");
	if (flag.bad || !/^[0-9+\-*/(). ]*$/.test(ex)) return NaN;
	try {
		const v = Function(`return (${ex})`)();
		return isFinite(v) ? v : NaN;
	} catch {
		return NaN;
	}
}
const splitAmp = (s) => {
	const out = [];
	let cur = "", q = false;
	for (const ch of s) {
		if (ch === "\"") q = !q;
		if (ch === "&" && !q) {
			out.push(cur);
			cur = "";
		} else cur += ch;
	}
	out.push(cur);
	return out;
};
/** Text-Formel: „=Flächen!A2“, „=Flächen!B2&" m²"“ */
function fxText(s, R) {
	const str = String(s ?? "");
	if (!str.trim().startsWith("=")) return str;
	return splitAmp(str.trim().slice(1)).map((part) => {
		const t = part.trim();
		if (/^".*"$/.test(t)) return t.slice(1, -1).replace(/""/g, "\"");
		const m = /^(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)$/.exec(t);
		if (m) {
			const T = R.byName(m[1]);
			return T ? String(T.display(colIdx(m[2]), +m[3])) : "#BEZUG";
		}
		const v = fxNum("=" + t, R);
		return v == null || isNaN(v) ? "#FEHLER" : de(v, 2);
	}).join("");
}
const REFCOL = [
	[
		46,
		98,
		184
	],
	[
		201,
		138,
		30
	],
	[
		62,
		155,
		98
	],
	[
		138,
		92,
		194
	],
	[
		192,
		80,
		77
	]
];
/** Formel einfärben: Teile mit Farbe, und welche Zellen (der eigenen Tabelle) zum Bezug unter dem Cursor gehören. */
function refScan(raw, caret, isMine) {
	const out = {
		ring: {},
		segs: []
	};
	const re = REFRE();
	const used = {};
	let k = 0, last = 0, m;
	while (m = re.exec(raw)) {
		const s = m.index, e = s + m[0].length;
		if (!m[1] && s > 0 && /[A-Za-z0-9_!ÄÖÜäöüß]/.test(raw[s - 1])) continue;
		const key = m[0].replace(/\s/g, "").toUpperCase();
		if (used[key] == null) used[key] = k++;
		const col = REFCOL[used[key] % REFCOL.length];
		if (s > last) out.segs.push({
			t: raw.slice(last, s),
			ink: "#1F1E1D"
		});
		out.segs.push({
			t: m[0],
			ink: `rgb(${col.join(",")})`
		});
		last = e;
		if (caret >= s && caret <= e && isMine(m[1])) {
			const put = (c, r) => out.ring[r + ":" + c] = col;
			if (m[4]) {
				const a = colIdx(m[2]), b = colIdx(m[4]);
				for (let x = Math.min(a, b); x <= Math.max(a, b); x++) for (let y = Math.min(+m[3], +m[5]); y <= Math.max(+m[3], +m[5]); y++) put(x, y);
			} else put(colIdx(m[2]), +m[3]);
		}
	}
	if (last < raw.length) out.segs.push({
		t: raw.slice(last),
		ink: "#1F1E1D"
	});
	return out;
}
export { LET, REFRE, applyStyle, calc, clone, colIdx, de, deleteCol, deleteRow, fxNum, fxText, insertCol, insertRow, newGrid, norm, num, parseGrid, pct, refScan, renameRefs, rid, shiftNamedRefs, sortCol };
