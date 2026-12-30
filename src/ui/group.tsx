// Groups of a company in everyday use: who is in, and the lead adds and removes people right there.
import { useEffect, useState } from 'react';
import { addToGroup, groupLog, removeFromGroup, useColleagues } from '../lib/company';
import { AgentRows } from './agent';
import { toast, ts, useWatch } from './hooks';
import { initial, tone } from './people';

/** Asks once more: the second click within four seconds counts. */
export function Armed({ label, sure, onClick, name, calm }: { label: string; sure: string; onClick: () => void; name?: string; calm?: boolean }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setOn(false), 4000);
    return () => clearTimeout(t);
  }, [on]);
  return (
    <button
      type="button"
      className={`kb st-sbtn${calm ? '' : ' danger'}`}
      aria-label={name && !on ? name : undefined}
      onClick={() => (on ? (setOn(false), onClick()) : setOn(true))}
    >
      {on ? sure : label}
    </button>
  );
}

export const Lock = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    role="img"
    aria-label="Systemordner"
  >
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

type Row = { user_id: string; name: string; email: string; role: string };

export function GroupMembers({ ws, userId }: { ws: string; userId: string }) {
  const members = useWatch<Row>('SELECT user_id, name, email, role FROM workspace_members WHERE workspace_id = ? ORDER BY role DESC, name', [ws]);
  const [group] = useWatch<{ agent: number | null }>('SELECT agent FROM workspaces WHERE id = ?', [ws]);
  const colleagues = useColleagues(true);
  const [busy, setBusy] = useState(false);
  const lead = members.find((m) => m.user_id === userId)?.role === 'owner';
  const external = new Set(colleagues.filter((c) => c.external).map((c) => c.user_id));
  const others = colleagues.filter((c) => !c.external && !members.some((m) => m.user_id === c.user_id));
  const run = async (f: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
      toast(done);
    } catch (e) {
      const m = String((e as Error).message);
      toast(/fetch|network|load failed/i.test(m) ? 'Keine Verbindung. Dafür braucht es Internet.' : m);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grp-m">
      {members.map((m) => {
        const name = m.name || m.email;
        const t = tone(m.user_id, userId);
        return (
          <div key={m.user_id} className="grp-p">
            <span className="kav30" style={{ background: t.bg, color: t.fg }} aria-hidden="true">
              {initial(name)}
            </span>
            <span className="grp-n">
              {name}
              {external.has(m.user_id) && ' (Extern)'}
              {m.user_id === userId && ' (du)'}
            </span>
            {m.role === 'owner' ? (
              <span className="set-h">Minichef</span>
            ) : (
              lead && (
                <Armed
                  label="Entfernen"
                  sure="Wirklich?"
                  name={`${name} entfernen`}
                  onClick={() => run(() => removeFromGroup({ ws, person: m.user_id }), `${name} ist nicht mehr in der Gruppe.`)}
                />
              )
            )}
          </div>
        );
      })}
      <AgentRows ws={ws} here={group?.agent} may={lead} company />
      {lead && others.length > 0 && (
        <select
          className="set-field"
          value=""
          disabled={busy}
          aria-label="Person dazuholen"
          onChange={(e) => {
            const p = others.find((c) => c.user_id === e.target.value);
            if (p) run(() => addToGroup({ ws, person: p.user_id }), `${p.name || p.email} ist jetzt in der Gruppe.`);
          }}
        >
          <option value="">Person dazuholen</option>
          {others.map((c) => (
            <option key={c.user_id} value={c.user_id}>
              {c.name || c.email}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ── Notice: somebody of the administration has added themselves ───────────

export type Notice = { key: string; who: string; group: string; at: string };
const READ = 'kauz.groupNotices';
const readKeys = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(READ) ?? '[]');
  } catch {
    return [];
  }
};

export function useGroupNotices(userId: string): { items: Notice[]; read: (key: string) => void } {
  // Changes whenever somebody comes or goes, only then the server is asked
  const groups = useWatch<{ id: string; name: string; who: string }>(
    `SELECT w.id, w.name, (SELECT group_concat(x.id) FROM workspace_members x WHERE x.workspace_id = w.id) AS who
     FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ?
     WHERE w.kind = 'team' AND w.company_id IS NOT NULL ORDER BY w.id`,
    [userId]
  );
  const [me] = useWatch<{ name: string }>('SELECT name FROM workspace_members WHERE user_id = ? LIMIT 1', [userId]);
  const [all, setAll] = useState<Notice[]>([]);
  const [seen, setSeen] = useState(readKeys);
  const sig = JSON.stringify(groups);
  useEffect(() => {
    let off = false;
    Promise.all(
      groups.map(async (g) =>
        (await groupLog(g.id))
          .filter((l) => l.action === 'member_added' && l.actor === l.person && Date.now() - ts(l.created_at) < 14 * 864e5)
          .map((l) => ({ key: g.id + l.created_at, who: l.actor, group: g.name, at: l.created_at }))
      )
    ).then(
      (r) => !off && setAll(r.flat()),
      () => undefined
    );
    return () => void (off = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return {
    items: all.filter((n) => !seen.includes(n.key) && n.who !== me?.name),
    read: (key) => {
      const n = [...readKeys(), key].slice(-100);
      localStorage.setItem(READ, JSON.stringify(n));
      setSeen(n);
    }
  };
}
