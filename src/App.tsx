import { useEffect, useState } from 'react';
import { listenDeepLinks } from './lib/deeplink';
import { listenSystem } from './lib/system';
import { Splash } from './components/Splash';
import { useNotifier } from './ui/notifier';
import { useTeamPresence } from './lib/presence';
import { useTeamIds } from './ui/presenceUi';
import type { Session } from '@supabase/supabase-js';
import { startIndexer } from './lib/indexer';
import { configMissing, connect, signOut, startAuthSync, syncInfo, type Gate } from './lib/sync';
import { useResetLink } from './lib/reset';
import { db, whenUpToDate } from './lib/db';
import { ensureWorkspace } from './lib/pages';
import { emptyOldTrash } from './lib/trash';
import { Login } from './components/Login';
import { CodeScreen } from './components/CodeScreen';
import { Blocked, CompanyEntry } from './components/Company';
import { DebugPanel } from './components/DebugPanel';
import { Shortcuts } from './components/Shortcuts';
import { StartPage } from './ui/StartPage';
import { AdminPage } from './ui/AdminPage';
import { PagePage } from './ui/PagePage';
import { MobileApp } from './mobile/MobileApp';
import { setKnownNames } from './ui/people';
import { Rejects } from './ui/Rejects';
import { go, Toaster, useRoute, useWatch } from './ui/hooks';
import { isMobile } from './ui/platform';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [gate, setGate] = useState<Gate>('checking');
  const resetLink = useResetLink();

  useEffect(
    () =>
      startAuthSync((s, g) => {
        setSession(s);
        setGate(g);
      }),
    []
  );

  // kauz://…-Links: die Route wird gesetzt, sobald angemeldet ist, öffnet sie die Seite
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listenDeepLinks().then((f) => (gone ? f() : (off = f)));
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  if (configMissing) return <Center>.env fehlt – siehe docs/DEVELOPMENT.md (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_POWERSYNC_URL).</Center>;
  if (session === undefined) return <Splash />;
  if (!session || resetLink) return <Login resetLink={resetLink} signedIn={session?.user.email ?? null} />;
  if (gate === 'checking') return <Splash />;
  if (gate === 'code') return <CodeScreen session={session} />;
  if (gate === 'blocked') return <Blocked email={session.user.email ?? ''} />;
  return (
    <CompanyEntry key={session.user.id} user={session.user}>
      <Signed session={session} />
    </CompanyEntry>
  );
}

/** The administration has a page of its own, away from the documents. */
function Signed({ session }: { session: Session }) {
  const route = useRoute();
  if (route.name === 'admin') return <AdminPage tab={route.tab} userId={session.user.id} />;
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
  // Bekannte Namen für eindeutige Avatar-Kürzel (Ko/Ka statt K/K)
  const people = useWatch<{ n: string }>(
    `SELECT coalesce(nullif(name, ''), email) AS n FROM workspace_members UNION SELECT coalesce(nullif(name, ''), email) FROM page_members`,
    []
  );
  setKnownNames(people.map((p) => p.n ?? ''));
  const name = profile?.name || email.split('@')[0] || '';

  useEffect(() => {
    // Papierkorb räumt sich nach 30 Tagen selbst auf
    // Only with the current state: someone may have restored a page while this device was off
    const tidy = (since?: number) => whenUpToDate(() => emptyOldTrash(userId).catch((e) => console.warn('Papierkorb aufräumen', e)), since);
    let off = tidy();
    // Kauz can stay open for weeks
    const daily = setInterval(() => {
      off();
      off = tidy(Date.now());
    }, 864e5);
    ensureWorkspace(userId)
      .then((ws) => {
        startIndexer();
        setWorkspaceId(ws);
      })
      .catch((e) => setWsError(String(e)));
    return () => {
      clearInterval(daily);
      off();
    };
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

  // Tray, Strg+Alt+N, Kurzbefehle am App-Symbol, „Teilen mit Kauz“
  useEffect(() => (workspaceId ? listenSystem({ workspaceId, userId }) : undefined), [workspaceId, userId]);
  useNotifier(userId, name);
  useTeamPresence(userId, name, useTeamIds(userId));

  if (wsError) return <Center>Workspace-Fehler: {wsError}</Center>;
  if (!workspaceId) return <WaitSync />;

  const ctx = { userId, email, name, workspaceId, onDebug: () => setDebug(true) };
  if (isMobile())
    return (
      <>
        <MobileApp ctx={ctx} />
        <Rejects ctx={ctx} />
      </>
    );

  const pageId = route.name === 'page' ? route.id : null;
  return (
    <>
      {route.name === 'page' ? (
        <PagePage key={route.id} id={route.id} ctx={ctx} />
      ) : route.name === 'settings' ? (
        <StartPage route={{ name: 'start', pane: 'inbox' }} ctx={ctx} settings={route.tab} />
      ) : route.name === 'admin' ? null : (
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
      <Rejects ctx={ctx} />
      <Toaster />
    </>
  );
}

/** Erster Abgleich: nach ein paar Sekunden zeigen, woran es hängt, statt nur zu warten. */
function WaitSync() {
  const [t, setT] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setT((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, []);
  const st = db.currentStatus;
  const df = st.dataFlowStatus;
  const errs = [syncInfo.error, df?.downloadError?.message, df?.uploadError?.message].filter(Boolean);
  return (
    <Splash>
      <div>{t >= 3 ? 'Erster Abgleich … beim ersten Anmelden braucht es Internet' : ''}</div>
      {(t >= 8 || errs.length > 0) && (
        <div style={{ fontSize: 13, lineHeight: 1.6, maxWidth: 560, userSelect: 'text' }}>
          <div>Schritt: {syncInfo.step}</div>
          <div>PowerSync: {syncInfo.host}</div>
          <div>
            Verbindung: {st.connected ? 'steht' : st.connecting ? 'wird aufgebaut' : 'keine'}
            {st.hasSynced ? ' · schon einmal abgeglichen' : ''}
          </div>
          {errs.map((e) => (
            <div key={e} style={{ color: 'var(--danger, #b3261e)' }}>
              Fehler: {e}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10 }}>
            <button type="button" className="btn" onClick={() => connect().catch(() => {})}>
              Erneut verbinden
            </button>
            <button type="button" className="btn" onClick={() => signOut().then(() => location.reload())}>
              Abmelden
            </button>
          </div>
        </div>
      )}
    </Splash>
  );
}
