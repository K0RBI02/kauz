import { createClient, type Session } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { db, initDb } from './db';

// Nur die Basis-URL (https://xxx.supabase.co) – kopierte Pfade wie /rest/v1/ abschneiden.
const SUPABASE_URL = ((import.meta.env.VITE_SUPABASE_URL as string) ?? '')
  .trim()
  .replace(/\/(rest|auth)\/v1\/?$/, '')
  .replace(/\/+$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const POWERSYNC_URL = import.meta.env.VITE_POWERSYNC_URL as string;

export const configMissing = !SUPABASE_URL || !SUPABASE_ANON_KEY || !POWERSYNC_URL;

export const supabase = createClient(SUPABASE_URL || 'http://missing', SUPABASE_ANON_KEY || 'missing');

/** Reicht die Supabase-Session an Rust weiter (Token für PowerSync + Uploads). */
async function pushSession(session: Session | null) {
  await invoke('set_session', {
    session: session
      ? {
          accessToken: session.access_token,
          supabaseUrl: SUPABASE_URL,
          anonKey: SUPABASE_ANON_KEY,
          powersyncUrl: POWERSYNC_URL
        }
      : null
  });
}

/** Startet den Sync (läuft in Rust weiter, bis `disconnect` kommt). */
export async function connect() {
  await initDb();
  await invoke('connect', { handle: db.rustHandle });
}

/** Trennt den Sync – zum Offline-Testen, ohne WLAN auszuschalten. */
export async function disconnect() {
  await invoke('disconnect', { handle: db.rustHandle });
}

export async function signOut() {
  await disconnect().catch(() => {});
  await db.disconnectAndClear().catch((e) => console.warn(e));
  await supabase.auth.signOut();
}

let started = false;
/** Einmal beim App-Start aufrufen. */
export function startAuthSync(onSession: (s: Session | null) => void) {
  if (started) return;
  started = true;

  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase-Callbacks nicht blockieren (sonst Deadlock im Auth-Client)
    setTimeout(async () => {
      await pushSession(session);
      if (session && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) {
        await connect().catch((e) => console.error('connect fehlgeschlagen', e));
      }
      onSession(session);
    });
  });

  // Rust meldet abgelehnte Tokens → Session erneuern, `onAuthStateChange` reicht sie weiter.
  listen('kladde://token-invalid', () => {
    supabase.auth.refreshSession().catch((e) => console.warn('Refresh fehlgeschlagen', e));
  });
}
