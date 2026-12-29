// The trash empties itself after 30 days. Since migration 014 that is a setting of the workspace, before it was one of the device.
import { getCfg, setCfg } from '../ui/cfg';
import { db } from './db';
import { serverSchema } from './features';
import { MAY_FILE, purgePage } from './pages';

/** SQL value: 1 if the trash of workspace w empties itself. Expects `deviceSetting()`. */
export const AUTO_TRASH = 'coalesce(w.auto_trash, ?)';
/** SQL value: 1 if this person may delete page p for good. In a group of a company only its lead does. Expects the user. */
export const MAY_PURGE = `(w.company_id IS NULL OR w.kind = 'personal' OR EXISTS (
  SELECT 1 FROM workspace_members l WHERE l.workspace_id = w.id AND l.user_id = ? AND l.role = 'owner'))`;
export const deviceSetting = () => (getCfg().autoTrash ? 1 : 0);

export async function setAutoTrash(workspaceId: string, on: boolean) {
  const row = await db.getOptional<{ auto_trash: number | null }>('SELECT auto_trash FROM workspaces WHERE id = ?', [workspaceId]);
  if (row?.auto_trash == null && (await serverSchema()) < 14) return setCfg({ autoTrash: on });
  await db.execute('UPDATE workspaces SET auto_trash = ? WHERE id = ?', [on ? 1 : 0, workspaceId]);
}

/** A device where it was switched off passes that on to the workspaces its user manages. */
async function handOver(userId: string) {
  if (getCfg().autoTrash || (await serverSchema()) < 14) return;
  await db.execute("UPDATE workspaces SET auto_trash = 0 WHERE id IN (SELECT workspace_id FROM workspace_members WHERE user_id = ? AND role = 'owner')", [
    userId
  ]);
  setCfg({ autoTrash: true });
}

async function purge(rows: { id: string }[]) {
  for (const r of rows) await purgePage(r.id);
  return rows.length;
}

export async function emptyOldTrash(userId: string) {
  await handOver(userId);
  // Times look different, depending on whether they come from this device or from the server
  const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 19).replace('T', ' ');
  return purge(
    await db.getAll<{ id: string }>(
      `SELECT p.id FROM pages p JOIN workspaces w ON w.id = p.workspace_id
       WHERE replace(substr(p.trash_at, 1, 19), 'T', ' ') <= ? AND ${AUTO_TRASH} = 1 AND ${MAY_FILE}`,
      [cutoff, deviceSetting(), userId]
    )
  );
}

export async function emptyTrash(userId: string) {
  return purge(
    await db.getAll<{ id: string }>(
      `SELECT p.id FROM pages p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.trash_at IS NOT NULL AND ${MAY_PURGE} AND ${MAY_FILE}`,
      [userId, userId]
    )
  );
}
