import { useEffect, useRef, useState } from 'react';
import { Editor } from '../components/Editor';
import { Dictate } from '../editor/Dictate';
import { ProtoEditor, protoToDoc, type LineInfo, type Member, type ProtoApi } from '../editor/proto';
import { createPage, endMeeting, search, setTaskDone, type PageKind, type SearchHit } from '../lib/pages';
import { signOut } from '../lib/sync';
import { issueCode, rejectRequest } from '../lib/team';
import { ago, go, greeting, href, Pop, toast, Toaster, usePop, useRoute, useWatch } from '../ui/hooks';
import { IcBack, IcBell, IcDone, IcFolder, IcMic, IcMore, IcOut, IcSearch, KindIcon } from '../ui/icons';
import type { Ctx } from '../ui/platform';

/*
 * Handy = Werkzeug, nicht die ganze App:
 *   Protokoll schnell aufnehmen · Dokumente lesen · Aufgaben und Erwähnungen sehen ·
 *   Anmeldungen am Rechner mit Code bestätigen. Kein langes Schreiben, keine Einstellungen.
 */

export function MobileApp({ ctx }: { ctx: Ctx }) {
  const route = useRoute();
  const tab = location.hash.startsWith('#/m/') ? location.hash.slice(4) : 'start';
  return (
    <div className="m-app">
      {route.name === 'page' ? (
        route.kind === 'proto' ? (
          <MProto key={route.id} id={route.id} ctx={ctx} />
        ) : (
          <MDoc key={route.id} id={route.id} ctx={ctx} />
        )
      ) : route.name === 'start' && route.pane === 'folder' ? (
        <MFolder id={route.id} />
      ) : (
        <MHome tab={tab} ctx={ctx} />
      )}
      <Toaster />
    </div>
  );
}

// ── Start ──────────────────────────────────────────────────────────────────

type TaskRow = { id: string; text: string; page_id: string; kind: PageKind; title: string; by_name: string | null; assignee_id: string | null; created_by: string | null };

function MHome({ tab, ctx }: { tab: string; ctx: Ctx }) {
  const tasks = useWatch<TaskRow>(
    `SELECT t.id, t.text, t.page_id, p.kind, p.title, t.assignee_id, t.created_by, m.name AS by_name
     FROM tasks t JOIN pages p ON p.id = t.page_id
     LEFT JOIN workspace_members m ON m.workspace_id = t.workspace_id AND m.user_id = t.created_by
     WHERE t.done = 0 AND p.trash_at IS NULL
       AND (t.assignee_id = ? OR (t.assignee_id IS NULL AND t.created_by = ?))
     ORDER BY t.created_at DESC`,
    [ctx.userId, ctx.userId]
  );
  const mine = tasks.filter((t) => !t.created_by || t.created_by === ctx.userId);
  const mentions = tasks.filter((t) => t.created_by && t.created_by !== ctx.userId);
  const Name = ctx.name ? ctx.name.charAt(0).toUpperCase() + ctx.name.slice(1) : '';

  const record = async () => {
    const t = new Date();
    const id = await createPage(ctx.workspaceId, ctx.userId, 'proto', {
      title: `Besprechung ${t.getDate()}.${t.getMonth() + 1}. ${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`
    });
    sessionStorage.setItem('fude.autoRec', id);
    go(href.page('proto', id));
  };

  return (
    <>
      <header className="m-hdr">
        <span className="wordmark">Fude</span>
        <Bell ctx={ctx} />
      </header>
      <main className="m-main">
        {tab === 'search' ? (
          <MSearch />
        ) : tab === 'folders' ? (
          <MFolders />
        ) : (
          <>
            <h1 className="serif" style={{ fontSize: 32, margin: '8px 0 18px' }}>
              {greeting(Name)}
            </h1>
            <button className="m-search-fake" onClick={() => go('#/m/search')}>
              <IcSearch /> Suchen in allem
            </button>
            <h2 className="m-sec">Aufgaben</h2>
            {mine.map((t) => (
              <TaskItem key={t.id} t={t} />
            ))}
            {!mine.length && <p className="empty">Keine offenen Aufgaben.</p>}
            <h2 className="m-sec">Erwähnungen</h2>
            {mentions.map((t) => (
              <TaskItem key={t.id} t={t} by={t.by_name} />
            ))}
            {!mentions.length && <p className="empty">Niemand hat dich erwähnt.</p>}
          </>
        )}
      </main>
      <nav className="m-bar" aria-label="Navigation">
        <div className="m-tabs">
          <button aria-current={tab === 'start'} onClick={() => go('#/')}>
            Start
          </button>
          <button aria-current={tab === 'folders'} onClick={() => go('#/m/folders')}>
            Ordner
          </button>
          <button aria-current={tab === 'search'} onClick={() => go('#/m/search')}>
            Suchen
          </button>
        </div>
        <button className="m-mic" onClick={record} aria-label="Protokoll aufnehmen" title="Protokoll aufnehmen">
          <IcMic size={22} />
        </button>
      </nav>
    </>
  );
}

