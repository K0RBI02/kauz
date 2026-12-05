import { useEffect, useState } from 'react';
import { db } from '../lib/db';
import { createTeam } from '../lib/pages';
import {
  cancelInvite,
  invite,
  listDevices,
  listInvites,
  removeMember,
  renameWorkspace,
  revokeDevice,
  ROLE_LABEL,
  setMfa,
  setName,
  setPassword,
  setRole,
  type Device,
  type Invite,
  type Role
} from '../lib/team';
import { getCfg, setCfg } from './cfg';
import { ago, go, href, toast, useWatch } from './hooks';
import { IcBack } from './icons';
import type { Ctx } from './platform';

const TABS = [
  ['account', 'Konto'],
  ['team', 'Team'],
  ['devices', 'Geräte'],
  ['links', 'Öffentliche Links'],
  ['data', 'Daten']
] as const;

export function SettingsPage({ tab, ctx }: { tab: string; ctx: Ctx }) {
  return (
    <>
      <header className="pg-hdr">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <a className="btn icon" href={href.start()} aria-label="Zurück" style={{ width: 40, height: 40 }}>
            <IcBack size={16} />
          </a>
          <span className="crumb">
            <b>Einstellungen</b>
          </span>
        </div>
      </header>
      <main className="st" style={{ paddingTop: 24 }}>
        <div className="split" style={{ marginTop: 0 }}>
          <section style={{ minWidth: 0 }}>
            {tab === 'account' && <Account ctx={ctx} />}
            {tab === 'team' && <Team ctx={ctx} />}
            {tab === 'devices' && <Devices />}
            {tab === 'links' && <Links />}
            {tab === 'data' && <Data />}
          </section>
          <nav className="areas" aria-label="Bereiche" style={{ marginTop: 8 }}>
            {TABS.map(([id, label]) => (
              <button key={id} className="area" aria-current={tab === id} onClick={() => go(`#/settings/${id}`)}>
                {label}
              </button>
            ))}
          </nav>
        </div>
      </main>
    </>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <div className="set-label">{label}</div>
        {hint && <div className="hint">{hint}</div>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

// ── Konto ─────────────────────────────────────────────────────────────────

function Account({ ctx }: { ctx: Ctx }) {
  const [profile] = useWatch<{ name: string; email: string; mfa: number }>('SELECT name, email, mfa FROM profiles WHERE id = ?', [
    ctx.userId
  ]);
  const [name, setNameDraft] = useState(ctx.name);
  const [pw, setPw] = useState('');
  useEffect(() => setNameDraft(profile?.name ?? ctx.name), [profile?.name]);

  const safe = (f: () => Promise<void>, done: string) =>
    f()
      .then(() => toast(done))
      .catch((e) => toast(`Das hat nicht geklappt: ${e.message ?? e}`));

  return (
    <>
      <h2 className="serif">Konto</h2>
      <Row label="Name" hint="So sieht dich dein Team.">
        <input
          className="field"
          value={name}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={() => name.trim() && name !== profile?.name && safe(() => setName(ctx.userId, name.trim()), 'Name gespeichert.')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="Name"
        />
      </Row>
      <Row label="E-Mail">
        <span>{ctx.email}</span>
      </Row>
      <Row label="Passwort" hint="Mindestens 8 Zeichen.">
        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.length < 8) return toast('Das Passwort braucht mindestens 8 Zeichen.');
            safe(() => setPassword(pw), 'Passwort geändert.').then(() => setPw(''));
          }}
        >
          <input className="field" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" aria-label="Neues Passwort" />
          <button className="btn fill" type="submit" disabled={!pw}>
            Ändern
          </button>
        </form>
      </Row>
      <Row
        label="Zweiter Faktor"
        hint="Neue Anmeldungen brauchen dann einen Code aus der Fude-App auf deinem Handy. Melde dich vorher am Handy an."
      >
        <button
          className="switch"
          role="switch"
          aria-checked={!!profile?.mfa}
          aria-label="Zweiter Faktor"
          onClick={() => safe(() => setMfa(!profile?.mfa), profile?.mfa ? 'Zweiter Faktor aus.' : 'Zweiter Faktor an.')}
        />
      </Row>
    </>
  );
}

// ── Team ──────────────────────────────────────────────────────────────────

type TeamRow = { id: string; name: string; my_role: Role };
type MemberRow = { id: string; user_id: string; name: string; email: string; role: Role };

function Team({ ctx }: { ctx: Ctx }) {
  const teams = useWatch<TeamRow>(
    `SELECT w.id, w.name, m.role AS my_role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.kind = 'team' AND m.user_id = ? ORDER BY w.name`,
    [ctx.userId]
  );
  const [newName, setNewName] = useState('');

  return (
    <>
      <h2 className="serif">Team</h2>
      <p className="hint" style={{ marginBottom: 16 }}>
        Alles in einem Team sehen alle Mitglieder. Deine privaten Ordner bleiben nur bei dir.
      </p>
      {teams.map((t) => (
        <TeamBlock key={t.id} team={t} ctx={ctx} />
      ))}
      <form
        className="set-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          await createTeam(ctx.userId, newName.trim());
          setNewName('');
          toast('Team angelegt. Lade jetzt Leute ein.');
        }}
      >
        <div>
          <div className="set-label">Neues Team</div>
          <div className="hint">Bekommt gleich einen Ordner mit seinem Namen.</div>
        </div>
        <div className="set-ctl" style={{ display: 'flex', gap: 8 }}>
          <input className="field" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="z. B. Gründerzentrum" aria-label="Name des Teams" />
          <button className="btn dark" type="submit" disabled={!newName.trim()}>
            Anlegen
          </button>
        </div>
      </form>
    </>
  );
}

