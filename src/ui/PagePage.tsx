import { useCallback, useEffect, useRef, useState } from 'react';
import { Wordmark } from '../components/Wordmark';
import { ownsPage } from '../lib/groups';
import { usePresencePage } from '../lib/presence';
import { DocPeers } from './presenceUi';
import type { Editor as TEditor } from '@tiptap/react';
import { Editor } from '../components/Editor';
import { ProtoEditor, protoToDoc, type LineInfo, type Member, type ProtoApi } from '../editor/proto';
import { Dictate } from '../editor/Dictate';
import { blocksOf, blockText, domOf } from '../editor/commentAnchor';
import { addComment, endMeeting, MAY_FILE, MY_ROLE, resolveComment, renamePage, reopenMeeting, restorePage, type PageKind } from '../lib/pages';
import { IcBack, IcCloudOff, IcDone, IcSync, IcTrash } from './icons';
import { go, href, toast, ts, useScrollLine, useSyncStatus, useWatch } from './hooks';
import type { Ctx } from './platform';
import { SearchModal } from './SearchModal';
import { Clock, Dabei, protoDateLine, ProtoSummary, assigneeName, useProtoPause } from './ProtoChrome';
import { AGENT, AGENT_HERE } from '../lib/agent';
import { initial, tone } from './people';
import { useKnownPeople } from './protoPeople';
import type * as Y from 'yjs';
import {
  AgentChip,
  AuthorsChip,
  CommentLayer,
  CreatedChip,
  DeadlineChip,
  Dock,
  FolderCrumb,
  ModeMenu,
  Outline,
  ProtoDock,
  SaveState,
  ShareMenu,
  type Mode
} from './DocChrome';

