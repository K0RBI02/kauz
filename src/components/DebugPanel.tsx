import { useEffect, useState } from 'react';
import type { SyncStatus } from '@powersync/common';
import { listen } from '@tauri-apps/api/event';
import { db } from '../lib/db';
import { connect, disconnect } from '../lib/sync';
import { compactNote } from '../lib/notes';

type Props = { userId: string; workspaceId: string | null; noteId: string | null };

/** Fehler aus Rust kommen teils als Objekt an – lesbar machen statt [object Object]. */
function fmt(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

type Stats = { queue: number; noteUpdates: number; noteBytes: number; notes: number };

export function DebugPanel({ userId, workspaceId, noteId }: Props) {
  const [status, setStatus] = useState<SyncStatus>(db.currentStatus);
  const [stats, setStats] = useState<Stats>({ queue: 0, noteUpdates: 0, noteBytes: 0, notes: 0 });
  const [msg, setMsg] = useState('');

  const [rejected, setRejected] = useState<string[]>([]);

  useEffect(() => db.registerListener({ statusChanged: setStatus }), []);

  // Vom Server abgelehnte Uploads (z. B. RLS) – die Änderung ist lokal danach weg.
  useEffect(() => {
    const un = listen<string>('kladde://upload-rejected', (e) =>
      setRejected((r) => [`${new Date().toLocaleTimeString()} ${e.payload}`, ...r].slice(0, 5))
    );
    return () => {
      un.then((f) => f());
    };
  }, []);

  // Zähler jede Sekunde neu lesen – billig und für einen Debug-Blick genau genug.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const q = await db.getUploadQueueStats();
        const n = await db.get<{ c: number }>('SELECT count(*) AS c FROM notes');
        const u = noteId
          ? await db.get<{ c: number; b: number }>(
              'SELECT count(*) AS c, coalesce(sum(length(data)), 0) AS b FROM note_updates WHERE note_id = ?',
              [noteId]
            )
          : { c: 0, b: 0 };
        if (alive) setStats({ queue: q.count, notes: n.c, noteUpdates: u.c, noteBytes: Math.round((u.b * 3) / 4) });
      } catch (e) {
        console.warn(e);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [noteId]);

  const run = (label: string, fn: () => Promise<unknown>) => async () => {
    setMsg(`${label} …`);
    try {
      const r = await fn();
      setMsg(`${label}: ok${r !== undefined ? ` (${r})` : ''}`);
    } catch (e) {
      setMsg(`${label}: Fehler – ${String(e)}`);
    }
  };

  const flow = status.dataFlowStatus;
  return (
    <fieldset>
      <legend>Debug</legend>
      <table>
        <tbody>
          <tr><td>Verbunden</td><td>{status.connected ? 'ja' : 'nein'}{status.connecting ? ' (verbinde …)' : ''}</td></tr>
          <tr><td>Erster Sync</td><td>{status.hasSynced ? 'fertig' : 'ausstehend'}</td></tr>
          <tr><td>Letzter Sync</td><td>{status.lastSyncedAt?.toLocaleTimeString() ?? '–'}</td></tr>
          <tr><td>Lädt runter / hoch</td><td>{flow.downloading ? 'ja' : 'nein'} / {flow.uploading ? 'ja' : 'nein'}</td></tr>
          <tr><td>Upload-Warteschlange</td><td>{stats.queue}</td></tr>
          <tr><td>Notizen lokal</td><td>{stats.notes}</td></tr>
          <tr><td>Yjs-Updates dieser Notiz</td><td>{noteId ? `${stats.noteUpdates} (${stats.noteBytes} Bytes)` : '–'}</td></tr>
          {flow.downloadError && <tr><td>Download-Fehler</td><td>{fmt(flow.downloadError)}</td></tr>}
          {flow.uploadError && <tr><td>Upload-Fehler</td><td>{fmt(flow.uploadError)}</td></tr>}
          {rejected.map((r, i) => (
            <tr key={i}><td>Abgelehnt</td><td><small style={{ color: 'red' }}>{r}</small></td></tr>
          ))}
          <tr><td>User</td><td><small>{userId}</small></td></tr>
          <tr><td>Workspace</td><td><small>{workspaceId ?? '–'}</small></td></tr>
        </tbody>
      </table>
      <button onClick={run('Trennen', disconnect)}>Offline gehen</button>{' '}
      <button onClick={run('Verbinden', connect)}>Online gehen</button>{' '}
      <button
        disabled={!noteId || !workspaceId}
        onClick={run('Zusammenführen', () => compactNote(noteId!, workspaceId!, userId))}
      >
        Updates zusammenführen
      </button>
      <div><small>{msg}</small></div>
    </fieldset>
  );
}
