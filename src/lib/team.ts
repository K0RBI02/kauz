import { db } from './db';
import { supabase } from './sync';

// Alles hier braucht eine Verbindung: Einladungen, Geräte, zweiter Faktor laufen direkt
// über den Server, nicht über den Offline-Sync.

export type Role = 'owner' | 'editor' | 'viewer';
export const ROLE_LABEL: Record<Role, string> = { owner: 'Verwaltet', editor: 'Bearbeitet', viewer: 'Liest' };

const ok = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

// ── Einladungen ───────────────────────────────────────────────────────────

export type Invite = { id: string; email: string; role: Role; created_at: string };

export async function listInvites(workspaceId: string): Promise<Invite[]> {
  return ok(await supabase.from('workspace_invites').select('id, email, role, created_at').eq('workspace_id', workspaceId).order('created_at')) as Invite[];
}

/** Einladen per E-Mail. Die Person tritt bei ihrer nächsten Anmeldung automatisch bei. */
export async function invite(workspaceId: string, email: string, role: 'editor' | 'viewer') {
  const userId = (await supabase.auth.getUser()).data.user?.id;
  ok(await supabase.from('workspace_invites').insert({ workspace_id: workspaceId, email: email.trim(), role, invited_by: userId }));
}

export type MyInvite = { id: string; workspace_id: string; team: string; role: Role; inviter: string; created_at: string };

/** Offene Team-Einladungen an mich (008_team_accept.sql). */
export async function myTeamInvites(): Promise<MyInvite[]> {
  return (ok(await supabase.rpc('my_team_invites')) as MyInvite[]) ?? [];
}

/** Team-Einladung annehmen oder ablehnen. */
export async function answerTeamInvite(id: string, yes: boolean) {
  ok(await supabase.rpc('answer_team_invite', { inv: id, yes }));
}

export async function cancelInvite(id: string) {
  ok(await supabase.from('workspace_invites').delete().eq('id', id));
}

// ── Mitglieder (gesynct, also auch offline änderbar) ───────────────────────

export async function setRole(memberRowId: string, role: Role) {
  await db.execute('UPDATE workspace_members SET role = ? WHERE id = ?', [role, memberRowId]);
}

export async function removeMember(memberRowId: string) {
  await db.execute('DELETE FROM workspace_members WHERE id = ?', [memberRowId]);
}

/** Team verlassen (007_teams.sql). Der letzte Verwalter kann nicht gehen. */
export async function leaveTeam(workspaceId: string) {
  ok(await supabase.rpc('leave_team', { ws: workspaceId }));
}

/** Team löschen. Die Seiten wandern samt Inhalt in den eigenen Bereich. Gibt die Zahl der Seiten zurück. */
export async function deleteTeam(workspaceId: string): Promise<number> {
  return ok(await supabase.rpc('delete_team', { ws: workspaceId })) as number;
}

export async function renameWorkspace(id: string, name: string) {
  await db.execute('UPDATE workspaces SET name = ? WHERE id = ?', [name, id]);
}

// ── Konto ─────────────────────────────────────────────────────────────────

export async function setName(userId: string, name: string) {
  ok(await supabase.from('profiles').update({ name }).eq('id', userId));
}

export async function setPassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

