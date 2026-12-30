// src/editor/sheetEngine.ts
/** Sieht der Eintrag wie eine Zahl aus? („1.060“, „-62,5 %“, „3,5 €“) – „1&1“, „O2“ oder „08150“ sind Text. */
const looksNum = (raw) => {
	const v = raw.replace(FN, "").replace(/€/g, "").trim();
	return /^[-+]?(0|[1-9]\d{0,2}(\.\d{3})+|[1-9]\d*)(,\d+)?\s*%?$/.test(v) || /^[-+]?0?,\d+\s*%?$/.test(v);
};
/** "12.05.2026", "3.4." or "2026-12-28" is a date, not a number with thousands separators. */
const looksDate = (raw) => /^(\d{1,2}\.\s?\d{1,2}\.\s?(\d{2}|\d{4})?|\d{4}-\d{2}-\d{2})$/.test(raw.replace(FN, "").trim());
/** Date as a number to sort by, NaN for anything else. Without a year it is this year. */
function dateOrder(raw) {
	if (!looksDate(raw)) return NaN;
	const n = raw.replace(FN, "").match(/\d+/g).map(Number);
	const [y, m, d] = raw.includes("-") ? n : [
		n[2] ?? (/* @__PURE__ */ new Date()).getFullYear(),
		n[1],
		n[0]
	];
	return ((y < 100 ? 2e3 + y : y) * 100 + m) * 100 + d;
}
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
/** Manche Tastaturen (z. B. Linux mit deutscher Belegung) machen aus „^“ + „1“ gleich „¹“.
*  Für Fußnoten „[^1]“ die hochgestellten Ziffern hinter „[“ wieder in „^1“ zurückverwandeln. */
const SUPD = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const unSup = (t) => [...t].map((ch) => SUPD.includes(ch) ? String(SUPD.indexOf(ch)) : ch).join("");
const fixFnSup = (v) => v.replace(/\[\^?([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_m, d) => "[^" + unSup(d));
/** Platzhalter für einen Bezug, dessen Zeile oder Spalte gelöscht wurde (Anzeige „#BEZUG“). */
const BAD_REF = "§BEZUG";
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
const REFTOK = new RegExp(`(?:(${NM})!)?([A-Za-z])(\\d+|@|#)(?:\\s*:\\s*([A-Za-z])(\\d+|@|#))?`, "g");
/**
* Bezüge in einer Formel umschreiben. sel(name) entscheidet, ob ein Bezug (ohne Name: undefined) betroffen ist.
* Text in Anführungszeichen bleibt unberührt, ebenso Teile von Namen („SPALTE1“ ist kein Bezug).
*/
function mapRefs(raw, sh, sel) {
	if (typeof raw !== "string" || !raw.trim().startsWith("=")) return raw;
	return raw.split("\"").map((part, k) => {
		if (k % 2) return part;
		return part.replace(REFTOK, (m, nm, c1, r1, c2, r2, off, whole) => {
			const prev = off > 0 ? whole[off - 1] : "";
			if (prev && /[A-Za-z0-9_ÄÖÜäöüß!§.]/.test(prev)) return m;
			if (!sel(nm)) return m;
			const pre = nm ? nm + "!" : "";
			const n1 = /^\d+$/.test(r1) ? +r1 : NaN;
			const n2 = r2 && /^\d+$/.test(r2) ? +r2 : NaN;
			if (c2) {
				if (sh.range && !isNaN(n1) && !isNaN(n2)) return pre + sh.range(c1.toUpperCase(), n1, c2.toUpperCase(), n2);
				const a = isNaN(n1) ? c1.toUpperCase() + r1 : sh.cell(c1.toUpperCase(), n1);
				const b = isNaN(n2) ? c2.toUpperCase() + r2 : sh.cell(c2.toUpperCase(), n2);
				return a === "§BEZUG" || b === "§BEZUG" ? pre + BAD_REF : pre + a + ":" + b;
			}
			if (isNaN(n1)) return m;
			return pre + sh.cell(c1.toUpperCase(), n1);
		});
	}).join("\"");
}
const mineOf = (G) => (nm) => !nm || nm.toLowerCase() === G.name.toLowerCase();
const mapAll = (G, sh) => {
	const f = (v) => v == null ? v : mapRefs(String(v), sh, mineOf(G));
	G.rows.forEach((r) => r.cells = r.cells.map(f));
	G.foot = G.foot.map(f);
	return G;
};
function insertRow(G, at) {
	G = clone(G);
	const d = at + 2;
	const sh = { cell: (c, r) => c + (r >= d ? r + 1 : r) };
	mapAll(G, sh);
	G.rows.splice(at, 0, {
		k: rid(),
		cells: G.cols.map(() => ""),
		st: G.cols.map(() => null)
	});
	return [G, sh];
}
function deleteRow(G, at) {
	G = clone(G);
	const d = at + 2;
	const sh = {
		cell: (c, r) => r === d ? BAD_REF : c + (r > d ? r - 1 : r),
		range: (c1, r1, c2, r2) => {
			const lo = Math.min(r1, r2);
			const hi = Math.max(r1, r2);
			const a = lo > d ? lo - 1 : lo;
			const b = hi >= d ? hi - 1 : hi;
			return b < a ? BAD_REF : `${c1}${a}:${c2}${b}`;
		}
	};
	G.rows.splice(at, 1);
	mapAll(G, sh);
	return [G, sh];
}
function insertCol(G, at) {
	if (G.cols.length >= 26) return null;
	G = clone(G);
	const sh = { cell: (c, r) => (colIdx(c) >= at ? LET(colIdx(c) + 1) : c) + r };
	mapAll(G, sh);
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
	return [G, sh];
}
function deleteCol(G, at) {
	if (G.cols.length <= 1) return null;
	G = clone(G);
	const sh = {
		cell: (c, r) => colIdx(c) === at ? BAD_REF : (colIdx(c) > at ? LET(colIdx(c) - 1) : c) + r,
		range: (c1, r1, c2, r2) => {
			const lo = Math.min(colIdx(c1), colIdx(c2));
			const hi = Math.max(colIdx(c1), colIdx(c2));
			const a = lo > at ? lo - 1 : lo;
			const b = hi >= at ? hi - 1 : hi;
			return b < a ? BAD_REF : `${LET(a)}${r1}:${LET(b)}${r2}`;
		}
	};
	G.cols.splice(at, 1);
	G.rows.forEach((r) => {
		r.cells.splice(at, 1);
		r.st.splice(at, 1);
	});
	G.foot.splice(at, 1);
	G.footSt.splice(at, 1);
	G.headSt.splice(at, 1);
	mapAll(G, sh);
	return [G, sh];
}
/**
* Nach einer Spalte sortieren. Bezüge auf Datenzeilen wandern mit ihrer Zeile mit (in dieser Tabelle
* und – über die zurückgegebene Verschiebung – in anderen Modulen), auch Bereiche innerhalb einer Zeile
* wie „=SUMME(B2:D2)“. Bereiche über mehrere Zeilen („B2:B9“) bleiben stehen.
* ext: die anderen Tabellen, damit auch Formeln mit Bezügen dorthin richtig sortiert werden.
*/
function sortCol(G, ci, dir, ext) {
	const C = calc(G, ext);
	G = clone(G);
	const text = isTextCol(G, ci);
	const keyed = G.rows.map((r, i) => {
		const t = C.display(ci, i + 2);
		const v = text || !C.rawAt(ci, i + 2).trim() ? NaN : C.evalCell(ci, i + 2);
		return {
			r,
			i,
			n: isNaN(v) ? dateOrder(t) : v,
			t: t.toLowerCase()
		};
	});
	keyed.sort((x, y) => {
		if (isNaN(x.n) !== isNaN(y.n)) return isNaN(x.n) ? 1 : -1;
		return (isNaN(x.n) ? x.t.localeCompare(y.t, "de") : x.n > y.n ? 1 : x.n < y.n ? -1 : 0) * dir;
	});
	const newPos = /* @__PURE__ */ new Map();
	keyed.forEach((k, j) => newPos.set(k.i + 2, j + 2));
	const at = (r) => newPos.get(r) ?? r;
	const sh = {
		cell: (c, r) => c + at(r),
		range: (c1, r1, c2, r2) => r1 === r2 ? `${c1}${at(r1)}:${c2}${at(r2)}` : `${c1}${r1}:${c2}${r2}`
	};
	G.rows = keyed.map((k) => k.r);
	mapAll(G, sh);
	return [G, sh];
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
/** Bezüge „Alt!…“ in Formeln umbenennen (nur ganze Namen, nicht in Text in Anführungszeichen). */
const renameRefs = (v, oldName, newName) => {
	if (typeof v !== "string" || !v.trim().startsWith("=")) return v;
	const re = new RegExp("(^|[^A-Za-z0-9_ÄÖÜäöüß])" + oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "!", "gi");
	return v.split("\"").map((part, k) => k % 2 ? part : part.replace(re, (_m, pre) => pre + newName + "!")).join("\"");
};
/** Bezüge auf eine Tabelle („Name!C3“, „Name!B2:B5“; mit first auch Bezüge ohne Namen) verschieben. */
const shiftNamedRefs = (v, name, sh, first = false) => mapRefs(v, sh, (nm) => nm ? nm.toLowerCase() === name.toLowerCase() : first);
const REFRE = () => /(?:([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)!)?([A-Za-z])(\d+)(?:\s*:\s*([A-Za-z])(\d+))?/g;
/**
* Formel außerhalb einer Tabelle (Diagramm, Graph) mit demselben Rechenkern wie in der Tabelle auswerten:
* alle Funktionen, „%“, „^“, Text mit & oder +. Bezüge ohne Tabellennamen gelten für die erste Tabelle.
*/
function fxCell(s, R) {
	const first = R.byName(void 0)?.name;
	let raw = s.trim();
	if (first) raw = mapRefs(raw, {
		cell: (c, r) => `${first}!${c}${r}`,
		range: (c1, r1, c2, r2) => `${first}!${c1}${r1}:${c2}${r2}`
	}, (nm) => !nm);
	return calc({
		name: "__fx",
		cols: [{
			name: "",
			align: "right",
			fmt: "number"
		}],
		rows: [{
			k: "x",
			cells: [raw],
			st: [null]
		}],
		foot: [""],
		footSt: [null],
		headSt: [null]
	}, R);
}
function fxNum(s, R) {
	const str = String(s ?? "").trim();
	if (!str) return null;
	if (!str.startsWith("=")) {
		const isP = /%\s*$/.test(str);
		const t = str.replace(/%\s*$/, "").replace(FN, "").replace(/€/g, "").trim();
		if (!/^[-+]?[0-9.,]+$/.test(t)) return NaN;
		const v = num(t);
		return isP ? v / 100 : v;
	}
	if (str.includes("§BEZUG")) return NaN;
	return fxCell(str, R).evalCell(0, 2);
}
/** Text-Formel: „=Flächen!A2“, „=Flächen!B2&" m²"“, „=A2+"Telekom"“ – wie in der Tabelle. */
function fxText(s, R) {
	const str = String(s ?? "");
	if (!str.trim().startsWith("=")) return str;
	return fxCell(str, R).display(0, 2);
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
// src/editor/moduleData.ts
/** Balken aus einer Tabelle: eine Zeile je Balken, Titel aus Spalte A, Werte aus den gewählten Spalten. */
function barsFromGrid(G, s) {
	const T = G.name + "!";
	const cols = G.cols.map((c, ci) => ({
		ci,
		name: c.name || "Spalte " + LET(ci)
	})).filter((c) => c.ci > 0 && !isTextCol(G, c.ci));
	const dark = Math.min(Math.max(1, s.dark ?? 1), G.cols.length - 1);
	return {
		cols,
		bars: G.rows.map((r, ri) => ({
			id: "t" + r.k,
			title: `=${T}A${ri + 2}`,
			sub: "",
			v1: `=${T}${LET(dark)}${ri + 2}`,
			v2: s.light != null && s.light < G.cols.length ? `=${T}${LET(s.light)}${ri + 2}` : "",
			color: s.tcol?.[r.k] ?? 0
		}))
	};
}
/**
* Graph-Daten aus einer Tabelle. Standard: Spalte A = Punkte, jede Zahlenspalte = eine Linie.
* byRow: jede Zeile eine Linie, die Zahlenspalten sind die Punkte (Beschriftung aus der Kopfzeile).
*/
function linesFromGrid(G, byRow, ncolors) {
	const N = G.name + "!";
	const rows = G.rows.map((_r, ri) => ri + 2);
	if (byRow) {
		const cols = G.cols.map((_c, ci) => ci).filter((ci) => ci > 0 && !isTextCol(G, ci));
		return {
			points: cols.map((ci) => `=${N}${LET(ci)}1`),
			lines: rows.map((r, k) => ({
				id: "r" + G.rows[k].k,
				name: `=${N}A${r}`,
				color: k % ncolors,
				values: cols.map((ci) => `=${N}${LET(ci)}${r}`)
			})),
			rowsK: G.rows.map((r) => r.k)
		};
	}
	const lines = [];
	G.cols.forEach((c, ci) => {
		if (ci === 0 || isTextCol(G, ci)) return;
		lines.push({
			id: "t" + ci,
			name: c.name || "Spalte " + (ci + 1),
			color: lines.length % ncolors,
			values: rows.map((r) => `=${N}${LET(ci)}${r}`)
		});
	});
	return {
		points: rows.map((r) => `=${N}A${r}`),
		lines,
		rowsK: G.rows.map((r) => r.k)
	};
}
/** Runde Achsenschritte (1, 2, 2,5, 5 × 10ⁿ). */
function niceStep(range, n = 4) {
	const raw = range / n || 1;
	const p = Math.pow(10, Math.floor(Math.log10(raw)));
	const f = raw / p;
	return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
/** Written with € or taken from a cell in that format? */
function isEuro(raw, R) {
	const v = String(raw ?? "").trim();
	if (!v.startsWith("=")) return /€\s*$/.test(v);
	if (v.includes("/")) return false;
	return Array.from(v.matchAll(REFRE())).some(([, name, col, row]) => {
		const T = R.byName(name);
		const r = Number(row);
		return !!T && r >= 2 && r <= T.footRow && T.fmtOf(r - 2, colIdx(col), r === T.footRow) === "eur";
	});
}
/** Unit of a chart: the user's choice, otherwise euros as soon as one of the values is an amount. */
function unitOf(s, values, R) {
	if (s.unit === "eur" || s.unit === "number") return s.unit;
	return values.some((v) => isEuro(v, R)) ? "eur" : "number";
}
const barsUnit = (s, bars, R) => s.scale === "auto" ? unitOf(s, bars.flatMap((b) => [b.v1, b.v2]), R) : "number";
/** Values and axis of a bar chart. `top` is the end of the axis, `at` the place of a mark from 0 to 1. */
function barsAxis(scale, unit, max) {
	if (scale !== "auto") return {
		value: (v) => pct(v * 100),
		top: 1,
		marks: [
			0,
			.25,
			.5,
			.75,
			1
		].map((at) => ({
			at,
			text: `${at * 100} %`
		}))
	};
	const euro = unit === "eur";
	const step = niceStep(max > 0 ? max : 1);
	const n = Math.max(1, Math.ceil(max / step - 1e-9));
	const digits = Number.isInteger(step) ? 0 : 2;
	return {
		value: (v) => euro ? eur(v) : de(v, 2),
		top: n * step,
		marks: Array.from({ length: n + 1 }, (_, i) => ({
			at: i / n,
			text: de(i * step, digits) + (euro ? " €" : "")
		}))
	};
}
export { BAD_REF, LET, REFRE, applyStyle, barsAxis, barsFromGrid, barsUnit, calc, clone, colIdx, de, deleteCol, deleteRow, eur, fixFnSup, fxNum, fxText, insertCol, insertRow, isTextCol, linesFromGrid, looksDate, looksNum, mapRefs, newGrid, niceStep, norm, num, parseFormula, parseGrid, pct, refScan, renameRefs, rid, shiftNamedRefs, sortCol, unSup, unitOf };