function TeamBlock({ team, ctx }: { team: TeamRow; ctx: Ctx }) {
  const members = useWatch<MemberRow>(
    'SELECT id, user_id, name, email, role FROM workspace_members WHERE workspace_id = ? ORDER BY role, name',
    [team.id]
  );
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRoleDraft] = useState<'editor' | 'viewer'>('editor');
  const owner = team.my_role === 'owner';

  const reload = () =>
    listInvites(team.id)
      .then(setInvites)
      .catch(() => setInvites(null));
  useEffect(() => {
    reload();
  }, [team.id]);

  return (
    <div className="team">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {owner ? (
          <input
            className="field team-name"
            defaultValue={team.name}
            onBlur={(e) => e.target.value.trim() && e.target.value !== team.name && renameWorkspace(team.id, e.target.value.trim())}
            aria-label="Name des Teams"
          />
        ) : (
          <h3 className="serif" style={{ fontSize: 22, margin: 0 }}>
            {team.name}
          </h3>
        )}
        <span className="hint">Du: {ROLE_LABEL[team.my_role]}</span>
      </div>

      {members.map((m) => (
        <div key={m.id} className="person">
          <span className="avatar small">{(m.name || m.email || '?').charAt(0).toUpperCase()}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            {m.name || m.email} <span className="hint">{m.email}</span>
          </span>
          {owner && m.user_id !== ctx.userId ? (
            <>
              <select className="field select" value={m.role} onChange={(e) => setRole(m.id, e.target.value as Role)} aria-label={`Rolle von ${m.name}`}>
                <option value="owner">Verwaltet</option>
                <option value="editor">Bearbeitet</option>
                <option value="viewer">Liest</option>
              </select>
              <button className="btn danger" onClick={() => removeMember(m.id)}>
                Entfernen
              </button>
            </>
          ) : (
            <span className="hint">{ROLE_LABEL[m.role]}</span>
          )}
        </div>
      ))}

      {invites && invites.length > 0 && (
        <>
          <h3 style={{ fontSize: 12, fontWeight: 500, color: 'var(--mute)', margin: '12px 0 4px' }}>Eingeladen</h3>
          {invites.map((i) => (
            <div key={i.id} className="person">
              <span className="avatar small" style={{ background: 'var(--fill)', color: 'var(--mute)' }}>
                @
              </span>
              <span style={{ flex: 1 }}>
                {i.email} <span className="hint">seit {ago(i.created_at)}</span>
              </span>
              <span className="hint">{ROLE_LABEL[i.role]}</span>
              {owner && (
                <button className="btn" onClick={() => cancelInvite(i.id).then(reload)}>
                  Zurückziehen
                </button>
              )}
            </div>
          ))}
        </>
      )}

      {owner ? (
        <form
          style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await invite(team.id, email, role);
              setEmail('');
              reload();
              toast('Eingeladen. Die Person tritt bei, sobald sie sich mit dieser E-Mail bei Fude anmeldet.');
            } catch (err) {
              toast(`Einladen ging nicht: ${(err as Error).message}`);
            }
          }}
        >
          <input
            className="field"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="E-Mail-Adresse"
            aria-label="E-Mail zum Einladen"
            style={{ flex: 1, minWidth: 200 }}
          />
          <select className="field select" value={role} onChange={(e) => setRoleDraft(e.target.value as 'editor' | 'viewer')} aria-label="Rolle">
            <option value="editor">Bearbeitet</option>
            <option value="viewer">Liest</option>
          </select>
          <button className="btn dark" type="submit">
            Einladen
          </button>
        </form>
      ) : (
        <button
          className="btn danger"
          style={{ marginTop: 12 }}
          onClick={async () => {
            const me = members.find((m) => m.user_id === ctx.userId);
            if (me) await removeMember(me.id);
            toast(`Du bist aus „${team.name}“ ausgetreten.`);
          }}
        >
          Team verlassen
        </button>
      )}
      {invites === null && owner && <p className="hint">Einladungen brauchen eine Verbindung.</p>}
    </div>
  );
}

