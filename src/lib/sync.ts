import { createClient, type AuthChangeEvent, type Session } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { clearLocal, db, initDb } from './db';

// Nur die Basis-URL (https://xxx.supabase.co) – kopierte Pfade wie /rest/v1/ abschneiden.
const SUPABASE_URL = ((import.meta.env.VITE_SUPABASE_URL as string) ?? '')
  .trim()
  .replace(/\/(rest|auth)\/v1\/?$/, '')
  .replace(/\/+$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const POWERSYNC_URL = import.meta.env.VITE_POWERSYNC_URL as string;

export const configMissing = !SUPABASE_URL || !SUPABASE_ANON_KEY || !POWERSYNC_URL;

export const supabase = createClient(SUPABASE_URL || 'http://missing', SUPABASE_ANON_KEY || 'missing');

/** Where supabase-js keeps the session. Readable offline, too. */
const storageKey = () => (supabase.auth as unknown as { storageKey: string }).storageKey;

function storedSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey()) ?? 'null') as Session | null;
    return s?.access_token && s.refresh_token && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

const isFresh = (s: Session) => (s.expires_at ?? 0) * 1000 - Date.now() > 30_000;

let lastPushed = '';

/** Reicht die Supabase-Session an Rust weiter (Token für PowerSync + Uploads). */
async function pushSession(session: Session | null) {
  lastPushed = session?.access_token ?? '';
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

/** Letzter Fehler beim Verbinden – der Warte-Bildschirm zeigt ihn an. */
export const syncInfo = { error: '', step: 'noch nicht gestartet', host: hostOf(POWERSYNC_URL) };

function hostOf(u: string) {
  try {
    return new URL(u).host;
  } catch {
    return u ? `ungültig: "${u}"` : 'fehlt';
  }
}

function fmtErr(e: unknown) {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/** `paused`: disconnected on purpose in the sync details. */
let running = false;
let paused = false;

/** Startet den Sync (läuft in Rust weiter, bis `disconnect` kommt). */
export async function connect() {
  try {
    syncInfo.error = '';
    syncInfo.step = 'lokale Datenbank öffnen';
    await initDb();
    syncInfo.step = 'mit PowerSync verbinden';
    paused = false;
    running = true;
    await invoke('connect', { handle: db.rustHandle });
    syncInfo.step = 'verbunden, warte auf Daten';
  } catch (e) {
    running = false;
    syncInfo.error = `${syncInfo.step}: ${fmtErr(e)}`;
    throw e;
  }
}

/** Trennt den Sync – zum Offline-Testen, ohne WLAN auszuschalten. */
export async function disconnect() {
  running = false;
  paused = true;
  await invoke('disconnect', { handle: db.rustHandle });
}

export async function signOut() {
  await disconnect().catch(() => {});
  await clearLocal().catch((e) => console.warn(e));
  await supabase.auth.signOut();
}

export type Gate = 'ok' | 'code' | 'checking';

/** Session-ID aus dem Supabase-Token (Claim `session_id`). */
export function sessionIdOf(session: Session | null): string | null {
  if (!session) return null;
  try {
    const part = session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return (JSON.parse(atob(part)).session_id as string) ?? null;
  } catch {
    return null;
  }
}

/** Kurzer Gerätename für die Geräteliste und die Anfrage am Handy. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS/i.test(ua)) return 'Mac';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Gerät';
}

const gateKey = (sid: string) => `kauz.gate.${sid}`;

/**
 * Meldet die Session beim Server an. Ohne zweiten Faktor ist sie sofort freigegeben,
 * sonst braucht es den Code aus der Kauz-App am Handy (→ 'code').
 * Offline zählt eine früher schon freigegebene Session weiter als freigegeben.
 */
export async function openSession(session: Session): Promise<Gate> {
  const sid = sessionIdOf(session);
  try {
    const trust = localStorage.getItem(trustKey(session.user.id));
    let r = await supabase.rpc('session_open', { device: deviceName(), trust });
    // Server noch ohne 010_two_factor.sql
    if (r.error && /could not find the function/i.test(r.error.message)) r = await supabase.rpc('session_open', { device: deviceName() });
    if (r.error) throw r.error;
    if (sid) {
      if (r.data === 'ok') localStorage.setItem(gateKey(sid), 'ok');
      else localStorage.removeItem(gateKey(sid));
    }
    // Unter Einstellungen → Geräte als vertrauenswürdig markiert? Dann Token abholen
    if (r.data === 'ok' && !trust) claimTrust(session.user.id);
    return r.data === 'ok' ? 'ok' : 'code';
  } catch (e) {
    console.warn('session_open fehlgeschlagen (offline?)', e);
    return sid && localStorage.getItem(gateKey(sid)) === 'ok' ? 'ok' : 'code';
  }
}

const trustKey = (uid: string) => `kauz.trust.${uid}`;

async function claimTrust(userId: string) {
  const { data, error } = await supabase.rpc('claim_trust', { device: deviceName() });
  if (!error && data) localStorage.setItem(trustKey(userId), data as string);
}

/** Dieses Gerät hat ein Vertrauens-Token. */
export const isTrustedHere = (userId: string) => !!localStorage.getItem(trustKey(userId));

/** Token auf diesem Gerät vergessen (wenn das Vertrauen entzogen wurde). */
export const forgetTrustHere = (userId: string) => localStorage.removeItem(trustKey(userId));

/** „Diesem Gerät vertrauen“: Token für 30 Tage holen und merken. */
export async function trustThisDevice(userId: string) {
  const { data, error } = await supabase.rpc('trust_device', { device: deviceName() });
  if (!error && data) localStorage.setItem(trustKey(userId), data as string);
}

export type MyRequest = { status: string; num?: number | null; created_at?: string };

/** Stand und Zahl der eigenen Anmelde-Anfrage (010). null = nicht abfragbar. */
export async function myRequest(): Promise<MyRequest | null> {
  const { data, error } = await supabase.rpc('my_request');
  if (!error) return data as MyRequest;
  const st = await authStatus();
  return st ? { status: st } : null;
}

/** Nach Ablehnung: neue Anfrage mit neuer Zahl. */
export async function renewRequest() {
  const { error } = await supabase.rpc('renew_request', { device: deviceName() });
  if (error) throw error;
}

/** Mit Wiederherstellungscode anmelden. */
export async function redeemRecoveryCode(code: string): Promise<'ok' | 'wrong' | 'locked' | 'missing'> {
  const { data, error } = await supabase.rpc('use_recovery_code', { code });
  if (error) throw error;
  return data;
}

/** Stand der eigenen Anmelde-Anfrage (009_auth_status.sql). null = nicht abfragbar. */
export async function authStatus(): Promise<string | null> {
  const { data, error } = await supabase.rpc('auth_status');
  return error ? null : (data as string);
}

/** Code vom Handy prüfen. */
export async function verifyCode(code: string): Promise<'ok' | 'wrong' | 'locked' | 'expired' | 'rejected' | 'missing'> {
  const { data, error } = await supabase.rpc('verify_code', { code });
  if (error) throw error;
  return data;
}

// ── Sign-in flow ─────────────────────────────────────────────────────────────

type State = { session: Session; sid: string | null; gate: Gate };
/** What the app shows at the moment. */
let cur: State | null = null;
let onChange: (s: Session | null, gate: Gate) => void = () => {};

function show(session: Session | null, gate: Gate) {
  cur = session ? { session, sid: sessionIdOf(session), gate } : null;
  onChange(session, gate);
}

/** Nach der Freigabe: Sync starten und offene Einladungen annehmen. */
async function startSync() {
  if (running) return;
  syncInfo.step = 'Anmeldung freigegeben';
  await connect().catch((e) => console.error('connect fehlgeschlagen', e));
  supabase.rpc('accept_invites').then(
    ({ data }) => data && console.info(`${data} Einladung(en) angenommen`),
    () => {}
  );
}

export async function unlock(session: Session) {
  const sid = sessionIdOf(session);
  if (sid) localStorage.setItem(gateKey(sid), 'ok');
  await startSync();
  show(cur?.sid === sid ? cur.session : session, 'ok');
}

async function handle(event: AuthChangeEvent, session: Session | null) {
  if (!session) {
    // Started offline with an expired token, supabase-js reports no session although it is still stored
    const kept = event === 'SIGNED_OUT' ? null : storedSession();
    if (kept) {
      if (!cur) show(kept, 'code');
      return;
    }
    running = false;
    await pushSession(null);
    if (cur) invoke('disconnect', { handle: db.rustHandle }).catch(() => {});
    return show(null, 'checking');
  }

  await pushSession(session);
  const sid = sessionIdOf(session);

  if (!cur || cur.sid !== sid || cur.session.user.id !== session.user.id) {
    show(session, 'checking');
    if ((await openSession(session)) === 'ok') await unlock(session);
    else show(session, 'code');
    return;
  }

  // Same sign-in: a new token, or Kauz came back to the foreground (supabase-js reports that as SIGNED_IN, too).
  // Whatever is open stays open, only check in the background if the approval is still valid.
  const was = cur.gate;
  show(session, was);
  if (was === 'ok') {
    if (!running && !paused) await startSync();
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') recheck();
  } else if (was === 'code' && event !== 'MFA_CHALLENGE_VERIFIED' && (await openSession(session)) === 'ok') await unlock(session);
}

async function recheck() {
  const s = cur;
  if (!s || s.gate !== 'ok') return;
  if ((await openSession(s.session)) === 'code' && cur?.sid === s.sid) show(cur!.session, 'code');
}

let queue: Promise<unknown> = Promise.resolve();
const later = (f: () => Promise<unknown>) => (queue = queue.then(f).catch((e) => console.error('Anmeldung', e)));

let started = false;
/** Einmal beim App-Start aufrufen. */
export function startAuthSync(onSession: (s: Session | null, gate: Gate) => void) {
  if (started) return;
  started = true;
  onChange = onSession;

  // Signed in and approved before: show the pages right away. An expired token is refreshed once there is a connection.
  const s = storedSession();
  const sid = sessionIdOf(s);
  if (s && sid && localStorage.getItem(gateKey(sid)) === 'ok')
    later(async () => {
      show(s, 'ok');
      await pushSession(s);
      if (isFresh(s)) await startSync();
    });

  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase-Callbacks nicht blockieren (sonst Deadlock im Auth-Client)
    setTimeout(() => later(() => handle(event, session)));
  });

  // Rust meldet abgelehnte Tokens → Session erneuern, `onAuthStateChange` reicht sie weiter.
  let asked = 0;
  listen('kauz://token-invalid', () => {
    const now = storedSession();
    if (now && now.access_token !== lastPushed) return void pushSession(now); // refreshed in the meantime
    if (Date.now() - asked < 20_000) return;
    asked = Date.now();
    supabase.auth.refreshSession().catch((e) => console.warn('Refresh fehlgeschlagen', e));
  });
  listen('kauz://session-locked', () => void later(recheck));
  // Connects as soon as there is a network. supabase-js would wait a whole minute after a failed attempt.
  const retry = () => {
    const s = storedSession();
    if (!s || !cur || running || paused || navigator.onLine === false) return;
    if (isFresh(s)) return void later(() => handle('TOKEN_REFRESHED', s));
    (supabase.auth as unknown as { lastRefreshFailure: unknown }).lastRefreshFailure = null;
    supabase.auth.refreshSession().catch(() => {});
  };
  window.addEventListener('online', retry);
  setInterval(retry, 15_000);
}