function TaskItem({ t, by }: { t: TaskRow; by?: string | null }) {
  return (
    <div className="m-row">
      <button className="m-check" aria-label={`„${t.text}“ erledigt`} onClick={() => setTaskDone(t.id, true)}>
        <span />
      </button>
      <a className="m-row-tx" href={href.page(t.kind, t.page_id)}>
        <span>{t.text || 'Aufgabe ohne Text'}</span>
        <small>
          {by ? `${by} · ` : ''}aus {t.title || 'Ohne Titel'}
        </small>
      </a>
    </div>
  );
}

function MSearch() {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const recent = useWatch<{ id: string; kind: PageKind; title: string; updated_at: string }>(
    'SELECT id, kind, title, updated_at FROM pages WHERE trash_at IS NULL ORDER BY updated_at DESC LIMIT 12',
    []
  );
  useEffect(() => {
    let alive = true;
    search(q).then((h) => alive && setHits(h));
    return () => {
      alive = false;
    };
  }, [q]);
  const rows = q.trim() ? hits.map((h) => ({ ...h, meta: h.snippet.replace(/[[\]]/g, '') })) : recent.map((r) => ({ ...r, meta: ago(r.updated_at) }));
  return (
    <>
      <label className="m-search">
        <IcSearch />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen in allem" aria-label="Suchen" />
      </label>
      {rows.map((r) => (
        <a key={r.id} className="m-row" href={href.page(r.kind, r.id)}>
          <span className="m-ic">
            <KindIcon kind={r.kind} />
          </span>
          <span className="m-row-tx">
            <span>{r.title || 'Ohne Titel'}</span>
            <small>{r.meta}</small>
          </span>
        </a>
      ))}
      {q.trim() && !rows.length && <p className="empty">Nichts gefunden.</p>}
    </>
  );
}

function MFolders() {
  const folders = useWatch<{ id: string; name: string; n: number; team: string | null }>(
    `SELECT f.id, f.name, CASE WHEN w.kind = 'team' THEN w.name END AS team,
            (SELECT count(*) FROM pages p WHERE p.folder_id = f.id AND p.trash_at IS NULL) AS n
     FROM folders f LEFT JOIN workspaces w ON w.id = f.workspace_id ORDER BY team IS NOT NULL, f.pos, f.name`,
    []
  );
  return (
    <>
      <h1 className="serif" style={{ fontSize: 28, margin: '8px 0 12px' }}>
        Ordner
      </h1>
      {folders.map((f) => (
        <a key={f.id} className="m-row" href={href.folder(f.id)}>
          <span className="m-ic">
            <IcFolder size={20} />
          </span>
          <span className="m-row-tx">
            <span>{f.name || 'Ohne Namen'}</span>
            <small>
              {f.n} {f.n === 1 ? 'Seite' : 'Seiten'}
              {f.team ? ` · ${f.team}` : ''}
            </small>
          </span>
        </a>
      ))}
    </>
  );
}

function MFolder({ id }: { id: string }) {
  const [f] = useWatch<{ name: string }>('SELECT name FROM folders WHERE id = ?', [id]);
  const pages = useWatch<{ id: string; kind: PageKind; title: string; updated_at: string }>(
    'SELECT id, kind, title, updated_at FROM pages WHERE folder_id = ? AND trash_at IS NULL ORDER BY updated_at DESC',
    [id]
  );
  return (
    <>
      <header className="m-hdr">
        <a className="btn icon" href="#/m/folders" aria-label="Zurück">
          <IcBack size={16} />
        </a>
        <b style={{ flex: 1, marginLeft: 4 }}>{f?.name ?? 'Ordner'}</b>
      </header>
      <main className="m-main">
        {pages.map((p) => (
          <a key={p.id} className="m-row" href={href.page(p.kind, p.id)}>
            <span className="m-ic">
              <KindIcon kind={p.kind} />
            </span>
            <span className="m-row-tx">
              <span>{p.title || 'Ohne Titel'}</span>
              <small>{ago(p.updated_at)}</small>
            </span>
          </a>
        ))}
        {!pages.length && <p className="empty">Leer.</p>}
      </main>
    </>
  );
}

// ── Glocke: Anmelde-Anfragen und Abmelden ─────────────────────────────────

