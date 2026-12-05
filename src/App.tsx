import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db } from './lib/db';
import { startIndexer } from './lib/indexer';
import { configMissing, signOut, startAuthSync } from './lib/sync';
import {
  createFolder,
  createPage,
  deleteFolder,
  endMeeting,
  ensureWorkspace,
  movePage,
  purgePage,
  renameFolder,
  renamePage,
  restorePage,
  search,
  setDeadline,
  trashPage,
  type PageKind,
  type SearchHit
} from './lib/pages';
import { Login } from './components/Login';
import { Editor } from './components/Editor';
import { DebugPanel } from './components/DebugPanel';

type PageRow = {
  id: string;
  kind: PageKind;
  title: string;
  folder_id: string | null;
  deadline: string | null;
  deadline_done: number;
  ended_at: string | null;
  trash_at: string | null;
  updated_at: string;
};
type FolderRow = { id: string; name: string; team: number; pos: number };

const KIND: Record<PageKind, string> = { doc: 'Dokument', proto: 'Protokoll' };

/** Live-Abfrage als React-State. */
function useWatch<T>(sql: string, params: unknown[], enabled = true): T[] {
  const [rows, setRows] = useState<T[]>([]);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    db.watch(sql, params, { onResult: (r) => setRows((r.rows?._array ?? []) as T[]) }, { signal: abort.signal });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, key, enabled]);
  return rows;
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => startAuthSync(setSession), []);

  if (configMissing) return <p>.env fehlt – siehe README (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_POWERSYNC_URL).</p>;
  if (session === undefined) return <p>Starte …</p>;
  if (!session) return <Login />;
  return <Main userId={session.user.id} email={session.user.email ?? ''} />;
}