/** Starts setting up an authenticator app. It counts once its first code has been checked. */
export async function enrollApp(): Promise<{ id: string; qr: string; secret: string }> {
  const { data: all } = await supabase.auth.mfa.listFactors();
  // halb eingerichtete Faktoren wegräumen, sonst lehnt Supabase den neuen ab
  for (const f of all?.all ?? []) if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Kauz ${new Date().toISOString().slice(0, 10)}` });
  if (error) throw error;
  return { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function setMfa(enabled: boolean) {
  ok(await supabase.rpc('set_mfa', { enabled }));
}

/** Anmeldung auf einem anderen Gerät bestätigen (Zahlenabgleich). 'wrong' lehnt sie ab. */
export async function approveRequest(id: string, pick: number): Promise<'ok' | 'wrong' | 'missing'> {
  return ok(await supabase.rpc('approve_request', { req: id, pick })) as 'ok' | 'wrong' | 'missing';
}

export async function newRecoveryCodes(): Promise<string[]> {
  return ok(await supabase.rpc('new_recovery_codes')) as string[];
}

export async function recoveryLeft(): Promise<number> {
  return ok(await supabase.rpc('recovery_left')) as number;
}

/** Session-IDs der vertrauenswürdigen Geräte (011). */
export async function trustedSessions(): Promise<string[]> {
  return (ok(await supabase.rpc('trusted_sessions')) as string[]) ?? [];
}

/** Ein angemeldetes Gerät als vertrauenswürdig markieren oder das Vertrauen entziehen. */
export async function setTrust(sid: string, on: boolean) {
  ok(await supabase.rpc('set_trust', { sid, on_: on }));
}

export type Trusted = { id: string; device: string; created_at: string; last_used: string; expires_at: string };
export async function listTrusted(): Promise<Trusted[]> {
  return ok(await supabase.rpc('list_trusted')) as Trusted[];
}

/** Vertrauen entziehen: ein Gerät oder alle (null). */
export async function untrust(id: string | null) {
  ok(await supabase.rpc('untrust', { id }));
}

/** Anmeldung testen: Anfrage ans Handy schicken (007_teams.sql). */
export async function testAuth(device: string) {
  ok(await supabase.rpc('test_auth', { device: `${device} · Test` }));
}

// ── Geräte ────────────────────────────────────────────────────────────────

export type Device = { session_id: string; device: string; created_at: string; seen_at: string; current: boolean };

export async function listDevices(): Promise<Device[]> {
  return ok(await supabase.rpc('list_devices')) as Device[];
}

export async function revokeDevice(sessionId: string) {
  ok(await supabase.rpc('revoke_device', { sid: sessionId }));
}

// ── Anmelde-Anfragen (Handy) ──────────────────────────────────────────────

/** Code für eine Anmelde-Anfrage erzeugen. Erst dieser Tipp erzeugt überhaupt einen Code. */
export async function issueCode(requestId: string): Promise<string> {
  return ok(await supabase.rpc('issue_code', { req: requestId })) as string;
}

export async function rejectRequest(requestId: string) {
  ok(await supabase.rpc('reject_request', { req: requestId }));
}

// ── Einzelne Seiten teilen (004_page_share.sql) ───────────────────────────

export type ShareResult = 'added' | 'invited' | 'member' | 'self';

/** Seite mit einer Person teilen (E-Mail). Braucht eine Verbindung. */
export async function sharePage(pageId: string, email: string, role: 'editor' | 'viewer'): Promise<ShareResult> {
  return ok(await supabase.rpc('share_page', { pid: pageId, mail: email.trim(), r: role })) as ShareResult;
}

export type PageInvite = { id: string; email: string; role: 'editor' | 'viewer' | 'reader' };
export async function listPageInvites(pageId: string): Promise<PageInvite[]> {
  return ok(await supabase.from('page_invites').select('id, email, role').eq('page_id', pageId).order('created_at')) as PageInvite[];
}
export async function cancelPageInvite(id: string) {
  ok(await supabase.from('page_invites').delete().eq('id', id));
}

export async function setPageRole(rowId: string, role: 'editor' | 'viewer' | 'reader') {
  await db.execute('UPDATE page_members SET role = ? WHERE id = ?', [role, rowId]);
}
export async function removePageMember(rowId: string) {
  await db.execute('DELETE FROM page_members WHERE id = ?', [rowId]);
}

/** Seite samt Inhalt in einen anderen Bereich (Team) verschieben, in dessen Standardordner. */
export async function movePageToWorkspace(pageId: string, workspaceId: string, folderId?: string | null): Promise<string | null> {
  return ok(await supabase.rpc('move_page', { pid: pageId, ws: workspaceId, fid: folderId ?? null })) as string | null;
}
