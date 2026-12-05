import { db } from './db';
import { supabase } from './sync';

// Alles hier braucht eine Verbindung: Einladungen, Geräte, zweiter Faktor laufen direkt
// über den Server, nicht über den Offline-Sync.

export type Role = 'owner' | 'editor' | 'viewer';
export const ROLE_LABEL: Record<Role, string> = { owner: 'Verwaltet', editor: 'Bearbeitet', viewer: 'Liest' };

const ok = <T,>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

// ── Einladungen ───────────────────────────────────────────────────────────

export type Invite = { id: string; email: string; role: Role; created_at: string };

export async function listInvites(workspaceId: string): Promise<Invite[]> {
  return ok(
    await supabase
      .from('workspace_invites')
      .select('id, email, role, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at')
  ) as Invite[];
}

/** Einladen per E-Mail. Die Person tritt bei ihrer nächsten Anmeldung automatisch bei. */
export async function invite(workspaceId: string, email: string, role: 'editor' | 'viewer') {
  const userId = (await supabase.auth.getUser()).data.user?.id;
  ok(await supabase.from('workspace_invites').insert({ workspace_id: workspaceId, email: email.trim(), role, invited_by: userId }));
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

export async function setMfa(enabled: boolean) {
  ok(await supabase.rpc('set_mfa', { enabled }));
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