function Main({ userId, email }: { userId: string; email: string }) {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [wsError, setWsError] = useState('');
  const [current, setCurrent] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [purgeArm, setPurgeArm] = useState<string | null>(null);

  useEffect(() => {
    ensureWorkspace(userId)
      .then((ws) => {
        startIndexer();
        setWorkspaceId(ws);
      })
      .catch((e) => setWsError(String(e)));
  }, [userId]);

  const ws = workspaceId ?? '';
  const pages = useWatch<PageRow>(
    `SELECT id, kind, title, folder_id, deadline, deadline_done, ended_at, trash_at, updated_at
     FROM pages WHERE workspace_id = ? ORDER BY updated_at DESC`,
    [ws],
    !!workspaceId
  );
  const folders = useWatch<FolderRow>(
    'SELECT id, name, team, pos FROM folders WHERE workspace_id = ? ORDER BY pos, name',
    [ws],
    !!workspaceId
  );

  // Suche neu ausführen, wenn sich Eingabe oder Seiten ändern
  useEffect(() => {
    let alive = true;
    search(query)
      .then((h) => alive && setHits(h))
      .catch((e) => alive && setHits([{ id: '', kind: 'doc', title: 'Suchfehler', snippet: String(e) }]));
    return () => {
      alive = false;
    };
  }, [query, pages]);

  if (wsError) return <p>Workspace-Fehler: {wsError}</p>;
  if (!workspaceId) return <p>Warte auf ersten Sync … (Erst-Login braucht Internet)</p>;

  const live = pages.filter((p) => !p.trash_at);
  const trash = pages.filter((p) => p.trash_at);
  const page = pages.find((p) => p.id === current) ?? null;

  const link = (p: { id: string; kind: PageKind; title: string }) => (
    <a href="#" onClick={(e) => (e.preventDefault(), setCurrent(p.id))}>
      {p.id === current ? <b>{p.title || '(ohne Titel)'}</b> : p.title || '(ohne Titel)'}
    </a>
  );
  const list = (rows: PageRow[]) => (
    <ul>
      {rows.map((p) => (
        <li key={p.id}>
          {link(p)} <small>{KIND[p.kind]}</small>
        </li>
      ))}
      {!rows.length && (
        <li>
          <small>leer</small>
        </li>
      )}
    </ul>
  );

  const newPage = async (kind: PageKind) => setCurrent(await createPage(workspaceId, userId, kind));

  return (
    <div>
      <p>
        Angemeldet als {email} <button onClick={() => signOut()}>Abmelden</button>
      </p>

      <table width="100%" cellPadding={4}>
        <tbody>
          <tr>
            <td valign="top" width="300">
              <button onClick={() => newPage('doc')}>+ Dokument</button>{' '}
              <button onClick={() => newPage('proto')}>+ Protokoll</button>
              <p>
                <input type="search" placeholder="Suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
              </p>
              {query ? (
                <ul>
                  {hits.map((h) => (
                    <li key={h.id}>
                      {link(h)} <small>{KIND[h.kind]}</small>
                      <br />
                      <small>{h.snippet}</small>
                    </li>
                  ))}
                  {!hits.length && <li>Keine Treffer</li>}
                </ul>
              ) : (
                <>
                  <h4>Zuletzt bearbeitet</h4>
                  {list(live.filter((p) => !p.folder_id).slice(0, 10))}
                  {folders.map((f) => (
                    <details key={f.id} open>
                      <summary>
                        {f.name} <small>{f.team ? 'Team' : 'privat'}</small>{' '}
                        <button
                          onClick={() => {
                            const n = prompt('Ordner umbenennen', f.name);
                            if (n) renameFolder(f.id, n);
                          }}
                        >
                          ✎
                        </button>{' '}
                        <button
                          onClick={() => confirm(`Ordner „${f.name}“ löschen? Die Seiten bleiben erhalten.`) && deleteFolder(f.id)}
                        >
                          ×
                        </button>
                      </summary>
                      {list(live.filter((p) => p.folder_id === f.id))}
                    </details>
                  ))}
                  <p>
                    <button
                      onClick={() => {
                        const n = prompt('Name des neuen Ordners');
                        if (n) createFolder(workspaceId, userId, n, confirm('Teamordner? (OK = Team, Abbrechen = privat)'));
                      }}
                    >
                      + Ordner
                    </button>
                  </p>
                  <details>
                    <summary>Papierkorb ({trash.length})</summary>
                    <ul>
                      {trash.map((p) => (
                        <li key={p.id}>
                          {p.title || '(ohne Titel)'} <button onClick={() => restorePage(p.id)}>Wiederherstellen</button>{' '}
                          {purgeArm === p.id ? (
                            <button
                              onClick={async () => {
                                setPurgeArm(null);
                                if (current === p.id) setCurrent(null);
                                await purgePage(p.id);
                              }}
                            >
                              Wirklich endgültig löschen
                            </button>
                          ) : (
                            <button onClick={() => setPurgeArm(p.id)}>Endgültig löschen</button>
                          )}
                        </li>
                      ))}
                      {!trash.length && (
                        <li>
                          <small>leer</small>
                        </li>
                      )}
                    </ul>
                  </details>
                </>
              )}
            </td>
            <td valign="top">
              {page ? (
                <>
                  <p>
                    <small>
                      {KIND[page.kind]} · <code>{page.id}</code>
                      {page.trash_at && ' · im Papierkorb'}
                      {page.ended_at && ' · Besprechung beendet'}
                    </small>
                  </p>
                  <p>
                    <input
                      key={page.id}
                      size={40}
                      defaultValue={page.title}
                      disabled={!!page.trash_at}
                      onBlur={(e) => e.target.value !== page.title && renamePage(page.id, e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    />{' '}
                    <select
                      value={page.folder_id ?? ''}
                      disabled={!!page.trash_at}
                      onChange={(e) => movePage(page.id, e.target.value || null)}
                    >
                      <option value="">Kein Ordner</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>{' '}
                    Frist{' '}
                    <input
                      type="date"
                      value={page.deadline ?? ''}
                      disabled={!!page.trash_at}
                      onChange={(e) => setDeadline(page.id, e.target.value || null, !!page.deadline_done)}
                    />{' '}
                    {page.deadline && (
                      <label>
                        <input
                          type="checkbox"
                          checked={!!page.deadline_done}
                          onChange={(e) => setDeadline(page.id, page.deadline, e.target.checked)}
                        />{' '}
                        erledigt
                      </label>
                    )}{' '}
                    {page.kind === 'proto' && !page.ended_at && !page.trash_at && (
                      <button onClick={() => confirm('Besprechung beenden? Danach ist das Protokoll nur noch lesbar.') && endMeeting(page.id)}>
                        Besprechung beenden
                      </button>
                    )}{' '}
                    {!page.trash_at && <button onClick={() => trashPage(page.id)}>In den Papierkorb</button>}
                  </p>
                  <Editor
                    key={page.id}
                    pageId={page.id}
                    workspaceId={workspaceId}
                    userId={userId}
                    readOnly={!!page.trash_at || !!page.ended_at}
                  />
                </>
              ) : (
                <p>Seite auswählen oder anlegen.</p>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      <DebugPanel userId={userId} workspaceId={workspaceId} pageId={current} />
    </div>
  );
}