type Req = { id: string; device: string; status: string; created_at: string };

function Bell({ ctx }: { ctx: Ctx }) {
  const reqs = useWatch<Req>(
    "SELECT id, device, status, created_at FROM auth_reqs WHERE user_id = ? AND status IN ('pending', 'shown', 'locked') ORDER BY created_at DESC",
    [ctx.userId]
  );
  // Alte Anfragen (älter als 10 Min.) nicht mehr anbieten
  const open = reqs.filter((r) => Date.now() - Date.parse(r.created_at) < 10 * 60000);
  const pop = usePop();
  const [code, setCode] = useState<{ req: Req; code: string; until: number } | null>(null);
  const [outArmed, setOutArmed] = useState(false);

  const show = async (r: Req) => {
    pop.close();
    try {
      const c = await issueCode(r.id);
      setCode({ req: r, code: c, until: Date.now() + 30000 });
    } catch (e) {
      toast(`Code geht gerade nicht: ${(e as Error).message}`);
    }
  };

  return (
    <div style={{ position: 'relative' }}>
      <button className="btn icon" style={{ width: 44, height: 44 }} onClick={pop.toggle} aria-label={`Benachrichtigungen${open.length ? `, ${open.length} neu` : ''}`}>
        <IcBell />
        {open.length > 0 && <span className="m-badge" aria-hidden="true" />}
      </button>
      <Pop state={pop} label="Benachrichtigungen" style={{ right: 0, top: 'calc(100% + 6px)', width: 'min(340px, calc(100vw - 24px))' }}>
        {open.map((r) => (
          <div key={r.id} className="m-req">
            <b>Anmeldung an {r.device || 'einem Rechner'}</b>
            <small>{ago(r.created_at)} · Warst du das?</small>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                className="btn fill"
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => {
                  pop.close();
                  rejectRequest(r.id).then(() => toast('Anmeldung abgelehnt.'));
                }}
              >
                Ablehnen
              </button>
              <button className="btn dark" style={{ flex: 1, justifyContent: 'center' }} onClick={() => show(r)}>
                Code zeigen
              </button>
            </div>
          </div>
        ))}
        {!open.length && <p className="hint" style={{ padding: '8px 10px' }}>Keine Anfragen.</p>}
        <div style={{ borderTop: '1px solid var(--line-2)', marginTop: 4, paddingTop: 4 }}>
          <div className="hint" style={{ padding: '4px 10px' }}>{ctx.email}</div>
          <button
            className={`item danger${outArmed ? ' armed' : ''}`}
            onClick={() => {
              if (!outArmed) {
                setOutArmed(true);
                setTimeout(() => setOutArmed(false), 4000);
                return;
              }
              signOut();
            }}
          >
            <IcOut size={16} /> {outArmed ? 'Wirklich abmelden?' : 'Abmelden'}
          </button>
        </div>
      </Pop>
      {code && <CodeOverlay code={code} onNew={() => show(code.req)} onClose={() => setCode(null)} />}
    </div>
  );
}

function CodeOverlay({
  code,
  onNew,
  onClose
}: {
  code: { req: Req; code: string; until: number };
  onNew: () => void;
  onClose: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, code.until - now);
  const expired = left === 0;
  return (
    <div className="m-code" role="dialog" aria-modal="true" aria-label="Anmelde-Code">
      <p>Code für die Anmeldung an {code.req.device || 'einem Rechner'}</p>
      <div className="m-code-digits" aria-live="polite" style={{ opacity: expired ? 0.35 : 1 }}>
        {code.code.slice(0, 3)} {code.code.slice(3)}
      </div>
      <div className="m-code-bar">
        <span style={{ width: `${(left / 30000) * 100}%` }} />
      </div>
      <p style={{ fontSize: 13, opacity: 0.8 }}>
        {expired ? 'Abgelaufen.' : `Noch ${Math.ceil(left / 1000)} Sekunden gültig.`} Nach 2 falschen Eingaben braucht es einen neuen Code.
      </p>
      <div style={{ display: 'flex', gap: 10, width: '100%', maxWidth: 320 }}>
        <button className="btn" style={{ flex: 1, justifyContent: 'center', color: '#fff', background: 'rgba(255,255,255,.14)', height: 48 }} onClick={onNew}>
          Neuer Code
        </button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center', background: '#fff', color: 'var(--ink)', height: 48 }} onClick={onClose}>
          Fertig
        </button>
      </div>
    </div>
  );
}

// ── Dokument: Leseansicht wie das PDF, zoombar ────────────────────────────

const PAGE_W = 794; // A4 bei 96 dpi, wie der PDF-Export