type Row = {
  id: string;
  workspace_id: string;
  ws_kind: string | null;
  agent: number | null;
  company: string | null;
  my_role: string | null;
  may_file: number;
  kind: PageKind;
  title: string;
  owner_id: string;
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

export function PagePage({ id, ctx }: { id: string; ctx: Ctx }) {
  const { userId } = ctx;
  useScrollLine();
  usePresencePage(id);
  const [row] = useWatch<Row>(
    `SELECT p.id, p.workspace_id, w.kind AS ws_kind, w.company_id AS company, ${AGENT_HERE} AS agent,
            ${MY_ROLE} AS my_role, ${MAY_FILE} AS may_file,
            p.kind, p.title, p.owner_id, p.folder_id, f.name AS folder, p.from_page_id,
            s.title AS from_title, s.kind AS from_kind,
            p.deadline, p.deadline_done, p.ended_at, p.trash_at, p.created_at, p.updated_at
     FROM pages p
     LEFT JOIN folders f ON f.id = p.folder_id
     LEFT JOIN pages s ON s.id = p.from_page_id
     LEFT JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.id = ?`,
    [userId, userId, userId, id]
  );
  const members = useWatch<Member>(
    `SELECT m.user_id, m.name, m.email FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ?
     UNION SELECT pm.user_id, pm.name, pm.email FROM page_members pm WHERE pm.page_id = ?`,
    [id, id]
  );
  const withAgent = row?.agent ? [...members, AGENT] : members;
  const known = useKnownPeople(userId);
  const everyone = [...members, AGENT, ...known.filter((k) => !members.some((m) => m.user_id === k.user_id))];
  const sync = useSyncStatus();
  const [loaded, setLoaded] = useState(false);
  const [lines, setLines] = useState<LineInfo[]>([]);
  const protoApi = useRef<ProtoApi | null>(null);
  const [mode, setMode] = useState<Mode>('edit');
  const [editor, setEditor] = useState<TEditor | null>(null);
  const onReady = useCallback((e: TEditor | null) => setEditor(e), []);
  const [searchOn, setSearchOn] = useState(false);
  const [compose, setCompose] = useState<string | null>(null);
  const [protoDoc, setProtoDoc] = useState<Y.Doc | null>(null);
  const onProtoDoc = useCallback((d: Y.Doc | null) => setProtoDoc(d), []);
  const pause = useProtoPause(protoDoc);

  // Strg K: Suche über der Seite
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOn(true);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  useEffect(() => setMode('edit'), [id]);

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

  // viewer = kann kommentieren, reader = kann nur lesen (einzeln geteilte Seiten)
  const reader = row.my_role === 'reader';
  const isOwner = ownsPage({ company: row.company, kind: row.ws_kind, role: row.my_role }, row.owner_id, userId);
  const viewer = row.my_role === 'viewer' || reader;
  const readOnly = !!row.trash_at || !!row.ended_at || viewer;
  const ws = row.workspace_id;
  const back = row.folder_id ? href.folder(row.folder_id) : href.start();

  const reopen = (ended: number) => {
    pause.skip(ended);
    reopenMeeting(row.id);
  };
  const banners = (
    <>
      {row.trash_at && (
        <div className="banner">
          <IcTrash /> Diese Seite liegt im Papierkorb und ist nur lesbar.
          {!!row.may_file && (
            <button className="btn fill" style={{ marginLeft: 'auto' }} onClick={() => restorePage(row.id)}>
              Wiederherstellen
            </button>
          )}
        </div>
      )}
      {viewer && !row.trash_at && row.kind !== 'doc' && (
        <div className="banner">{reader ? 'Du kannst diese Seite nur lesen.' : 'Du kannst diese Seite lesen und kommentieren, aber nicht bearbeiten.'}</div>
      )}
    </>
  );

  if (row.kind === 'doc') {
    const canEdit = !readOnly;
    const effMode: Mode = reader ? 'read' : canEdit ? mode : mode === 'edit' ? 'comment' : mode;
    const ownerName = members.find((m) => m.user_id === row.owner_id)?.name;
    const startComment = () => {
      if (!editor) return;
      // Typing in a table does not move the selection of the editor
      const field = document.activeElement?.closest('.kbody > *');
      const blocks = blocksOf(editor);
      const block = blocks.find((b) => field && domOf(editor, b) === field) ?? blocks[editor.state.selection.$from.index(0)];
      if (block && blockText(editor, block)) setCompose(block.id);
      else toast('Klick erst in einen Absatz, dann auf „Kommentieren“.');
    };
    return (
      <>
        <header className="khdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <a className="kb khome" href={back} aria-label="Zurück" title="Zurück (Alt ←)">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </a>
            <span className="kcrumb">
              <FolderCrumb page={row} ctx={ctx} canEdit={canEdit && !!row.may_file} />
              <span aria-hidden="true">/</span>
              <span className="kcrumb-t">{row.title || 'Ohne Titel'}</span>
            </span>
            <SaveState />
            {/* statt eines Hinweistexts über dem Titel: kleiner Hinweis in der Kopfzeile */}
            {viewer && !row.trash_at && (
              <span className="kro-chip" title={reader ? 'Du kannst diese Seite nur lesen.' : 'Du kannst diese Seite lesen und kommentieren, aber nicht bearbeiten.'}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                {reader ? 'Nur lesen' : 'Nur kommentieren'}
              </span>
            )}
          </div>
          {!row.trash_at && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <DocPeers pageId={id} />
              {!reader && <ModeMenu mode={effMode} setMode={setMode} canEdit={canEdit} />}
              {!reader && <ShareMenu page={row} ctx={ctx} isOwner={isOwner} ownerName={ownerName} />}
            </div>
          )}
        </header>
        <div className="kpage">
          <article
            className={`kart${effMode === 'comment' ? ' kcm-mode' : ''}`}
            onClick={(e) => {
              if (effMode !== 'comment' || !editor) return;
              const t = (e.target as HTMLElement).closest('.kbody > *');
              const block = blocksOf(editor).find((b) => domOf(editor, b) === t);
              if (block && blockText(editor, block)) setCompose(block.id);
            }}
          >
            {effMode !== 'read' && (
              <CommentLayer
                editor={editor}
                pageId={row.id}
                ctx={ctx}
                compose={compose}
                setCompose={setCompose}
                onAdd={(body, a) => addComment(row.id, userId, ctx.name, body, a)}
                onResolve={(cid) => resolveComment(cid, true)}
                people={withAgent}
              />
            )}
            <Outline
              editor={editor}
              source={row.from_page_id && row.from_kind === 'proto' ? { href: href.page('proto', row.from_page_id), title: row.from_title || 'Protokoll' } : null}
            />
            <div className="kcol">
              {banners}
              <Title key={row.id} id={row.id} title={row.title} readOnly={readOnly || effMode !== 'edit'} kind={row.kind} />
              <div className="kmeta">
                <CreatedChip id={row.id} created={row.created_at} isOwner={isOwner && canEdit} />
                <AuthorsChip pageId={row.id} ownerId={row.owner_id} ctx={ctx} />
                <AgentChip page={row} userId={userId} canEdit={canEdit} />
                <DeadlineChip id={row.id} deadline={row.deadline} done={!!row.deadline_done} canEdit={canEdit && effMode === 'edit'} />
              </div>
              <div className="kdocbody">
                <Editor
                  key={row.id}
                  pageId={row.id}
                  workspaceId={ws}
                  userId={userId}
                  userName={ctx.name}
                  readOnly={readOnly || effMode !== 'edit'}
                  onReady={onReady}
                  people={withAgent}
                />
              </div>
              <PrintEnd />
            </div>
          </article>
        </div>
        {!row.trash_at && <Dock editor={editor} mode={effMode} pageId={row.id} ctx={ctx} onComment={startComment} onSearch={() => setSearchOn(true)} />}
        {searchOn && <SearchModal onClose={() => setSearchOn(false)} userId={userId} workspaceId={ctx.workspaceId} current={row} />}
      </>
    );
  }

  // Protokoll
  const startDoc = async () => {
    const nid = await protoToDoc({
      lines,
      members: withAgent,
      title: row.title,
      protoId: row.id,
      // With a share of just this page the document goes into the private area
      folderId: row.may_file ? row.folder_id : null,
      workspaceId: row.may_file ? row.workspace_id : ctx.workspaceId,
      userId
    });
    go(href.page('doc', nid));
    toast('Dokument aus dem Protokoll angelegt.');
  };
  return (
    <>
      <header className="khdr pr-hdr">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <a className="kb khome" href={back} aria-label="Zurück" title="Zurück (Alt ←)">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </a>
          <span className="kcrumb" style={{ fontSize: 14, gap: 6 }}>
            <FolderCrumb page={row} ctx={ctx} canEdit={!row.trash_at && !!row.may_file} />
            <span aria-hidden="true" style={{ color: '#B5B1AB' }}>
              /
            </span>
            <span className="kcrumb-t" style={{ padding: 0, fontSize: 14 }}>
              {(row.title || 'Protokoll').length > 40 ? row.title.slice(0, 39) + '…' : row.title || 'Protokoll'}
            </span>
          </span>
          <SaveState />
        </div>
        {!row.trash_at && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <DocPeers pageId={row.id} />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
              <Clock start={row.created_at} end={row.ended_at} pause={pause} />
              {!row.ended_at && !viewer && (
                <button
                  className="kb pr-tbtn"
                  aria-label={pause.pausedAt ? 'Uhr weiterlaufen lassen' : 'Uhr anhalten'}
                  title={pause.pausedAt ? 'Uhr weiterlaufen lassen' : 'Uhr anhalten'}
                  onClick={() => (pause.pausedAt ? pause.resume() : pause.pause())}
                >
                  {pause.pausedAt ? (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" />
                    </svg>
                  ) : (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="5" y="4" width="5" height="16" rx="1.5" />
                      <rect x="14" y="4" width="5" height="16" rx="1.5" />
                    </svg>
                  )}
                </button>
              )}
              {!row.ended_at && !viewer && (
                <button
                  className="kb pr-tbtn"
                  aria-label="Besprechung beenden"
                  title="Besprechung beenden"
                  onClick={() => {
                    const ended = Date.now();
                    endMeeting(row.id);
                    toast('Besprechung beendet.', { label: 'Rückgängig', run: () => reopen(ended) });
                  }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="5" y="5" width="14" height="14" rx="2" />
                  </svg>
                </button>
              )}
              {row.ended_at && !viewer && (
                <button className="kb pr-again" onClick={() => reopen(ts(row.ended_at))}>
                  Wieder öffnen
                </button>
              )}
            </span>
            {!viewer && (
              <>
                <span aria-hidden="true" style={{ width: 1, height: 22, background: '#DBDAD5' }} />
                <button className="kb pr-todoc" onClick={startDoc}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 3h8l4 4v14H6z" />
                    <path d="M14 3v4h4M12 11v6M9 14h6" />
                  </svg>
                  Als Dokument ausarbeiten
                </button>
              </>
            )}
            {/* Teilen und Export wie im Dokument (gleiche Komponente) */}
            {!viewer && !row.trash_at && (
              <ShareMenu page={row} ctx={ctx} isOwner={isOwner} ownerName={members.find((m) => m.user_id === row.owner_id)?.name} />
            )}
          </div>
        )}
      </header>
      <main className="pr-main">
        <section style={{ minWidth: 0 }}>
          {banners}
          <p className="pr-date">Protokoll · {protoDateLine(row.created_at, row.ended_at)}</p>
          <Title key={row.id} id={row.id} title={row.title} readOnly={readOnly} kind={row.kind} />
          <Dabei
            ydoc={protoDoc}
            pageId={row.id}
            members={members}
            ownerId={row.owner_id}
            meId={userId}
            meName={ctx.name}
            readOnly={!!row.trash_at || viewer}
            mayShare={isOwner}
          />
          <div className="pr-agent">
            <AgentChip page={row} userId={userId} canEdit={!readOnly} />
          </div>
          <div style={{ marginTop: 18 }}>
            <ProtoEditor
              key={row.id}
              pageId={row.id}
              workspaceId={ws}
              userId={userId}
              userName={ctx.name}
              readOnly={readOnly}
              onLines={setLines}
              members={withAgent}
              editorRef={protoApi}
              onDoc={onProtoDoc}
              startWriting
            />
          </div>
          <ProtoSummary className="print-only" lines={lines} nameOf={(id) => assigneeName(id, everyone, userId)} />
        </section>
        <ProtoSide lines={lines} members={everyone} meId={userId} />
      </main>
      {!row.trash_at && (
        <ProtoDock
          readOnly={readOnly}
          onMark={(kind) => protoApi.current?.mark(kind)}
          dictate={<Dictate dock pageId={id} userId={userId} editorRef={protoApi} />}
          onSearch={() => setSearchOn(true)}
        />
      )}
      {searchOn && <SearchModal onClose={() => setSearchOn(false)} userId={userId} workspaceId={ctx.workspaceId} current={row} />}
    </>
  );
}