// ── Geräte ────────────────────────────────────────────────────────────────

function Devices() {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [err, setErr] = useState('');
  const load = () =>
    listDevices()
      .then((r) => {
        setRows(r);
        setErr('');
      })
      .catch(() => setErr('Die Geräteliste braucht eine Verbindung.'));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <h2 className="serif">Geräte</h2>
      <p className="hint" style={{ marginBottom: 16 }}>
        Hier bist du angemeldet. Abmelden beendet die Anmeldung auf dem Gerät sofort.
      </p>
      {err && <p className="hint">{err}</p>}
      {rows?.map((d) => (
        <div key={d.session_id} className="person">
          <span style={{ flex: 1 }}>
            {d.device || 'Gerät'} {d.current && <span className="hint">(dieses Gerät)</span>}
            <br />
            <span className="hint">
              angemeldet {ago(d.created_at)} · zuletzt {ago(d.seen_at)}
            </span>
          </span>
          {!d.current && (
            <button className="btn danger" onClick={() => revokeDevice(d.session_id).then(load)}>
              Abmelden
            </button>
          )}
        </div>
      ))}
    </>
  );
}

// ── Öffentliche Links ─────────────────────────────────────────────────────

function Links() {
  const [cfg, set] = useState(getCfg());
  const pick = (linkDays: 7 | 30 | 0) => {
    setCfg({ linkDays });
    set(getCfg());
  };
  return (
    <>
      <h2 className="serif">Öffentliche Links</h2>
      <Row label="Gültigkeit für neue Links" hint="Ein Link gilt immer bis 0:00 Uhr des letzten Tags.">
        <div className="pills" role="radiogroup">
          {([
            [7, '7 Tage'],
            [30, '30 Tage'],
            [0, 'Unbegrenzt']
          ] as const).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={cfg.linkDays === v} className="pill-btn" onClick={() => pick(v)}>
              {l}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Recht" hint="Öffentliche Links sind immer nur zum Lesen, ohne Konto.">
        <span>Nur lesen</span>
      </Row>
    </>
  );
}

// ── Daten ─────────────────────────────────────────────────────────────────

function Data() {
  const [cfg, set] = useState(getCfg());
  const exportAll = async () => {
    const tables = ['workspaces', 'workspace_members', 'folders', 'pages', 'page_updates', 'tasks', 'shares', 'comments'];
    const out: Record<string, unknown[]> = {};
    for (const t of tables) out[t] = await db.getAll(`SELECT * FROM ${t}`);
    const blob = new Blob([JSON.stringify({ app: 'fude', exported_at: new Date().toISOString(), ...out }, null, 2)], {
      type: 'application/json'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fude-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <h2 className="serif">Daten</h2>
      <Row label="Alles exportieren" hint="Alle Seiten, Ordner und Aufgaben, die auf diesem Gerät liegen, als JSON-Datei.">
        <button className="btn fill" onClick={exportAll}>
          Exportieren
        </button>
      </Row>
      <Row label="Papierkorb automatisch leeren" hint="Seiten, die länger als 30 Tage im Papierkorb liegen, werden gelöscht.">
        <button
          className="switch"
          role="switch"
          aria-checked={cfg.autoTrash}
          aria-label="Papierkorb automatisch leeren"
          onClick={() => {
            setCfg({ autoTrash: !cfg.autoTrash });
            set(getCfg());
          }}
        />
      </Row>
    </>
  );
}
