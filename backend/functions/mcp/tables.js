// src/editor/sheetEngine.ts
/** Sieht der Eintrag wie eine Zahl aus? („1.060“, „-62,5 %“, „3,5 €“) – „1&1“, „O2“ oder „08150“ sind Text. */
const looksNum = (raw) => {
	const v = raw.replace(FN, "").replace(/€/g, "").trim();
	return /^[-+]?(0|[1-9]\d{0,2}(\.\d{3})+|[1-9]\d*)(,\d+)?\s*%?$/.test(v) || /^[-+]?0?,\d+\s*%?$/.test(v);
};
/** "12.05.2026", "3.4." or "2026-12-28" is a date, not a number with thousands separators. */
const looksDate = (raw) => /^(\d{1,2}\.\s?\d{1,2}\.\s?(\d{2}|\d{4})?|\d{4}-\d{2}-\d{2})$/.test(raw.replace(FN, "").trim());
/** "3 Stück", "200 m²": a number followed by a unit. */
function quantity(raw) {
	const m = /^([-+]?[\d.,]+)\s*([A-Za-zÄÖÜäöüß²³µ°/.]{1,12})$/.exec(raw.replace(FN, "").trim());
	if (!m || !looksNum(m[1]) || !/[A-Za-zÄÖÜäöüßµ°]/.test(m[2])) return null;
	return {
		v: num(m[1]),
		unit: m[2].toLowerCase().replace(/\.$/, "")
	};
}
/** Spalte mit Text statt Zahlen: „Text“ ist seit dem gemeinsamen Format „123 / Abc“ kein eigener Modus mehr,
*  daher am Inhalt erkennen (ein Wert ohne Zahl und keiner mit Zahl → Textspalte). */
function isTextCol(G, ci) {
	if (G.cols[ci]?.fmt === "text") return true;
	let txt = false;
	for (const r of G.rows) {
		const v = String(r.cells[ci] ?? "").trim();
		if (!v.replace(FN, "").trim()) continue;
		if (v.startsWith("=") || looksNum(v)) return false;
		txt = true;
	}
	return txt;
}
const LET = (i) => String.fromCharCode(65 + i);
const colIdx = (L) => L.toUpperCase().charCodeAt(0) - 65;
/** „1.060“, „62,5 %“ → Zahl (Prozent als Anteil). Nicht lesbar → 0, wie im Prototyp. */
const num = (v) => {
	let s = String(v ?? "").replace(FN, "").replace(/€/g, "").trim();
	const isP = /%\s*$/.test(s);
	s = s.replace(/%\s*$/, "").trim();
	if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
	else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
	const n = parseFloat(s);
	return isNaN(n) ? 0 : isP ? n / 100 : n;
};
/** Tabellenname in Formeln (großgeschrieben verglichen) */
const NM = "[A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*";
const FN = /\s*\[\^\d{1,3}\]/g;
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Fußnoten-Zeichen eines Zellwerts als hochgestellte Ziffern (für die Anzeige hinter der Zahl). */
const fnMarks = (raw) => (raw.match(FN) ?? []).map((m) => m.replace(/\D/g, "").replace(/\d/g, (d) => SUP[+d])).join(" ");
const eur = (n) => n.toLocaleString("de-DE", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
}) + " €";
const de = (n, d) => n.toLocaleString("de-DE", { maximumFractionDigits: d ?? 0 });
const pct = (n) => de(Math.round(n * 10) / 10, 1) + " %";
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
function parseGrid(s) {
	if (!s) return null;
	try {
		const g = JSON.parse(s);
		return g && Array.isArray(g.cols) && Array.isArray(g.rows) ? norm(g) : null;
	} catch {
		return null;
	}
}
const FUNCS = [
	"SUMME",
	"MIN",
	"MAX",
	"MITTELWERT",
	"ANZAHL",
	"WENN"
];
/** Same reading as in a cell: "1.000" is a thousand, "1,5" and "1.5" are one and a half. */
function formulaNum(t) {
	if (t.includes(",")) return parseFloat(t.replace(/\./g, "").replace(",", "."));
	if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) return parseFloat(t.replace(/\./g, ""));
	return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN;
}
/**
* Turns a formula (without the leading "=") into a tree, null for a typo. Precedence as in Excel:
* % before sign before ^ before * / before + − before & before comparison, so =100/10% is 1000 and -2^2 is 4.
* A stray "=" after an operator ("=A1/24+=B2") is skipped.
*/
function parseFormula(src) {
	let i = 0;
	const ws = () => {
		while (/\s/.test(src[i] ?? "")) i++;
	};
	const eat = (ch) => {
		ws();
		if (src[i] !== ch) return false;
		i++;
		return true;
	};
	const NAME = new RegExp(NM, "y");
	const word = () => {
		NAME.lastIndex = i;
		return NAME.exec(src)?.[0] ?? null;
	};
	const cell = () => {
		const m = /^([A-Za-z])(\d+)(?![A-Za-z0-9_ÄÖÜäöüß!])/.exec(src.slice(i, i + 12));
		if (!m) return null;
		i += m[0].length;
		return {
			c: colIdx(m[1]),
			r: +m[2]
		};
	};
	const operand = () => {
		ws();
		while (src[i] === "=") {
			i++;
			ws();
		}
		const ch = src[i];
		if (ch === void 0) throw 0;
		if (ch === "(") {
			i++;
			const v = compare();
			if (!eat(")")) throw 0;
			return v;
		}
		if (ch === "\"") {
			const e = src.indexOf("\"", i + 1);
			if (e < 0) throw 0;
			const v = src.slice(i + 1, e);
			i = e + 1;
			return {
				t: "str",
				v
			};
		}
		const n = /^(\d[\d.]*(,\d+)?|,\d+)/.exec(src.slice(i));
		if (n) {
			const v = formulaNum(n[0].replace(/\.$/, ""));
			if (Number.isNaN(v)) throw 0;
			i += n[0].length;
			return {
				t: "num",
				v
			};
		}
		const w = word();
		if (!w) throw 0;
		let nm;
		if (src[i + w.length] === "!") {
			nm = w;
			i += w.length + 1;
		}
		const a = cell();
		if (a) {
			const at = i;
			ws();
			if (src[i] === ":") {
				i++;
				ws();
				const b = cell();
				if (!b) throw 0;
				return {
					t: "range",
					nm,
					c1: Math.min(a.c, b.c),
					r1: Math.min(a.r, b.r),
					c2: Math.max(a.c, b.c),
					r2: Math.max(a.r, b.r)
				};
			}
			i = at;
			return {
				t: "ref",
				nm,
				...a
			};
		}
		if (nm) throw 0;
		i += w.length;
		const fn = w.toUpperCase();
		if (fn === "WAHR" || fn === "FALSCH") return {
			t: "str",
			v: fn
		};
		if (!FUNCS.includes(fn) || !eat("(")) throw 0;
		const args = [];
		if (!eat(")")) for (;;) {
			ws();
			args.push(src[i] === ";" || src[i] === ")" ? null : compare());
			if (eat(")")) break;
			if (!eat(";")) throw 0;
		}
		if (fn === "WENN" && (args.length < 2 || args.length > 3 || !args[0])) throw 0;
		return {
			t: "fn",
			fn,
			args
		};
	};
	const percent = () => {
		let v = operand();
		while (eat("%")) v = {
			t: "pct",
			a: v
		};
		return v;
	};
	const unary = () => {
		ws();
		if (src[i] === "-" || src[i] === "+") {
			const neg = src[i++] === "-";
			const a = unary();
			return neg ? {
				t: "neg",
				a
			} : a;
		}
		return percent();
	};
	const power = () => {
		let a = unary();
		while (eat("^")) a = {
			t: "bin",
			op: "^",
			a,
			b: unary()
		};
		return a;
	};
	const term = () => {
		let a = power();
		for (;;) {
			ws();
			const op = src[i];
			if (op !== "*" && op !== "/") return a;
			i++;
			a = {
				t: "bin",
				op,
				a,
				b: power()
			};
		}
	};
	const sum = () => {
		const parts = [{
			neg: false,
			x: term()
		}];
		for (;;) {
			ws();
			const op = src[i];
			if (op !== "+" && op !== "-") return parts.length === 1 ? parts[0].x : {
				t: "sum",
				parts
			};
			i++;
			parts.push({
				neg: op === "-",
				x: term()
			});
		}
	};
	const cat = () => {
		const parts = [sum()];
		while (eat("&")) parts.push(sum());
		return parts.length === 1 ? parts[0] : {
			t: "cat",
			parts
		};
	};
	const compare = () => {
		const a = cat();
		ws();
		const op = /^(>=|<=|<>|>|<|=)/.exec(src.slice(i, i + 2))?.[0];
		if (!op) return a;
		i += op.length;
		return {
			t: "cmp",
			op,
			a,
			b: cat()
		};
	};
	try {
		const e = compare();
		ws();
		return i === src.length ? e : null;
	} catch (e) {
		if (e === 0) return null;
		throw e;
	}
}
/** Every keystroke recalculates all formulas, so keep the trees. */
const parsed = /* @__PURE__ */ new Map();
function formula(src) {
	let e = parsed.get(src);
	if (e === void 0) {
		if (parsed.size > 4e3) parsed.clear();
		parsed.set(src, e = parseFormula(src));
	}
	return e;
}
const ERR = { t: "err" };
const numVal = (v) => Number.isFinite(v) ? {
	t: "num",
	v
} : ERR;
/**
* Kreisbezüge erkennen statt die Tiefe zu begrenzen: welche Zellen (über alle Tabellen) gerade
* berechnet werden. Trifft eine Rechnung wieder auf eine davon, ist es ein Kreis → #FEHLER.
*/
const visiting = /* @__PURE__ */ new Set();
/** nur gegen einen Überlauf des Aufrufstapels bei extrem langen Ketten */
const MAX_CHAIN = 1500;
/** ext: die anderen Tabellen im Dokument, für Bezüge wie „=Anbieter!B3“ */
function calc(g, ext) {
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
	const memo = /* @__PURE__ */ new Map();
	let warmed = false;
	const warm = () => {
		warmed = true;
		for (let row = 2; row <= footRow; row++) for (let ci = 0; ci < g.cols.length; ci++) if (rawAt(ci, row).trim().startsWith("=")) cellVal(ci, row);
	};
	function cellVal(ci, row) {
		const raw = rawAt(ci, row).trim();
		if (!raw.startsWith("=")) {
			if (!raw.replace(FN, "").trim()) return { t: "blank" };
			return looksNum(raw) ? {
				t: "num",
				v: num(raw)
			} : {
				t: "text",
				v: raw.replace(FN, "").trim()
			};
		}
		if (!warmed && nR > 8 && visiting.size === 0) warm();
		const k = row * 64 + ci;
		const hit = memo.get(k);
		if (hit) return hit;
		const key = g.name + "\0" + k;
		if (visiting.has(key) || visiting.size > MAX_CHAIN) return ERR;
		visiting.add(key);
		let v;
		try {
			const e = raw.includes("§BEZUG") ? null : formula(raw.slice(1));
			v = e ? run(e) : ERR;
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
			v = ERR;
		} finally {
			visiting.delete(key);
		}
		memo.set(k, v);
		return v;
	}
	const table = (nm) => !nm || nm.toLowerCase() === g.name.toLowerCase() ? self : ext?.byName(nm) ?? null;
	/** Lenient for cells: empty and text count as 0, "3 Stück" as 3. Not for dates and text from the formula itself. */
	const toNum = (v) => {
		if (v.t === "num") return v.v;
		if (v.t === "blank") return 0;
		if (v.t === "bool") return v.v ? 1 : 0;
		if (v.t === "text") return v.lit ? looksNum(v.v) ? num(v.v) : NaN : looksDate(v.v) ? NaN : num(v.v);
		return NaN;
	};
	const toText = (v) => {
		if (v.t === "err") return null;
		if (v.t !== "bool" && v.show != null) return v.show;
		return v.t === "num" ? de(v.v, 2) : v.t === "text" ? v.v : v.t === "bool" ? v.v ? "WAHR" : "FALSCH" : "";
	};
	function run(e) {
		switch (e.t) {
			case "num": return numVal(e.v);
			case "str": return {
				t: "text",
				v: e.v,
				lit: true
			};
			case "ref": {
				const T = table(e.nm);
				if (!T) return ERR;
				const v = T.val(e.c, e.r);
				return v.t === "err" || v.t === "bool" ? v : {
					...v,
					show: T.display(e.c, e.r)
				};
			}
			case "range": return ERR;
			case "neg": {
				const v = toNum(run(e.a));
				return numVal(-v);
			}
			case "pct": return numVal(toNum(run(e.a)) / 100);
			case "bin": {
				const a = toNum(run(e.a));
				const b = toNum(run(e.b));
				return numVal(e.op === "*" ? a * b : e.op === "/" ? a / b : Math.pow(a, b));
			}
			case "sum": {
				const vals = e.parts.map((p) => ({
					neg: p.neg,
					v: run(p.x)
				}));
				if (vals.some((p) => p.v.t === "err")) return ERR;
				if (!vals.some((p) => p.v.t === "text" && p.v.lit)) return numVal(vals.reduce((x, p) => x + (p.neg ? -1 : 1) * toNum(p.v), 0));
				const out = [];
				for (let i = 0; i < vals.length; i++) {
					let v = vals[i].v;
					if (vals[i + 1]?.neg) {
						let n = toNum(v);
						while (vals[i + 1]?.neg) n -= toNum(vals[++i].v);
						v = numVal(n);
					}
					const t = toText(v);
					if (t == null) return ERR;
					out.push(t);
				}
				return {
					t: "text",
					v: out.join(" "),
					lit: true
				};
			}
			case "cat": {
				const out = e.parts.map((p) => toText(run(p)));
				return out.some((t) => t == null) ? ERR : {
					t: "text",
					v: out.join(""),
					lit: true
				};
			}
			case "cmp": {
				const r = compare(e.op, run(e.a), run(e.b));
				return r == null ? ERR : {
					t: "bool",
					v: r
				};
			}
			case "fn": return e.fn === "WENN" ? runIf(e.args) : aggregate(e.fn, e.args);
		}
	}
	function runIf(args) {
		const c = run(args[0]);
		let yes;
		if (c.t === "err") return ERR;
		if (c.t === "bool") yes = c.v;
		else if (c.t === "num") yes = c.v !== 0;
		else if (c.t === "blank") yes = false;
		else {
			const u = c.v.trim().toUpperCase();
			if (u !== "WAHR" && u !== "FALSCH" && u !== "") return ERR;
			yes = u === "WAHR";
		}
		const pick = yes ? args[1] : args[2];
		if (!pick) return {
			t: "text",
			v: "",
			lit: true
		};
		const v = run(pick);
		if (v.t === "num") return {
			t: "num",
			v: v.v
		};
		if (v.t === "text") return {
			t: "text",
			v: v.v,
			lit: true
		};
		return v.t === "blank" ? { t: "blank" } : v;
	}
	/** An empty cell equals both 0 and "", a 0 does not equal "". */
	function compare(op, a, b) {
		if (a.t === "err" || b.t === "err") return null;
		const asNum = (v, other) => v.t === "num" ? v.v : v.t === "blank" && other.t !== "text" ? 0 : null;
		const asText = (v) => v.t === "num" ? String(v.v) : v.t === "text" ? v.v : toText(v) ?? "";
		const x = asNum(a, b);
		const y = asNum(b, a);
		const d = x != null && y != null ? x - y : asText(a).localeCompare(asText(b), "de", { sensitivity: "base" });
		return op === "=" ? d === 0 : op === "<>" ? d !== 0 : op === "<" ? d < 0 : op === ">" ? d > 0 : op === "<=" ? d <= 0 : d >= 0;
	}
	/**
	* Empty cells, text and dates do not count. If every quantity in the range has the same unit
	* ("3 Stück", "5 Stück"), the numbers in front of it do.
	*/
	function aggregate(fn, args) {
		const vals = [];
		const units = [];
		let text = false;
		const add = (v) => {
			if (v.t === "err") return false;
			if (v.t === "num") vals.push(v.v);
			else if (v.t === "bool") vals.push(v.v ? 1 : 0);
			else if (v.t === "text" && !v.lit) {
				const q = quantity(v.v);
				if (q) units.push(q);
				else if (/^[-+]?\d+\.\d{1,2}\s*[%€]?$/.test(v.v.trim())) vals.push(num(v.v));
				else text = true;
			}
			return true;
		};
		for (const a of args) {
			if (!a) continue;
			if (a.t === "range") {
				const T = table(a.nm);
				if (!T) return ERR;
				for (let x = a.c1; x <= a.c2; x++) for (let y = a.r1; y <= Math.min(a.r2, T.footRow); y++) if (!add(T.val(x, y))) return ERR;
			} else if (!add(run(a))) return ERR;
		}
		if (units.length && !text && units.every((u) => u.unit === units[0].unit)) vals.push(...units.map((u) => u.v));
		if (fn === "ANZAHL") return numVal(vals.length);
		if (!vals.length) return numVal(0);
		if (fn === "MIN") return numVal(vals.reduce((x, y) => Math.min(x, y)));
		if (fn === "MAX") return numVal(vals.reduce((x, y) => Math.max(x, y)));
		const total = vals.reduce((x, y) => x + y, 0);
		return numVal(fn === "SUMME" ? total : total / vals.length);
	}
	const evalCell = (ci, row) => {
		const v = cellVal(ci, row);
		return v.t === "text" && rawAt(ci, row).trim().startsWith("=") && v.lit ? 0 : toNum(v);
	};
	const valueAt = (ci, row) => {
		const v = cellVal(ci, row);
		return v.t === "num" ? v.v : v.t === "text" ? v.v : v.t === "blank" ? "" : v.t === "bool" ? v.v ? "WAHR" : "FALSCH" : NaN;
	};
	const display = (ci, row) => {
		const raw = rawAt(ci, row);
		if (row === 1) return raw;
		const isFoot = row === footRow;
		const f = fmtOf(row - 2, ci, isFoot);
		const show = (n) => f === "percent" ? pct(n * 100) : f === "eur" ? eur(n) : de(n, 2);
		if (raw.trim().startsWith("=")) {
			if (raw.includes("§BEZUG")) return "#BEZUG";
			const v = cellVal(ci, row);
			if (v.t === "err") return "#FEHLER";
			if (v.t !== "bool" && v.show != null) return v.show;
			if (isFoot && g.foot[ci] == null && v.t === "num" && v.v === 0 && isTextCol(g, ci)) return "";
			return v.t === "num" ? show(v.v) : toText(v) ?? "#FEHLER";
		}
		if (f === "text" || !looksNum(raw)) return raw;
		const marks = fnMarks(raw);
		const out = show(num(raw));
		return marks ? `${out} ${marks}` : out;
	};
	const self = {
		name: g.name,
		nR,
		footRow,
		rowsK: g.rows.map((r) => r.k),
		rawAt,
		val: cellVal,
		evalCell,
		display,
		valueAt,
		fmtOf,
		alOf,
		stOf
	};
	return self;
}
new RegExp(`(?:(${NM})!)?([A-Za-z])(\\d+|@|#)(?:\\s*:\\s*([A-Za-z])(\\d+|@|#))?`, "g");
// src/editor/sheetStore.ts
/** Keys: t:name, t:note · c:<col> and r:<row> (position, null = removed) · a:<col>:<property> · v|s:<row>:<col> (value, style) */
const SEP = "|";
const COL_PROPS = [
	"name",
	"align",
	"fmt",
	"w",
	"head",
	"foot",
	"footSt"
];
const isPlace = (key) => key.startsWith("r:") || key.startsWith("c:");
const SIG = 5;
/** 24 bits are plenty to notice that a value has changed. */
function hash(v) {
	const s = JSON.stringify(v) ?? "";
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return (h >>> 8).toString(36).padStart(SIG, "0");
}
const same = (a, b) => a === b || a != null && b != null && typeof a === "object" && JSON.stringify(a) === JSON.stringify(b);
const colValues = (g, i) => {
	const c = g.cols[i];
	return [
		c.name,
		c.align,
		c.fmt,
		c.w ?? null,
		g.headSt[i] ?? null,
		g.foot[i] ?? null,
		g.footSt[i] ?? null
	];
};
/**
* Puts new entries between their neighbours. Only a new order, i.e. sorting, renumbers everything.
* Two people can add something at the same place, then the ID decides.
*/
function place(list, id) {
	const known = list.filter((x) => x.p != null);
	let ok = known.length > 0 && known.every((x, i) => i === 0 || x.p > known[i - 1].p || x.p === known[i - 1].p && id(x) > id(known[i - 1]));
	for (let i = 0; ok && i < list.length; i++) {
		if (list[i].p != null) continue;
		const next = list.slice(i).findIndex((x) => x.p != null);
		const before = list[i - 1]?.p;
		const after = next < 0 ? void 0 : list[i + next].p;
		const p = before == null ? after - next : after == null ? before + 1 : before + (after - before) / (next + 1);
		ok = (before == null || p > before) && (after == null || p < after);
		list[i].p = p;
	}
	if (!ok) list.forEach((x, i) => x.p = i + 1);
}
/**
* Adds missing IDs and positions. For tables from older versions the result only depends on the content, so every
* device comes to the same IDs.
*/
function stamp(grid, newCol = (i, name) => "c" + i.toString(36) + hash(name).slice(0, 3)) {
	const g = JSON.parse(JSON.stringify(grid));
	const unique = (id, seen, make) => {
		let v = id || make();
		while (seen.has(v)) v += "~";
		seen.add(v);
		return v;
	};
	const cols = /* @__PURE__ */ new Set();
	g.cols.forEach((c, i) => c.id = unique(c.id, cols, () => newCol(i, c.name)));
	const rows = /* @__PURE__ */ new Set();
	g.rows.forEach((r, i) => r.k = unique(r.k, rows, () => "r" + i));
	place(g.cols, (c) => c.id);
	place(g.rows, (r) => r.k);
	return g;
}
function toFields(g) {
	const f = /* @__PURE__ */ new Map([["t:name", g.name], ["t:note", g.note ?? ""]]);
	g.cols.forEach((c, i) => {
		f.set("c:" + c.id, c.p);
		colValues(g, i).forEach((v, k) => f.set(`a:${c.id}:${COL_PROPS[k]}`, v));
	});
	for (const r of g.rows) {
		f.set("r:" + r.k, r.p);
		g.cols.forEach((c, i) => {
			f.set(`v:${r.k}:${c.id}`, r.cells[i] ?? "");
			f.set(`s:${r.k}:${c.id}`, r.st[i] ?? null);
		});
	}
	return f;
}
function fromFields(f) {
	const list = (kind, fallback) => {
		const out = [];
		for (const [key, p] of f) if (key.startsWith(kind) && typeof p === "number") out.push({
			id: key.slice(2),
			p
		});
		out.sort((a, b) => a.p - b.p || (a.id < b.id ? -1 : 1));
		return out.length ? out : [{
			id: fallback,
			p: 1
		}];
	};
	const cols = list("c:", "c0");
	const prop = (id, key, or) => f.get(`a:${id}:${key}`) ?? or;
	return {
		name: f.get("t:name"),
		cols: cols.map(({ id, p }) => {
			const w = prop(id, "w", null);
			return {
				name: prop(id, "name", ""),
				align: prop(id, "align", "right"),
				fmt: prop(id, "fmt", "number"),
				...w == null ? {} : { w },
				id,
				p
			};
		}),
		rows: list("r:", "r0").map(({ id: k, p }) => ({
			k,
			cells: cols.map((c) => f.get(`v:${k}:${c.id}`) ?? ""),
			st: cols.map((c) => f.get(`s:${k}:${c.id}`) ?? null),
			p
		})),
		foot: cols.map((c) => prop(c.id, "foot", null)),
		footSt: cols.map((c) => prop(c.id, "footSt", null)),
		headSt: cols.map((c) => prop(c.id, "head", null)),
		note: f.get("t:note")
	};
}
/** The complete copy for the node, with signatures. */
function seal(g, id) {
	const sg = {
		t: hash([g.name, g.note ?? ""]),
		c: g.cols.map((c, i) => [c.id, hash(colValues(g, i))]),
		r: g.rows.map((r) => [r.k, g.cols.map((_c, i) => hash([r.cells[i] ?? "", r.st[i] ?? null])).join("")])
	};
	return JSON.stringify({
		...g,
		id,
		sg
	});
}
const copies = /* @__PURE__ */ new Map();
function readCopy(json) {
	let copy = copies.get(json);
	if (copy !== void 0) return copy;
	const raw = parseGrid(json);
	if (!raw) copy = null;
	else {
		const grid = stamp(raw);
		copy = {
			id: raw.id ?? null,
			grid,
			edited: raw.id && raw.sg ? editedKeys(grid, raw.sg) : /* @__PURE__ */ new Set()
		};
		delete grid.id;
		delete grid.sg;
	}
	if (copies.size > 200) copies.clear();
	copies.set(json, copy);
	return copy;
}
function editedKeys(g, sg) {
	const out = /* @__PURE__ */ new Set();
	if (hash([g.name, g.note ?? ""]) !== sg.t) out.add("t:name").add("t:note");
	const colSig = new Map(sg.c);
	const at = new Map(sg.c.map(([id], i) => [id, i * SIG]));
	g.cols.forEach((c, i) => {
		if (!colSig.has(c.id)) out.add("c:" + c.id);
		if (colSig.get(c.id) !== hash(colValues(g, i))) COL_PROPS.forEach((p) => out.add(`a:${c.id}:${p}`));
	});
	const cols = new Set(g.cols.map((c) => c.id));
	for (const [id] of sg.c) if (!cols.has(id)) out.add("c:" + id);
	const rowSig = new Map(sg.r);
	const now = new Set(g.rows.map((r) => r.k));
	const sorted = g.rows.filter((r) => rowSig.has(r.k)).some((r, i, all) => i > 0 && sg.r.findIndex(([k]) => k === r.k) < sg.r.findIndex(([k]) => k === all[i - 1].k));
	for (const r of g.rows) {
		const sig = rowSig.get(r.k);
		if (sig == null || sorted) out.add("r:" + r.k);
		g.cols.forEach((c, i) => {
			const o = at.get(c.id);
			if (sig != null && o != null && sig.slice(o, o + SIG) === hash([r.cells[i] ?? "", r.st[i] ?? null])) return;
			out.add(`v:${r.k}:${c.id}`).add(`s:${r.k}:${c.id}`);
		});
	}
	for (const [k] of sg.r) if (!now.has(k)) out.add("r:" + k);
	return out;
}
var SheetStore = class {
	doc;
	map;
	/** Goes up with every change in the map */
	version = 0;
	fields = /* @__PURE__ */ new Map();
	versions = /* @__PURE__ */ new Map();
	merged = /* @__PURE__ */ new Map();
	subs = /* @__PURE__ */ new Set();
	constructor(doc) {
		this.doc = doc;
		this.map = doc.getMap("sheets");
		this.map.forEach((v, key) => this.put(key, v));
		this.map.observe((e, tr) => {
			for (const key of e.keysChanged) this.put(key, this.map.has(key) ? this.map.get(key) : void 0);
			this.version++;
			this.subs.forEach((f) => f(tr.local));
		});
	}
	subscribe(f) {
		this.subs.add(f);
		return () => void this.subs.delete(f);
	}
	put(key, v) {
		const cut = key.indexOf(SEP);
		const id = key.slice(0, cut);
		let f = this.fields.get(id);
		if (!f) this.fields.set(id, f = /* @__PURE__ */ new Map());
		if (v === void 0) f.delete(key.slice(cut + 1));
		else f.set(key.slice(cut + 1), v);
		this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
	}
	/** Current state of a table. `shared: false` for a node whose ID already belongs to another one: only its own copy counts. */
	read(json, shared = true) {
		const copy = readCopy(json);
		if (!copy) return null;
		const id = shared ? copy.id : null;
		const over = id ? this.fields.get(id) : void 0;
		if (!over?.size) return {
			id,
			grid: copy.grid
		};
		const v = this.versions.get(id);
		const hit = this.merged.get(json);
		if (hit?.v === v) return {
			id,
			grid: hit.grid
		};
		const f = toFields(copy.grid);
		for (const [key, val] of over) if (!copy.edited.has(key)) f.set(key, val);
		const grid = fromFields(f);
		if (this.merged.size > 200) this.merged.clear();
		this.merged.set(json, {
			v,
			grid
		});
		return {
			id,
			grid
		};
	}
	/** Has an older version changed the copy? */
	wasEdited(json) {
		return !!readCopy(json)?.edited.size;
	}
	/** Does the copy still match, or does it need to be written again? */
	isCurrent(json) {
		const copy = readCopy(json);
		if (!copy?.id) return true;
		if (copy.edited.size) return false;
		const now = this.read(json).grid;
		if (now === copy.grid) return true;
		const a = toFields(copy.grid);
		const b = toFields(now);
		return a.size === b.size && [...b].every(([key, v]) => same(a.get(key), v));
	}
	/** New copy of the current state. Takes over what an older version changed. */
	copy(json) {
		const { id, grid } = this.read(json);
		this.adoptEdits(json);
		return seal(grid, id);
	}
	adoptEdits(json) {
		const { id, grid, edited } = readCopy(json);
		const over = id ? this.fields.get(id) : void 0;
		if (!over || !edited.size) return;
		const f = toFields(grid);
		const set = [...edited].filter((key) => over.has(key) && !same(over.get(key), f.get(key) ?? null)).map((key) => [key, f.get(key) ?? null]);
		this.write(id, set, BASE);
	}
	/** ID for a table that has none yet. By name, so that devices which start at the same time agree. */
	newId(name, taken) {
		let id = "n:" + name.toLowerCase().replaceAll(SEP, "_");
		while (this.fields.get(id)?.size || taken(id)) id += "~";
		return id;
	}
	/**
	* Writes the difference between two states. The previous values go in first, outside of the undo history: that is what
	* undo returns to, because the copy may already contain the new state by then.
	*/
	save(id, before, after, origin) {
		const a = toFields(before);
		const b = toFields(after);
		const over = this.fields.get(id);
		const changed = [];
		for (const [key, v] of b) if (a.has(key) ? !same(a.get(key), v) : isPlace(key) || v != null && v !== "") changed.push([key, v]);
		const gone = [];
		for (const key of a.keys()) if (isPlace(key) && !b.has(key)) gone.push(key), changed.push([key, null]);
		if (!changed.length) return;
		const base = changed.filter(([key]) => !over?.has(key) && (a.has(key) || isPlace(key))).map(([key]) => [key, a.get(key) ?? null]);
		for (const g of gone) {
			const at = g.slice(2);
			const part = g[0] === "r" ? (key) => key.startsWith(`v:${at}:`) || key.startsWith(`s:${at}:`) : (key) => key.startsWith(`a:${at}:`) || /^[vs]:/.test(key) && key.endsWith(":" + at);
			for (const [key, v] of a) if (part(key) && !over?.has(key) && v != null && v !== "") base.push([key, v]);
		}
		this.write(id, base, BASE);
		this.write(id, changed, origin);
	}
	write(id, set, origin) {
		if (set.length) this.doc.transact(() => set.forEach(([key, v]) => this.map.set(id + SEP + key, v)), origin);
	}
};
/** Origin of changes that undo must not touch */
const BASE = "sheet-base";
export { SheetStore, calc };
