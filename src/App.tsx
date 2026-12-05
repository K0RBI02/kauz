import { useEffect, useState } from 'react';
import { listenDeepLinks } from './lib/deeplink';
import type { Session } from '@supabase/supabase-js';
import { startIndexer } from './lib/indexer';
import { configMissing, startAuthSync, type Gate } from './lib/sync';
import { emptyTrash, ensureWorkspace } from './lib/pages';
import { Login } from './components/Login';
import { CodeScreen } from './components/CodeScreen';
import { DebugPanel } from './components/DebugPanel';
import { Shortcuts } from './components/Shortcuts';
import { StartPage } from './ui/StartPage';
import { PagePage } from './ui/PagePage';
import { SettingsPage } from './ui/SettingsPage';
import { MobileApp } from './mobile/MobileApp';
import { go, Toaster, useRoute, useWatch } from './ui/hooks';
import { isMobile } from './ui/platform';
import { getCfg } from './ui/cfg';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [gate, setGate] = useState<Gate>('checking');

  useEffect(
    () =>
      startAuthSync((s, g) => {
        setSession(s);
        setGate(g);
      }),
    []
  );

  // fude://…-Links: die Route wird gesetzt, sobald angemeldet ist, öffnet sie die Seite
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listenDeepLinks().then((f) => (gone ? f() : (off = f)));
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  if (configMissing)
    return <Center>.env fehlt – siehe README (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_POWERSYNC_URL).</Center>;
  if (session === undefined) return <Center>Starte …</Center>;
  if (!session) return <Login />;
  if (gate === 'checking') return <Center>Melde an …</Center>;
  if (gate === 'code') return <CodeScreen session={session} onOk={() => setGate('ok')} />;
  return <Main userId={session.user.id} email={session.user.email ?? ''} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="login" style={{ color: 'var(--mute-2)' }}>
      {children}
    </div>
  );
}

function Main({ userId, email }: { userId: string; email: string }) {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [wsError, setWsError] = useState('');
  const [debug, setDebug] = useState(false);
  const route = useRoute();
  const [profile] = useWatch<{ name: string }>('SELECT name FROM profiles WHERE id = ?', [userId]);
  const name = profile?.name || email.split('@')[0] || '';

  useEffect(() => {
    ensureWorkspace(userId)
      .then((ws) => {
        startIndexer();
        setWorkspaceId(ws);
        // Papierkorb räumt sich nach 30 Tagen selbst auf
        if (getCfg().autoTrash) emptyTrash(30).catch((e) => console.warn('Papierkorb aufräumen', e));
      })
      .catch((e) => setWsError(String(e)));
  }, [userId]);

  // Strg+Shift+D: Sync-Details · Strg+, Einstellungen
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setDebug((d) => !d);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        go('#/settings');
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  if (wsError) return <Center>Workspace-Fehler: {wsError}</Center>;
  if (!workspaceId) return <Center>Warte auf den ersten Abgleich … (beim ersten Anmelden braucht es Internet)</Center>;

  const ctx = { userId, email, name, workspaceId, onDebug: () => setDebug(true) };
  if (isMobile()) return <MobileApp ctx={ctx} />;

  const pageId = route.name === 'page' ? route.id : null;
  return (
    <>
      {route.name === 'page' ? (
        <PagePage key={route.id} id={route.id} ctx={ctx} />
      ) : route.name === 'settings' ? (
        <SettingsPage tab={route.tab} ctx={ctx} />
      ) : (
        <StartPage route={route} ctx={ctx} />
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
      <Shortcuts />
      <Toaster />
    </>
  );
}
