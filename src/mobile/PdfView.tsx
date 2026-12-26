// Dokument am Handy als echtes PDF: dieselben Seiten wie beim Export (A4, Ränder, Fußzeile),
// gerendert mit pdf.js. Zoomen mit zwei Fingern, Doppeltippen oder den Knöpfen unten; beim
// Zoomen wird erst nur skaliert und danach scharf neu gezeichnet.
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const PAD = 12;
const GAP = 12;
const ZMAX = 4;
// größte Fläche einer Seite in Pixeln (Speicher am Handy)
const MAXPX = 9_000_000;

export type PdfViewApi = { jump: (heading: string, nth: number) => void };

/** Text vergleichbar machen: ohne Fußnotenzeichen, Leerzeichen und Groß/klein */
const norm = (t: string) => t.replace(/\[\^\d+\]/g, '').replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]/g, '').replace(/\s+/g, '').toLowerCase();

function Page({ doc, n, width, ratio }: { doc: PDFDocumentProxy; n: number; width: number; ratio: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [vis, setVis] = useState(false);
  const done = useRef<{ doc: PDFDocumentProxy | null; w: number }>({ doc: null, w: 0 });
  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVis(e.isIntersecting), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!vis) return;
    if (done.current.doc === doc && done.current.w === width) return;
    let task: RenderTask | null = null;
    let live = true;
    // kurz warten, damit beim Zoomen nicht jeder Zwischenschritt gezeichnet wird
    const t = setTimeout(async () => {
      const page: PDFPageProxy = await doc.getPage(n);
      if (!live || !cv.current) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      let scale = (width * dpr) / base.width;
      const area = base.width * base.height * scale * scale;
      if (area > MAXPX) scale *= Math.sqrt(MAXPX / area);
      const vp = page.getViewport({ scale });
      // in ein zweites Bild zeichnen und erst dann tauschen: kein weißes Blitzen
      const off = document.createElement('canvas');
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      const ctx = off.getContext('2d');
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport: vp, canvas: off });
      try {
        await task.promise;
      } catch {
        return;
      }
      if (!live || !cv.current) return;
      const c = cv.current;
      c.width = off.width;
      c.height = off.height;
      c.getContext('2d')?.drawImage(off, 0, 0);
      done.current = { doc, w: width };
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
      task?.cancel();
    };
  }, [vis, doc, n, width]);
  return <canvas ref={cv} className="m-pdfpage" style={{ width, height: Math.round(width * ratio) }} aria-label={`Seite ${n}`} />;
}

