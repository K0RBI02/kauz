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

/** Startet den Sync (läuft in Rust weiter, bis `disconnect` kommt). */
export async function connect() {
  try {
    syncInfo.error = '';
    syncInfo.step = 'lokale Datenbank öffnen';
    await initDb();
    syncInfo.step = 'mit PowerSync verbinden';
    await invoke('connect', { handle: db.rustHandle });
    syncInfo.step = 'verbunden, warte auf Daten';
  } catch (e) {
    syncInfo.error = `${syncInfo.step}: ${fmtErr(e)}`;
    throw e;
  }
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
    if (r.data === 'ok' && sid) localStorage.setItem(gateKey(sid), 'ok');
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

/** Nach der Freigabe: Sync starten und offene Einladungen annehmen. */
async function afterGate(session: Session) {
  syncInfo.step = 'Anmeldung freigegeben';
  const sid = sessionIdOf(session);
  if (sid) localStorage.setItem(gateKey(sid), 'ok');
  await connect().catch((e) => console.error('connect fehlgeschlagen', e));
  supabase
    .rpc('accept_invites')
    .then(({ data }) => data && console.info(`${data} Einladung(en) angenommen`))
    .then(undefined, () => {});
}

export async function unlock(session: Session) {
  await afterGate(session);
}

let started = false;
/** Einmal beim App-Start aufrufen. */
export function startAuthSync(onSession: (s: Session | null, gate: Gate) => void) {
  if (started) return;
  started = true;

  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase-Callbacks nicht blockieren (sonst Deadlock im Auth-Client)
    setTimeout(async () => {
      await pushSession(session);
      if (session && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) {
        onSession(session, 'checking');
        const gate = await openSession(session);
        if (gate === 'ok') await afterGate(session);
        onSession(session, gate);
        return;
      }
      if (!session) return onSession(null, 'checking');
      const sid = sessionIdOf(session);
      onSession(session, sid && localStorage.getItem(gateKey(sid)) === 'ok' ? 'ok' : 'code');
    });
  });

  // Rust meldet abgelehnte Tokens → Session erneuern, `onAuthStateChange` reicht sie weiter.
  listen('kauz://token-invalid', () => {
    supabase.auth.refreshSession().catch((e) => console.warn('Refresh fehlgeschlagen', e));
  });
}
