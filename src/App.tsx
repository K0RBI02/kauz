import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { startIndexer } from './lib/indexer';
import { configMissing, startAuthSync } from './lib/sync';
import { emptyTrash, ensureWorkspace } from './lib/pages';
import { Login } from './components/Login';
import { DebugPanel } from './components/DebugPanel';
import { StartPage } from './ui/StartPage';
import { PagePage } from './ui/PagePage';
import { Toaster, useRoute } from './ui/hooks';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => startAuthSync(setSession), []);

  if (configMissing)
    return <Center>.env fehlt – siehe README (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_POWERSYNC_URL).</Center>;
  if (session === undefined) return <Center>Starte …</Center>;
  if (!session) return <Login />;
  return <Main userId={session.user.id} email={session.user.email ?? ''} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="login" style={{ color: 'var(--mute-2)' }}>{children}</div>;
}

function Main({ userId, email }: { userId: string; email: string }) {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [wsError, setWsError] = useState('');
  const [debug, setDebug] = useState(false);
  const route = useRoute();

  useEffect(() => {
    ensureWorkspace(userId)
      .then((ws) => {
        startIndexer();
        setWorkspaceId(ws);
        // Papierkorb räumt sich nach 30 Tagen selbst auf
        emptyTrash(ws, 30).catch((e) => console.warn('Papierkorb aufräumen', e));
      })
      .catch((e) => setWsError(String(e)));
  }, [userId]);

  // Strg+Shift+D: Sync-Details
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setDebug((d) => !d);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  if (wsError) return <Center>Workspace-Fehler: {wsError}</Center>;
  if (!workspaceId) return <Center>Warte auf den ersten Abgleich … (beim ersten Anmelden braucht es Internet)</Center>;

  const pageId = route.name === 'page' ? route.id : null;
  return (
    <>
      {route.name === 'page' ? (
        <PagePage key={route.id} id={route.id} userId={userId} workspaceId={workspaceId} />
      ) : (
        <StartPage route={route} ctx={{ userId, email, workspaceId, onDebug: () => setDebug(true) }} />
      )}
      {debug && (
        <div className="debug">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <b>Sync-Details</b>
            <button className="btn" style={{ height: 28 }} onClick={() => setDebug(false)}>
              Schließen
            </button>
          </div>
          <DebugPanel userId={userId} workspaceId={workspaceId} pageId={pageId} />
        </div>
      )}
      <Toaster />
    </>
  );
}