export const PdfView = forwardRef<PdfViewApi, { data: Uint8Array; outline: boolean; onOutline: () => void }>(function PdfView({ data, outline, onOutline }, ref) {
  const view = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(297 / 210);
  const [vw, setVw] = useState(390);
  const [z, setZ] = useState(1);
  const zRef = useRef(z);
  zRef.current = z;
  // Stelle, die nach dem Zoomen unter dem Finger bleiben soll
  const keep = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  // neues PDF laden; das alte bleibt sichtbar, bis das neue da ist
  useEffect(() => {
    let live = true;
    const task = pdfjs.getDocument({ data: data.slice() });
    task.promise.then(
      async (d) => {
        if (!live) return void d.destroy();
        const p1 = await d.getPage(1);
        const v = p1.getViewport({ scale: 1 });
        setRatio(v.height / v.width);
        setDoc((old) => {
          old?.destroy();
          return d;
        });
      },
      () => {}
    );
    return () => {
      live = false;
    };
  }, [data]);
  useEffect(() => () => void doc?.destroy(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const v = view.current;
    if (!v) return;
    const set = () => setVw(v.clientWidth);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(v);
    return () => ro.disconnect();
  }, []);

  const base = Math.max(200, vw - PAD * 2);
  const width = Math.round(base * z);
  const pageH = Math.round(width * ratio);

  // nach dem Zoomen die Stelle unter dem Finger wiederherstellen
  useLayoutEffect(() => {
    const v = view.current;
    const k = keep.current;
    if (!v || !k) return;
    keep.current = null;
    v.scrollLeft = k.px * zRef.current - k.x;
    v.scrollTop = k.py * zRef.current - k.y;
  }, [z]);

  const zoomTo = (nz: number, cx?: number, cy?: number) => {
    const v = view.current;
    nz = Math.max(1, Math.min(ZMAX, nz));
    if (!v) return setZ(nz);
    const r = v.getBoundingClientRect();
    const x = (cx ?? r.left + r.width / 2) - r.left;
    const y = (cy ?? r.top + r.height / 2) - r.top;
    const z0 = zRef.current;
    keep.current = { px: (v.scrollLeft + x) / z0, py: (v.scrollTop + y) / z0, x, y };
    setZ(nz);
  };

  // Gesten: zwei Finger skalieren erst nur per CSS (flüssig) und übernehmen beim Loslassen
  useEffect(() => {
    const v = view.current;
    const box = inner.current;
    if (!v || !box) return;
    let pinch: { d: number; cx: number; cy: number; k: number } | null = null;
    let tapAt = 0;
    let tapX = 0;
    let tapY = 0;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const ts = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const r = v.getBoundingClientRect();
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch = { d: dist(e), cx, cy, k: 1 };
        box.style.transformOrigin = `${v.scrollLeft + cx - r.left}px ${v.scrollTop + cy - r.top}px`;
        tapAt = 0;
        return;
      }
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const now = Date.now();
      // Doppeltippen: hinein auf 250 % bzw. zurück auf ganze Breite
      if (now - tapAt < 300 && Math.hypot(t.clientX - tapX, t.clientY - tapY) < 30) {
        tapAt = 0;
        zoomTo(zRef.current > 1.05 ? 1 : 2.5, t.clientX, t.clientY);
      } else {
        tapAt = now;
        tapX = t.clientX;
        tapY = t.clientY;
      }
    };
    const tm = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z0 = zRef.current;
      const k = Math.max(1 / z0, Math.min(ZMAX / z0, dist(e) / pinch.d));
      pinch.k = k;
      box.style.transform = `scale(${k})`;
    };
    const te = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      box.style.transform = '';
      if (Math.abs(p.k - 1) > 0.01) zoomTo(zRef.current * p.k, p.cx, p.cy);
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomTo(zRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY);
    };
    v.addEventListener('touchstart', ts, { passive: true });
    v.addEventListener('touchmove', tm, { passive: false });
    v.addEventListener('touchend', te);
    v.addEventListener('touchcancel', te);
    v.addEventListener('wheel', wheel, { passive: false });
    return () => {
      v.removeEventListener('touchstart', ts);
      v.removeEventListener('touchmove', tm);
      v.removeEventListener('touchend', te);
      v.removeEventListener('touchcancel', te);
      v.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gliederung: die Überschrift im PDF-Text suchen und dorthin springen
  const texts = useRef<{ doc: PDFDocumentProxy | null; pages: { s: string; at: number[]; ys: number[]; h: number }[] }>({ doc: null, pages: [] });
  useImperativeHandle(
    ref,
    () => ({
      jump: async (heading: string, nth: number) => {
        const v = view.current;
        if (!doc || !v) return;
        if (texts.current.doc !== doc) {
          const pages = [];
          for (let i = 1; i <= doc.numPages; i++) {
            const p = await doc.getPage(i);
            const h = p.getViewport({ scale: 1 }).height;
            const tc = await p.getTextContent();
            let s = '';
            const at: number[] = [];
            const ys: number[] = [];
            for (const it of tc.items) {
              if (!('str' in it)) continue;
              at.push(s.length);
              ys.push(it.transform[5] + (it.height || 0));
              s += norm(it.str);
            }
            pages.push({ s, at, ys, h });
          }
          texts.current = { doc, pages };
        }
        const want = norm(heading);
        let seen = 0;
        for (let pi = 0; pi < texts.current.pages.length; pi++) {
          const pg = texts.current.pages[pi];
          let from = 0;
          for (;;) {
            const idx = want ? pg.s.indexOf(want, from) : -1;
            if (idx < 0) break;
            if (seen++ === nth) {
              let item = 0;
              while (item + 1 < pg.at.length && pg.at[item + 1] <= idx) item++;
              const frac = 1 - (pg.ys[item] ?? pg.h) / pg.h;
              const top = PAD + pi * (pageH + GAP) + frac * pageH - 24;
              v.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
              return;
            }
            from = idx + 1;
          }
        }
      }
    }),
    [doc, pageH]
  );

  const n = doc?.numPages ?? 0;
  return (
    <>
      <div ref={view} className="m-view m-pdfv">
        <div ref={inner} className="m-pdfin" style={{ width: width + PAD * 2, padding: PAD, gap: GAP }}>
          {doc && Array.from({ length: n }, (_, i) => <Page key={i} doc={doc} n={i + 1} width={width} ratio={ratio} />)}
        </div>
      </div>
      <div className="m-zoomwrap m-pdfbar">
        {outline && (
          <button className="m-tap m-olbtn" onClick={onOutline} aria-label="Gliederung">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h16M8 12h12M8 18h12" />
            </svg>
          </button>
        )}
        <div className="m-zoom">
          <button className="m-tap" onClick={() => zoomTo(z / 1.4)} aria-label="Verkleinern">
            −
          </button>
          <button className="m-tap m-zoom-l" onClick={() => zoomTo(1)} aria-label="An Breite anpassen">
            {Math.round(z * 100)} %
          </button>
          <button className="m-tap" onClick={() => zoomTo(z * 1.4)} aria-label="Vergrößern">
            +
          </button>
        </div>
      </div>
    </>
  );
});