/** Rechte Spalte im Protokoll: Aufgaben und Beschlüsse, Klick springt zur Zeile. */
function ProtoSide({ lines, members, meId }: { lines: LineInfo[]; members: Member[]; meId: string }) {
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
        {tasks.map((l) => {
          const a = l.assignee || '';
          const m = a ? members.find((x) => x.user_id === a) ?? { user_id: a, name: assigneeName(a, members, meId), email: '' } : undefined;
          const nm = m ? (m.user_id === meId ? 'Du' : assigneeName(a, members, meId)) : 'Ohne Person';
          const t = m ? (a === 'alle' ? { bg: '#E0DFDA', fg: '#3F3C39' } : tone(m.user_id, meId)) : { bg: '#E2E1DC', fg: '#716D67' };
          return (
            <button key={l.id} className="pr-item" onClick={() => jump(l.id)}>
              <span className="pr-item-av" style={{ background: t.bg, color: t.fg }}>
                {m ? (a === 'alle' ? '@' : initial(m.name || m.email)) : '?'}
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 14, lineHeight: 1.4, textDecoration: l.done ? 'line-through' : undefined, color: l.done ? '#716D67' : undefined }}>
                  {l.text}
                </span>
                <span style={{ fontSize: 12, color: '#6B6863' }}>{nm}</span>
              </span>
            </button>
          );
        })}
        {!tasks.length && <p className="pr-empty">Schreib „@Name …“ in eine Zeile, dann landet sie hier und im Eingang der Person.</p>}
      </div>
      <div>
        <h2>Beschlüsse</h2>
        {dec.map((l) => (
          <button key={l.id} className="pr-item" onClick={() => jump(l.id)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ marginTop: 5, flex: 'none' }}>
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
        <span className={`save${sync.kind === 'off' || sync.kind === 'err' ? ' off' : ''}`} title={sync.label}>
          {sync.kind === 'off' || sync.kind === 'err' ? <IcCloudOff /> : sync.kind === 'sync' ? <IcSync /> : <IcDone size={13} />}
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
  const saved = useRef(title);
  saved.current = title;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (ref.current && !editing.current && ref.current.textContent !== title) ref.current.textContent = title;
  }, [title]);

  // Neue, leere Seite: gleich im Titel loslegen
  useEffect(() => {
    if (!readOnly && title === 'Neues Dokument' && ref.current) {
      ref.current.focus();
      const r = document.createRange();
      r.selectNodeContents(ref.current);
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const save = () => {
    clearTimeout(timer.current);
    if (!ref.current) return;
    const t = (ref.current.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t !== saved.current) renamePage(id, t);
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
      onInput={() => {
        clearTimeout(timer.current);
        timer.current = setTimeout(save, 800);
      }}
      onBlur={() => {
        editing.current = false;
        save();
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          ref.current?.blur();
          (document.querySelector('.kbody, .pr-lines') as HTMLElement | null)?.focus();
        }
        if (e.key === 'Escape') ref.current?.blur();
      }}
    />
  );
}


/** Linux (WebKitGTK) kann keine Fußzeile im Seitenrand drucken: dort steht das Logo am Ende. */
function PrintEnd() {
  return (
    <div className="print-only print-end" aria-hidden="true">
      <Wordmark className="wordmark" />
    </div>
  );
}
