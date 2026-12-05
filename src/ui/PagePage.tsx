import { useEffect, useRef, useState } from 'react';
import { Editor } from '../components/Editor';
import { ProtoEditor, protoToDoc, useDuration, type LineInfo, type Member, type ProtoApi } from '../editor/proto';
import { Dictate } from '../editor/Dictate';
import { endMeeting, movePage, renamePage, restorePage, setDeadline, trashPage, type PageKind } from '../lib/pages';
import { IcBack, IcClock, IcCloudOff, IcDone, IcFolder, IcMore, IcSync, IcTrash, KindIcon } from './icons';
import { ago, due, go, href, Pop, toast, usePop, useSyncStatus, useWatch } from './hooks';
import type { Ctx } from './platform';
import { SharePanel } from './SharePanel';
import { Comments } from './Comments';
import { IcComment, IcLink, IcPrint } from './icons';

type Row = {
  id: string;
  workspace_id: string;
  ws_kind: string | null;
  my_role: string | null;
  kind: PageKind;
  title: string;
  folder_id: string | null;
  folder: string | null;
  from_page_id: string | null;
  from_title: string | null;
  from_kind: PageKind | null;
  deadline: string | null;
  deadline_done: number;
  ended_at: string | null;
  trash_at: string | null;
  created_at: string;
  updated_at: string;
};
type FolderRow = { id: string; name: string; team: string | null };