function MDoc({ id, ctx }: { id: string; ctx: Ctx }) {
  const [row] = useWatch<{ title: string; workspace_id: string; updated_at: string; folder: string | null }>(
    'SELECT p.title, p.workspace_id, p.updated_at, f.name AS folder FROM pages p LEFT JOIN folders f ON f.id = p.folder_id WHERE p.id = ?',
    [id]
  );
  const wrap = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.45);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const on = () => wrap.current && setFit((wrap.current.clientWidth - 24) / PAGE_W);
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const scale = fit * zoom;

  return (
    <>
      <header className="m-hdr">
        <a className="btn icon" href="#/" aria-label="Zurück">
          <IcBack size={16} />
        </a>
        <b className="m-title">{row?.title || 'Dokument'}</b>
        <span style={{ display: 'flex', gap: 2 }}>
          <button className="btn icon" onClick={() => setZoom((z) => Math.max(1, z - 0.5))} aria-label="Verkleinern">
            −
          </button>
          <button className="btn icon" onClick={() => setZoom((z) => Math.min(3, z + 0.5))} aria-label="Vergrößern">
            +
          </button>
        </span>
      </header>
      <div
        ref={wrap}
        className="m-paper-wrap"
        onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
      >
        {row && (
          <div style={{ width: PAGE_W * scale }}>
            {/* zoom statt transform: so schrumpft auch die Höhe mit und es bleibt kein Leerraum */}
            <div className="m-paper" style={{ width: PAGE_W, zoom: scale }}>
              <h1 className="title-print">{row.title || 'Ohne Titel'}</h1>
              <p className="hint" style={{ marginBottom: 24 }}>
                {row.folder ? `${row.folder} · ` : ''}zuletzt bearbeitet {ago(row.updated_at)}
              </p>
              <Editor pageId={id} workspaceId={row.workspace_id} userId={ctx.userId} userName={ctx.name} readOnly />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ── Protokoll am Handy ────────────────────────────────────────────────────

function MProto({ id, ctx }: { id: string; ctx: Ctx }) {
  const [row] = useWatch<{ title: string; workspace_id: string; ended_at: string | null; folder_id: string | null; trash_at: string | null }>(
    'SELECT title, workspace_id, ended_at, folder_id, trash_at FROM pages WHERE id = ?',
    [id]
  );
  const members = useWatch<Member>(
    'SELECT m.user_id, m.name, m.email FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ?',
    [id]
  );
  const api = useRef<ProtoApi | null>(null);
  const [lines, setLines] = useState<LineInfo[]>([]);
  const menu = usePop();
  const [auto] = useState(() => {
    const a = sessionStorage.getItem('fude.autoRec') === id;
    sessionStorage.removeItem('fude.autoRec');
    return a;
  });
  if (!row) return null;
  const readOnly = !!row.ended_at || !!row.trash_at;

  return (
    <>
      <header className="m-hdr">
        <a className="btn icon" href="#/" aria-label="Zurück">
          <IcBack size={16} />
        </a>
        <b className="m-title">{row.title || 'Protokoll'}</b>
        <div style={{ position: 'relative' }}>
          <button className="btn icon" onClick={menu.toggle} aria-label="Weitere Aktionen" aria-haspopup="menu">
            <IcMore />
          </button>
          <Pop state={menu} label="Protokoll" style={{ right: 0, top: 'calc(100% + 6px)', minWidth: 240 }}>
            <button
              className="item"
              onClick={async () => {
                menu.close();
                const docId = await protoToDoc({ lines, title: row.title, protoId: id, folderId: row.folder_id, workspaceId: row.workspace_id, userId: ctx.userId });
                go(href.page('doc', docId));
              }}
            >
              Als Dokument ausarbeiten
            </button>
            {!readOnly && (
              <button
                className="item"
                onClick={() => {
                  menu.close();
                  endMeeting(id);
                  toast('Besprechung beendet.');
                }}
              >
                <IcDone /> Besprechung beenden
              </button>
            )}
          </Pop>
        </div>
      </header>
      <main className="m-main m-proto">
        <ProtoEditor pageId={id} workspaceId={row.workspace_id} userId={ctx.userId} userName={ctx.name} readOnly={readOnly} members={members} onLines={setLines} editorRef={api} />
        {readOnly && <p className="hint" style={{ marginTop: 16 }}>Besprechung beendet. Nur noch lesbar.</p>}
      </main>
      {!readOnly && (
        <div className="m-dict">
          <Dictate wide autoStart={auto} onText={(t) => api.current?.append(t)} />
        </div>
      )}
    </>
  );
}
