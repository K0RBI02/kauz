import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db } from './lib/db';
import { startIndexer } from './lib/indexer';
import { configMissing, signOut, startAuthSync } from './lib/sync';
import {
  createNote,
  deleteNote,
  ensureWorkspace,
  renameNote,
  search,
  type SearchHit
} from './lib/notes';
import { Login } from './components/Login';
import { Editor } from './components/Editor';
import { DebugPanel } from './components/DebugPanel';

type NoteRow = { id: string; title: string; updated_at: string };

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
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);

  useEffect(() => {
    ensureWorkspace(userId)
      .then((ws) => {
        startIndexer();
        setWorkspaceId(ws);
      })
      .catch((e) => setWsError(String(e)));
  }, [userId]);

  useEffect(() => {
    if (!workspaceId) return;
    const abort = new AbortController();
    db.watch(
      'SELECT id, title, updated_at FROM notes WHERE workspace_id = ? ORDER BY updated_at DESC',
      [workspaceId],
      { onResult: (r) => setNotes((r.rows?._array ?? []) as NoteRow[]) },
      { signal: abort.signal }
    );
    return () => abort.abort();
  }, [workspaceId]);

  // Suche neu ausführen, wenn sich Eingabe oder Notizen ändern
  useEffect(() => {
    let alive = true;
    search(query)
      .then((h) => alive && setHits(h))
      .catch((e) => alive && setHits([{ id: '', title: 'Suchfehler', snippet: String(e) }]));
    return () => {
      alive = false;
    };
  }, [query, notes]);

  const currentNote = notes.find((n) => n.id === current) ?? null;

  if (wsError) return <p>Workspace-Fehler: {wsError}</p>;
  if (!workspaceId) return <p>Warte auf ersten Sync … (Erst-Login braucht Internet)</p>;

  return (
    <div>
      <p>
        Angemeldet als {email} <button onClick={() => signOut()}>Abmelden</button>
      </p>

      <table width="100%" cellPadding={4}>
        <tbody>
          <tr>
            <td valign="top" width="260">
              <button onClick={async () => setCurrent(await createNote(workspaceId, userId))}>
                + Neue Notiz
              </button>
              <p>
                <input
                  type="search"
                  placeholder="Suchen …"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </p>
              {query ? (
                <ul>
                  {hits.map((h) => (
                    <li key={h.id}>
                      <a href="#" onClick={(e) => (e.preventDefault(), setCurrent(h.id))}>
                        {h.title || '(ohne Titel)'}
                      </a>
                      <br />
                      <small>{h.snippet}</small>
                    </li>
                  ))}
                  {!hits.length && <li>Keine Treffer</li>}
                </ul>
              ) : (
                <ul>
                  {notes.map((n) => (
                    <li key={n.id}>
                      <a href="#" onClick={(e) => (e.preventDefault(), setCurrent(n.id))}>
                        {n.id === current ? <b>{n.title || '(ohne Titel)'}</b> : n.title || '(ohne Titel)'}
                      </a>
                    </li>
                  ))}
                  {!notes.length && <li>Noch keine Notizen</li>}
                </ul>
              )}
            </td>
            <td valign="top">
              {currentNote ? (
                <>
                  <p>
                    <input
                      key={currentNote.id}
                      size={40}
                      defaultValue={currentNote.title}
                      onBlur={(e) => e.target.value !== currentNote.title && renameNote(currentNote.id, e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    />{' '}
                    <button
                      onClick={async () => {
                        if (!confirm(`„${currentNote.title}“ löschen?`)) return;
                        await deleteNote(currentNote.id);
                        setCurrent(null);
                      }}
                    >
                      Löschen
                    </button>
                  </p>
                  <Editor key={currentNote.id} noteId={currentNote.id} workspaceId={workspaceId} userId={userId} />
                </>
              ) : (
                <p>Notiz auswählen oder anlegen.</p>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      <DebugPanel userId={userId} workspaceId={workspaceId} noteId={current} />
    </div>
  );
}