export function PagePage({ id, ctx }: { id: string; ctx: Ctx }) {
  const { userId } = ctx;
  const [row] = useWatch<Row>(
    `SELECT p.id, p.workspace_id, w.kind AS ws_kind,
            (SELECT role FROM workspace_members m WHERE m.workspace_id = p.workspace_id AND m.user_id = ?) AS my_role,
            p.kind, p.title, p.folder_id, f.name AS folder, p.from_page_id,
            s.title AS from_title, s.kind AS from_kind,
            p.deadline, p.deadline_done, p.ended_at, p.trash_at, p.created_at, p.updated_at
     FROM pages p
     LEFT JOIN folders f ON f.id = p.folder_id
     LEFT JOIN pages s ON s.id = p.from_page_id
     LEFT JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.id = ?`,
    [userId, id]
  );
  const folders = useWatch<FolderRow>(
    `SELECT f.id, f.name, CASE WHEN w.kind = 'team' THEN w.name END AS team
     FROM folders f LEFT JOIN workspaces w ON w.id = f.workspace_id
     JOIN workspace_members m ON m.workspace_id = f.workspace_id AND m.user_id = ? AND m.role <> 'viewer'
     ORDER BY team IS NOT NULL, team, f.pos, f.name`,
    [userId]
  );
  const [side, setSide] = useState<'none' | 'share' | 'comments'>('none');
  const members = useWatch<Member>(
    'SELECT m.user_id, m.name, m.email FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ?',
    [id]
  );
  const sync = useSyncStatus();
  const [loaded, setLoaded] = useState(false);
  const [lines, setLines] = useState<LineInfo[]>([]);
  const protoApi = useRef<ProtoApi | null>(null);

  useEffect(() => {
    // Seite kurz nicht gefunden = evtl. noch nicht gesynct; erst nach einer Weile „gibt es nicht“ zeigen.
    const t = setTimeout(() => setLoaded(true), 1500);
    return () => clearTimeout(t);
  }, [id]);

  // Esc / Alt+← zurück zur Startseite
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft') go(href.start());
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  if (!row) {
    return (
      <>
        <Hdr crumb={null} sync={sync} />
        <div className="pg">
          {loaded && <p className="empty">Diese Seite gibt es nicht oder sie ist noch nicht synchronisiert.</p>}
        </div>
      </>
    );
  }

  const viewer = row.my_role === 'viewer';
  const readOnly = !!row.trash_at || !!row.ended_at || viewer;
  const ws = row.workspace_id;
  const back = row.folder_id ? href.folder(row.folder_id) : href.start();

  const banners = (
    <>
      {row.trash_at && (
        <div className="banner">
          <IcTrash /> Diese Seite liegt im Papierkorb und ist nur lesbar.
          <button className="btn fill" style={{ marginLeft: 'auto' }} onClick={() => restorePage(row.id)}>
            Wiederherstellen
          </button>
        </div>
      )}
      {viewer && !row.trash_at && (
        <div className="banner">Du kannst diese Seite lesen und kommentieren, aber nicht bearbeiten.</div>
      )}
      {row.ended_at && !row.trash_at && (
        <div className="banner">
          <IcDone /> Besprechung beendet {ago(row.ended_at)}. Das Protokoll ist nur noch lesbar.
        </div>
      )}
    </>
  );

  return (
    <>
      <Hdr
        crumb={
          <span className="crumb">
            <a href={back} style={{ padding: '3px 6px' }}>
              {row.folder ?? 'Start'}
            </a>
            <span aria-hidden="true">/</span>
            <b>{row.title || 'Ohne Titel'}</b>
          </span>
        }
        backHref={back}
        sync={sync}
        right={
          <Actions row={row} folders={folders} lines={lines} ctx={ctx} viewer={viewer} side={side} setSide={setSide} />
        }
      />
      {row.kind === 'proto' ? (
        <div className="pg proto">
          <section style={{ minWidth: 0 }}>
            {banners}
            <Title key={row.id} id={row.id} title={row.title} readOnly={readOnly} kind={row.kind} />
            <Meta row={row} readOnly={readOnly} />
            <ProtoEditor
              key={row.id}
              pageId={row.id}
              workspaceId={ws}
              userId={userId}
              userName={ctx.name}
              readOnly={readOnly}
              onLines={setLines}
              members={members}
              editorRef={protoApi}
            />
            {!readOnly && <Dictate onText={(t) => protoApi.current?.append(t)} />}
          </section>
          <ProtoSide lines={lines} />
          {!readOnly && (
            <div className="pr-hints" aria-hidden="true">
              <span>
                <span className="kbd">!</span> Beschluss
              </span>
              <span>
                <span className="kbd">[]</span> Aufgabe
              </span>
              <span>
                <span className="kbd">@</span> Aufgabe für jemanden
              </span>
              <span>
                <span className="kbd">↵</span> neue Zeile
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="pg">
          {banners}
          <Title key={row.id} id={row.id} title={row.title} readOnly={readOnly} kind={row.kind} />
          <Meta row={row} readOnly={readOnly} />
          <Editor key={row.id} pageId={row.id} workspaceId={ws} userId={userId} userName={ctx.name} readOnly={readOnly} />
        </div>
      )}
      {side === 'share' && (
        <SharePanel pageId={row.id} userId={userId} canEdit={!viewer} onClose={() => setSide('none')} />
      )}
      {side === 'comments' && <Comments pageId={row.id} ctx={ctx} onClose={() => setSide('none')} />}
    </>
  );
}

/** Rechte Spalte im Protokoll: Aufgaben und Beschlüsse, Klick springt zur Zeile. */
function ProtoSide({ lines }: { lines: LineInfo[] }) {
  const jump = (id: string) => {
    const el = document.querySelector(`[data-lid="${id}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.classList.add('pr-flash');
    setTimeout(() => el?.classList.remove('pr-flash'), 1200);
  };
  const tasks = lines.filter((l) => l.kind === 'task' && l.text.trim());
  const dec = lines.filter((l) => l.kind === 'decision' && l.text.trim());
  return (
    <aside className="pr-side">
      <div>
        <h2>Aufgaben aus dem Protokoll</h2>
        {tasks.map((l) => (
          <button key={l.id} className="pr-item" onClick={() => jump(l.id)}>
            <span
              style={{
                color: l.done ? 'var(--faint)' : 'var(--ink)',
                marginTop: 2
              }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="4" y="4" width="16" height="16" rx="4" />
                {l.done && <path d="M8.5 12.2l2.4 2.4 4.6-5" />}
              </svg>
            </span>
            <span
              style={{
                textDecoration: l.done ? 'line-through' : undefined,
                color: l.done ? 'var(--faint)' : undefined
              }}
            >
              {l.text}
            </span>
          </button>
        ))}
        {!tasks.length && <p className="pr-empty">Beginn eine Zeile mit „[]“, dann landet sie hier und im Eingang.</p>}
      </div>
      <div>
        <h2>Beschlüsse</h2>
        {dec.map((l) => (
          <button key={l.id} className="pr-item" onClick={() => jump(l.id)}>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              style={{ marginTop: 5, flex: 'none' }}
            >
              <path d="M12 3l9 9-9 9-9-9z" />
            </svg>
            <span style={{ fontWeight: 500 }}>{l.text}</span>
          </button>
        ))}
        {!dec.length && <p className="pr-empty">Beginn eine Zeile mit „!“, um einen Beschluss festzuhalten.</p>}
      </div>
    </aside>
  );
}

function Hdr({
  crumb,
  backHref = href.start(),
  sync,
  right
}: {
  crumb: React.ReactNode;
  backHref?: string;
  sync: ReturnType<typeof useSyncStatus>;
  right?: React.ReactNode;
}) {
  return (
    <header className="pg-hdr">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <a
          className="btn icon"
          href={backHref}
          aria-label="Zurück"
          title="Zurück (Alt ←)"
          style={{ width: 40, height: 40 }}
        >
          <IcBack size={16} />
        </a>
        {crumb}
        <span className={`save${sync.kind === 'off' ? ' off' : ''}`} title={sync.label}>
          {sync.kind === 'off' ? <IcCloudOff /> : sync.kind === 'sync' ? <IcSync /> : <IcDone size={13} />}
          {sync.label}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{right}</div>
    </header>
  );
}

/** Titel direkt in der Überschrift bearbeiten. Enter springt in den Text. */
function Title({ id, title, readOnly, kind }: { id: string; title: string; readOnly: boolean; kind: PageKind }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const editing = useRef(false);

  useEffect(() => {
    if (ref.current && !editing.current && ref.current.textContent !== title) ref.current.textContent = title;
  }, [title]);

  // Neue, leere Seite: gleich im Titel loslegen
  useEffect(() => {
    if (!readOnly && (title === 'Neues Dokument' || title === 'Neues Protokoll') && ref.current) {
      ref.current.focus();
      const r = document.createRange();
      r.selectNodeContents(ref.current);
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const commit = () => {
    editing.current = false;
    const t = (ref.current?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t !== title) renamePage(id, t);
  };

  return (
    <h1
      ref={ref}
      className="title"
      contentEditable={!readOnly}
      suppressContentEditableWarning
      data-ph={kind === 'proto' ? 'Titel der Besprechung' : 'Titel'}
      spellCheck
      onFocus={() => (editing.current = true)}
      onBlur={commit}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          ref.current?.blur();
          (document.querySelector('.kbody') as HTMLElement | null)?.focus();
        }
        if (e.key === 'Escape') ref.current?.blur();
      }}
    />
  );
}

function Meta({ row, readOnly }: { row: Row; readOnly: boolean }) {
  const d = row.deadline ? due(row.deadline) : null;
  const dateRef = useRef<HTMLInputElement>(null);
  return (
    <div className="meta">
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <KindIcon kind={row.kind} size={15} /> {row.kind === 'proto' ? 'Protokoll' : 'Dokument'}
      </span>
      <span>· bearbeitet {ago(row.updated_at)}</span>
      {row.from_page_id && row.from_kind && (
        <a className="pill" href={href.page(row.from_kind, row.from_page_id)} title="Zur Quelle">
          <KindIcon kind={row.from_kind} size={13} /> aus {row.from_title || 'Ohne Titel'}
        </a>
      )}
      <span style={{ position: 'relative', display: 'inline-flex' }}>
        <button
          className="pill"
          style={{
            border: 0,
            cursor: readOnly ? 'default' : 'pointer',
            ...(d?.late && !row.deadline_done ? { background: 'var(--danger-bg)', color: 'var(--danger)' } : {}),
            ...(row.deadline_done ? { textDecoration: 'line-through', color: 'var(--faint)' } : {})
          }}
          disabled={readOnly}
          onClick={() => dateRef.current?.showPicker?.()}
          title="Frist setzen"
        >
          <IcClock size={13} /> {d ? `Frist ${d.text}` : 'Frist setzen'}
        </button>
        <input
          ref={dateRef}
          type="date"
          value={row.deadline ?? ''}
          onChange={(e) => setDeadline(row.id, e.target.value || null, false)}
          tabIndex={-1}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0,
            pointerEvents: 'none'
          }}
        />
      </span>
      {row.deadline && !readOnly && (
        <button
          className="btn"
          style={{ height: 26, fontSize: 13 }}
          onClick={() => setDeadline(row.id, row.deadline, !row.deadline_done)}
        >
          {row.deadline_done ? 'Wieder offen' : 'Erledigt'}
        </button>
      )}
    </div>
  );
}

function Actions({
  row,
  folders,
  lines,
  ctx,
  viewer,
  side,
  setSide
}: {
  row: Row;
  folders: FolderRow[];
  lines: LineInfo[];
  ctx: Ctx;
  viewer: boolean;
  side: 'none' | 'share' | 'comments';
  setSide: (s: 'none' | 'share' | 'comments') => void;
}) {
  const { userId } = ctx;
  const comments = useWatch<{ n: number }>(
    'SELECT count(*) AS n FROM comments WHERE page_id = ? AND resolved_at IS NULL',
    [row.id]
  );
  const menu = usePop();
  const move = usePop();
  const dur = useDuration(row.created_at, row.ended_at);
  const [busy, setBusy] = useState(false);
  if (row.trash_at) return null;
  return (
    <>
      {row.kind === 'proto' && (
        <span className="pr-clock" title={row.ended_at ? 'Dauer der Besprechung' : 'Laufzeit der Besprechung'}>
          <IcClock size={14} /> {dur} h
        </span>
      )}
      {row.kind === 'proto' && !viewer && (
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const id = await protoToDoc({
                lines,
                title: row.title,
                protoId: row.id,
                folderId: row.folder_id,
                workspaceId: row.workspace_id,
                userId
              });
              go(href.page('doc', id));
              toast('Dokument aus dem Protokoll angelegt.');
            } finally {
              setBusy(false);
            }
          }}
        >
          Als Dokument ausarbeiten
        </button>
      )}
      {row.kind === 'proto' && !row.ended_at && !viewer && (
        <button
          className="btn"
          onClick={() => {
            endMeeting(row.id);
            toast('Besprechung beendet. Das Protokoll ist jetzt nur noch lesbar.');
          }}
        >
          Besprechung beenden
        </button>
      )}
      <button
        className="btn"
        aria-pressed={side === 'comments'}
        onClick={() => setSide(side === 'comments' ? 'none' : 'comments')}
        title="Kommentare"
      >
        <IcComment /> {comments[0]?.n ? comments[0].n : ''}
      </button>
      <button
        className="btn"
        aria-pressed={side === 'share'}
        onClick={() => setSide(side === 'share' ? 'none' : 'share')}
        title="Teilen"
      >
        <IcLink /> Teilen
      </button>
      <button
        className="btn icon"
        onClick={() => window.print()}
        title="Drucken / als PDF speichern (Strg P)"
        aria-label="Drucken oder als PDF speichern"
      >
        <IcPrint />
      </button>
      {!viewer && (
        <>
          <div style={{ position: 'relative' }}>
            <button className="btn" onClick={move.toggle} aria-haspopup="menu" title="In Ordner verschieben">
              <IcFolder /> {row.folder ?? 'Kein Ordner'}
            </button>
            <Pop state={move} label="Ordner" style={{ right: 0, top: 'calc(100% + 6px)', minWidth: 220 }}>
              <button
                className="item"
                onClick={() => (move.close(), movePage(row.id, null, ctx.workspaceId))}
                aria-checked={!row.folder_id}
                role="menuitemradio"
              >
                Kein Ordner {!row.folder_id && <IcDone />}
              </button>
              {folders.map((f) => (
                <button
                  key={f.id}
                  className="item"
                  role="menuitemradio"
                  aria-checked={row.folder_id === f.id}
                  onClick={() => (move.close(), movePage(row.id, f.id, ctx.workspaceId))}
                >
                  <IcFolder /> {f.name || 'Ohne Namen'}
                  {f.team && <span style={{ fontSize: 12, color: 'var(--faint)' }}>{f.team}</span>}
                  {row.folder_id === f.id && <IcDone />}
                </button>
              ))}
            </Pop>
          </div>
          <div style={{ position: 'relative' }}>
            <button className="btn icon" onClick={menu.toggle} aria-label="Weitere Aktionen" aria-haspopup="menu">
              <IcMore />
            </button>
            <Pop state={menu} label="Seite" style={{ right: 0, top: 'calc(100% + 6px)', minWidth: 220 }}>
              <button
                className="item danger"
                onClick={async () => {
                  menu.close();
                  await trashPage(row.id);
                  go(row.folder_id ? href.folder(row.folder_id) : href.start());
                  toast(`„${row.title || 'Ohne Titel'}“ liegt im Papierkorb.`, {
                    label: 'Rückgängig',
                    run: () => restorePage(row.id)
                  });
                }}
              >
                <IcTrash /> In den Papierkorb
              </button>
            </Pop>
          </div>
        </>
      )}
    </>
  );
}
