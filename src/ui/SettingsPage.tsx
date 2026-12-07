import { initial, tone } from './people';
import { RoleSelect, ROLE_OPTS } from './DocChrome';
import { useEffect, useState } from 'react';
import { db } from '../lib/db';
import { createTeam } from '../lib/pages';
import {
  cancelInvite,
  deleteTeam,
  invite,
  leaveTeam,
  listDevices,
  listInvites,
  removeMember,
  renameWorkspace,
  revokeDevice,
  setMfa,
  setName,
  setPassword,
  setRole,
  testAuth,
  issueCode,
  rejectRequest,
  type Device,
  type Invite,
  type Role
} from '../lib/team';
import { deviceName, verifyCode } from '../lib/sync';
import { getCfg, setCfg } from './cfg';
import { ago, go, href, toast, useWatch } from './hooks';
import type { Ctx } from './platform';

const TABS = [
  ['account', 'Konto'],
  ['team', 'Team'],
  ['devices', 'Geräte'],
  ['links', 'Öffentliche Links'],
  ['data', 'Daten']
] as const;

/** Einstellungen im Startseiten-Rahmen, wie im Prototyp: links der Bereich, rechts die Bereichsliste. */
export function SettingsBody({ tab, ctx }: { tab: string; ctx: Ctx }) {
  const cur = TABS.some(([id]) => id === tab) ? tab : 'account';
  return (
    <>
      <button className="kl st-back" onClick={() => go(href.start())}>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
        Startseite
      </button>
      <h1 className="set-h1">Einstellungen</h1>
      <div className="set-grid">
        <section aria-live="polite" style={{ minWidth: 0 }}>
          {cur === 'account' && <Account ctx={ctx} />}
          {cur === 'team' && <Team ctx={ctx} />}
          {cur === 'devices' && <Devices />}
          {cur === 'links' && <Links />}
          {cur === 'data' && <Data />}
        </section>
        <nav className="set-nav" aria-label="Bereiche der Einstellungen">
          {TABS.map(([id, label]) => (
            <button key={id} className="st-ol set-tab" aria-current={cur === id} onClick={() => go(`#/settings/${id}`)}>
              <span className="set-bar" aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}

function Head({ children }: { children: React.ReactNode }) {
  return (
    <div className="set-head">
      <h2>{children}</h2>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="set-row2">
      <span className="set-lbl">
        <span className="set-l">{label}</span>
        {hint && <span className="set-h">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

function Seg<T extends string | number>({
  label,
  value,
  opts,
  onPick
}: {
  label: string;
  value: T;
  opts: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
}) {
  return (
    <div className="set-seg" role="radiogroup" aria-label={label}>
      {opts.map(([v, l]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} onClick={() => onPick(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

// ── Konto ─────────────────────────────────────────────────────────────────

function Account({ ctx }: { ctx: Ctx }) {
  const [profile] = useWatch<{ name: string; email: string; mfa: number }>('SELECT name, email, mfa FROM profiles WHERE id = ?', [ctx.userId]);
  const [name, setNameDraft] = useState(ctx.name);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState('');
  useEffect(() => setNameDraft(profile?.name ?? ctx.name), [profile?.name]);

  const safe = (f: () => Promise<void>, done: string) =>
    f()
      .then(() => toast(done))
      .catch((e) => toast(`Das hat nicht geklappt: ${e.message ?? e}`));

  return (
    <>
      <Head>Konto</Head>
      <div className="set-list">
        <Row label="Name" hint="So sehen dich die anderen">
          <input
            className="set-inline"
            value={name}
            size={Math.max(4, name.length)}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => name.trim() && name !== profile?.name && safe(() => setName(ctx.userId, name.trim()), 'Name gespeichert.')}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            aria-label="Name"
          />
        </Row>
        <Row label="E-Mail">
          <span className="set-val">{ctx.email}</span>
        </Row>
        <Row label="Passwort" hint={pwOpen ? 'Mindestens 8 Zeichen' : undefined}>
          {pwOpen ? (
            <form
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
              onSubmit={(e) => {
                e.preventDefault();
                if (pw.length < 8) return toast('Das Passwort braucht mindestens 8 Zeichen.');
                safe(() => setPassword(pw), 'Passwort geändert.').then(() => (setPw(''), setPwOpen(false)));
              }}
            >
              <input
                className="set-field"
                type="password"
                autoFocus
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (setPw(''), setPwOpen(false))}
                autoComplete="new-password"
                aria-label="Neues Passwort"
              />
              <button className="kb st-sbtn" type="submit" disabled={!pw}>
                Speichern
              </button>
            </form>
          ) : (
            <button className="kb st-sbtn" onClick={() => setPwOpen(true)}>
              Ändern
            </button>
          )}
        </Row>
        <TwoFactor on={!!profile?.mfa} userId={ctx.userId} />
      </div>
    </>
  );
}

function TwoFactor({ on, userId }: { on: boolean; userId: string }) {
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<'idle' | 'sent' | 'ok'>('idle');
  const [code, setCode] = useState('');

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!on) {
        // Ohne ein zweites angemeldetes Gerät (Handy) käme man auf neuen Geräten nicht mehr rein
        const devs = await listDevices();
        if (!devs.some((d) => !d.current)) {
          toast('Melde dich zuerst in der Fude-App auf deinem Handy an. Von dort kommt später der Code.');
          return;
        }
      }
      await setMfa(!on);
      toast(on ? 'Zwei-Faktor-Anmeldung aus.' : 'Zwei-Faktor-Anmeldung an. Teste sie am besten gleich einmal.');
      setTest('idle');
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    try {
      await testAuth(deviceName());
      setCode('');
      setTest('sent');
      toast('Anfrage ist unterwegs, schau aufs Handy.');
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    }
  };

  const check = async (c: string) => {
    try {
      const r = await verifyCode(c);
      if (r === 'ok') {
        setTest('ok');
        toast('Passt. So meldest du dich auf neuen Geräten an.');
      } else {
        setCode('');
        toast(
          r === 'wrong'
            ? 'Der Code stimmt nicht. Noch ein Versuch.'
            : r === 'expired'
              ? 'Der Code ist abgelaufen. Tipp am Handy noch einmal auf „Code zeigen“.'
              : r === 'rejected'
                ? 'Am Handy abgelehnt.'
                : 'Zu viele Fehlversuche. Schick eine neue Anfrage.'
        );
        if (r !== 'wrong' && r !== 'expired') setTest('idle');
      }
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    }
  };

  return (
    <>
      <Row label="Zwei-Faktor-Anmeldung" hint="Beim Anmelden auf einem neuen Gerät zusätzlich ein Code aus der Fude-App auf deinem Handy">
        <button className="k-sw" role="switch" aria-checked={on} aria-busy={busy} aria-label="Zwei-Faktor-Anmeldung" onClick={toggle} />
      </Row>
      {on && (
        <Row
          label="Anmeldung testen"
          hint={
            test === 'sent'
              ? 'Am Handy auf die Glocke tippen, „Code zeigen“ und den Code hier eingeben'
              : test === 'ok'
                ? 'Hat geklappt'
                : 'Schickt eine Anfrage ans Handy, ohne dich abzumelden'
          }
        >
          {test === 'sent' ? (
            <span className="set-acts">
              <input
                className="set-field set-code"
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  const c = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(c);
                  if (c.length === 6) check(c);
                }}
                onKeyDown={(e) => e.key === 'Escape' && setTest('idle')}
                placeholder="000000"
                aria-label="Code vom Handy"
              />
              <button className="kb st-sbtn" onClick={send}>
                Neu senden
              </button>
            </span>
          ) : test === 'ok' ? (
            <span className="set-live">funktioniert</span>
          ) : (
            <button className="kb st-sbtn" onClick={send}>
              Testen
            </button>
          )}
        </Row>
      )}
      <CodeRequests userId={userId} />
    </>
  );
}

type AuthReq = { id: string; device: string; status: string; created_at: string };

/** Anmelde-Anfragen anderer Geräte: Code hier zeigen (geht auch am Rechner, z. B. fürs Handy). */
function CodeRequests({ userId }: { userId: string }) {
  const reqs = useWatch<AuthReq>(
    "SELECT id, device, status, created_at FROM auth_reqs WHERE user_id = ? AND status IN ('pending', 'shown', 'locked') ORDER BY created_at DESC",
    [userId]
  );
  const [shown, setShown] = useState<{ id: string; code: string; until: number } | null>(null);
  const [, tick] = useState(0);
  const mine = `${deviceName()} · Test`;
  // Eigene Test-Anfrage und alte Anfragen (älter als 10 Min.) nicht anbieten
  const open = reqs.filter((r) => r.device !== mine && Date.now() - Date.parse(r.created_at) < 10 * 60000);

  useEffect(() => {
    if (!shown) return;
    const t = setInterval(() => {
      if (Date.now() > shown.until) setShown(null);
      tick((n) => n + 1);
    }, 500);
    return () => clearInterval(t);
  }, [shown]);

  const show = async (r: AuthReq) => {
    try {
      setShown({ id: r.id, code: await issueCode(r.id), until: Date.now() + 30000 });
    } catch (e) {
      toast(`Code geht gerade nicht: ${failed(e)}`);
    }
  };

  return (
    <>
      {open.map((r) => {
        const s = shown?.id === r.id ? shown : null;
        return (
          <Row
            key={r.id}
            label={s ? 'Diesen Code dort eingeben' : 'Anmeldung angefragt'}
            hint={
              s
                ? `${r.device || 'Ein Gerät'} · noch ${Math.max(0, Math.ceil((s.until - Date.now()) / 1000))} Sekunden`
                : `${r.device || 'Ein Gerät'} · ${ago(r.created_at)}`
            }
          >
            {s ? (
              <span className="set-acts">
                <span className="set-otp" aria-live="polite">
                  {s.code.slice(0, 3)} {s.code.slice(3)}
                </span>
                <button className="kb st-sbtn" onClick={() => setShown(null)}>
                  Fertig
                </button>
              </span>
            ) : (
              <span className="set-acts">
                <button
                  className="kb st-sbtn danger"
                  onClick={() =>
                    rejectRequest(r.id).then(
                      () => toast('Abgelehnt. Es wurde kein Code erzeugt.'),
                      (e) => toast(failed(e))
                    )
                  }
                >
                  Ablehnen
                </button>
                <button className="kb st-sbtn dark" onClick={() => show(r)}>
                  Code zeigen
                </button>
              </span>
            )}
          </Row>
        );
      })}
    </>
  );
}

// ── Team ──────────────────────────────────────────────────────────────────

type TeamRow = { id: string; name: string; my_role: Role };
type MemberRow = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  role: Role;
};

const TEAM_ROLES: [string, string, string][] = [['owner', 'verwaltet', 'Mitglieder, Einladungen und Name'], ...ROLE_OPTS];
const roleText = (r: string) => TEAM_ROLES.find((o) => o[0] === r)?.[1] ?? r;
const failed = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return /could not find the function|does not exist/i.test(m) ? 'Dafür fehlt auf dem Server noch die Datei 007_teams.sql.' : m;
};

function Team({ ctx }: { ctx: Ctx }) {
  const teams = useWatch<TeamRow>(
    `SELECT w.id, w.name, m.role AS my_role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.kind = 'team' AND m.user_id = ? ORDER BY w.name`,
    [ctx.userId]
  );
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Head>Team</Head>
      <p className="set-note" style={{ margin: '6px 12px 8px' }}>
        Alles in einem Team sehen alle Mitglieder. Deine privaten Ordner bleiben nur bei dir. Eingeladene bekommen die Einladung in ihren Eingang und
        entscheiden dort, ob sie beitreten. Wer noch kein Konto hat, sieht sie nach der ersten Anmeldung.
      </p>
      {teams.map((t) => (
        <TeamBlock key={t.id} team={t} ctx={ctx} />
      ))}
      <div className="set-team">
        <div className="set-list">
          <form
            className="set-row2"
            onSubmit={async (e) => {
              e.preventDefault();
              const n = newName.trim();
              if (!n || busy) return;
              setBusy(true);
              try {
                await createTeam(ctx.userId, n);
                setNewName('');
                toast(`Team „${n}“ angelegt. Lade jetzt Leute ein.`);
              } catch (err) {
                toast(`Anlegen ging nicht: ${failed(err)}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            <span className="set-lbl">
              <span className="set-l">{teams.length ? 'Weiteres Team' : 'Neues Team'}</span>
              <span className="set-h">Bekommt gleich einen Ordner mit seinem Namen</span>
            </span>
            <span className="set-acts">
              <input
                className="set-field"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="z. B. Gründerzentrum"
                aria-label="Name des Teams"
              />
              <button className="kb st-sbtn dark" type="submit" disabled={!newName.trim() || busy}>
                Anlegen
              </button>
            </span>
          </form>
        </div>
      </div>
    </>
  );
}

function TeamBlock({ team, ctx }: { team: TeamRow; ctx: Ctx }) {
  const members = useWatch<MemberRow>(
    "SELECT id, user_id, name, email, role FROM workspace_members WHERE workspace_id = ? ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, name",
    [team.id]
  );
  const [pages] = useWatch<{ n: number }>('SELECT count(*) AS n FROM pages WHERE workspace_id = ?', [team.id]);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [emails, setEmails] = useState('');
  const [role, setRoleDraft] = useState<'editor' | 'viewer'>('editor');
  const [name, setNameDraft] = useState(team.name);
  const [armed, setArmed] = useState<string | null>(null);
  const owner = team.my_role === 'owner';
  const owners = members.filter((m) => m.role === 'owner').length;

  useEffect(() => setNameDraft(team.name), [team.name]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const reload = () =>
    listInvites(team.id)
      .then(setInvites)
      .catch(() => setInvites(null));
  useEffect(() => {
    reload();
  }, [team.id]);

  const sendInvites = async () => {
    const list = Array.from(
      new Set(
        emails
          .split(/[\s,;]+/)
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      )
    );
    const bad = list.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (!list.length) return;
    if (bad.length) return toast(`Das sieht nicht nach einer E-Mail aus: ${bad.join(', ')}`);
    const known = new Set(members.map((m) => (m.email ?? '').toLowerCase()));
    const fresh = list.filter((x) => !known.has(x));
    let done = 0;
    for (const x of fresh) {
      try {
        await invite(team.id, x, role);
        done++;
      } catch (err) {
        const m = String((err as Error).message);
        if (!/duplicate|unique/i.test(m)) toast(`${x}: Einladen ging nicht (${m})`);
      }
    }
    setEmails('');
    reload();
    const skipped = list.length - fresh.length;
    if (done) toast(done === 1 ? `${fresh[0]} ist eingeladen.` : `${done} Personen sind eingeladen.`);
    else if (skipped) toast(skipped === 1 ? 'Diese Person ist schon im Team.' : 'Diese Personen sind schon im Team.');
  };

  const leave = async () => {
    try {
      await leaveTeam(team.id);
      toast(`Du bist aus „${team.name}“ ausgetreten.`);
    } catch (err) {
      toast(failed(err));
    }
  };
  const remove = async () => {
    try {
      const n = await deleteTeam(team.id);
      toast(n ? `„${team.name}“ gelöscht. ${n === 1 ? 'Die Seite liegt' : `Die ${n} Seiten liegen`} jetzt in „Aus ${team.name}“.` : `„${team.name}“ gelöscht.`);
    } catch (err) {
      toast(failed(err));
    }
  };

  return (
    <div className="set-team">
      <div className="set-team-h">
        {owner ? (
          <input
            className="set-inline set-team-name"
            value={name}
            size={Math.max(4, name.length)}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              const n = name.trim();
              if (!n) return setNameDraft(team.name);
              if (n !== team.name) renameWorkspace(team.id, n).then(() => toast('Teamname gespeichert.'));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') (setNameDraft(team.name), e.currentTarget.blur());
            }}
            aria-label="Name des Teams"
          />
        ) : (
          <h3 className="set-team-name">{team.name}</h3>
        )}
        <span className="set-h">
          {members.length} {members.length === 1 ? 'Mitglied' : 'Mitglieder'} · {pages?.n ?? 0} {pages?.n === 1 ? 'Seite' : 'Seiten'} · du{' '}
          {roleText(team.my_role)}
        </span>
      </div>

      <div className="set-list">
        {members.map((m) => {
          const t = tone(m.user_id);
          const me = m.user_id === ctx.userId;
          return (
            <div key={m.id} className="set-row2">
              <span className="set-who">
                <span className="kav30" style={{ background: t.bg, color: t.fg }} aria-hidden="true">
                  {initial(m.name || m.email || '?')}
                </span>
                <span className="set-lbl">
                  <span className="set-l">
                    {m.name || (m.email ?? '').split('@')[0] || 'Neues Mitglied'}
                    {me && <span className="set-h"> (du)</span>}
                  </span>
                  {m.email && <span className="set-h">{m.email}</span>}
                </span>
              </span>
              <span className="set-acts">
                {owner && !me ? (
                  <>
                    <RoleSelect
                      value={m.role}
                      opts={TEAM_ROLES}
                      label={`Rechte von ${m.name || m.email}`}
                      onPick={(v) => setRole(m.id, v as Role).then(() => toast(`${m.name || m.email} ${roleText(v)} jetzt.`))}
                    />
                    <button
                      className="kb st-sbtn danger"
                      onClick={() => {
                        if (armed !== m.id) return setArmed(m.id);
                        setArmed(null);
                        removeMember(m.id).then(() => toast(`${m.name || m.email} ist nicht mehr im Team.`));
                      }}
                    >
                      {armed === m.id ? 'Wirklich entfernen?' : 'Entfernen'}
                    </button>
                  </>
                ) : (
                  <span className="set-h">{roleText(m.role)}</span>
                )}
              </span>
            </div>
          );
        })}

        {invites?.map((i) => (
          <div key={i.id} className="set-row2">
            <span className="set-who">
              <span className="kav30 set-inv" aria-hidden="true">
                @
              </span>
              <span className="set-lbl">
                <span className="set-l">{i.email}</span>
                <span className="set-h">
                  eingeladen {ago(i.created_at)} · wartet auf Zusage · {roleText(i.role)}
                </span>
              </span>
            </span>
            {owner && (
              <button className="kb st-sbtn" onClick={() => cancelInvite(i.id).then(reload)}>
                Zurückziehen
              </button>
            )}
          </div>
        ))}

        {owner && (
          <form
            className="set-row2"
            onSubmit={(e) => {
              e.preventDefault();
              sendInvites();
            }}
          >
            <span className="set-lbl">
              <span className="set-l">Einladen</span>
              <span className="set-h">{invites === null ? 'Einladen braucht eine Verbindung' : 'Mehrere E-Mails mit Komma trennen'}</span>
            </span>
            <span className="set-acts">
              <input
                className="set-field"
                style={{ width: 240 }}
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
                placeholder="name@firma.de"
                aria-label="E-Mail-Adressen zum Einladen"
              />
              <RoleSelect value={role} opts={ROLE_OPTS} label="Rechte für die Einladung" onPick={(v) => setRoleDraft(v as 'editor' | 'viewer')} bordered />
              <button className="kb st-sbtn dark" type="submit" disabled={!emails.trim()}>
                Einladen
              </button>
            </span>
          </form>
        )}

        <div className="set-row2">
          <span className="set-lbl">
            <span className="set-l">{owner ? 'Team verlassen oder löschen' : 'Team verlassen'}</span>
            <span className="set-h">
              {owner && owners < 2
                ? 'Du bist der einzige Verwalter. Beim Löschen wandern alle Seiten in deinen Bereich.'
                : owner
                  ? 'Beim Löschen wandern alle Seiten in deinen Bereich.'
                  : 'Die Seiten bleiben im Team.'}
            </span>
          </span>
          <span className="set-acts">
            {!(owner && owners < 2) && (
              <button className="kb st-sbtn danger" onClick={() => (armed === 'leave' ? (setArmed(null), leave()) : setArmed('leave'))}>
                {armed === 'leave' ? 'Wirklich verlassen?' : 'Verlassen'}
              </button>
            )}
            {owner && (
              <button className="kb st-sbtn danger" onClick={() => (armed === 'delete' ? (setArmed(null), remove()) : setArmed('delete'))}>
                {armed === 'delete' ? 'Wirklich löschen?' : 'Team löschen'}
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

// ── Geräte ────────────────────────────────────────────────────────────────

function Devices() {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [err, setErr] = useState('');
  const [armed, setArmed] = useState(false);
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
  const others = rows?.filter((d) => !d.current) ?? [];
  return (
    <>
      <Head>Geräte</Head>
      <div className="set-list">
        {err && <Row label="Keine Verbindung" hint={err} />}
        {rows?.map((d) => (
          <Row key={d.session_id} label={d.device || 'Gerät'} hint={d.current ? 'Dieses Gerät' : `angemeldet ${ago(d.created_at)} · zuletzt ${ago(d.seen_at)}`}>
            {d.current ? (
              <span className="set-live">gerade aktiv</span>
            ) : (
              <button className="kb st-sbtn" style={{ color: '#B3261E' }} onClick={() => revokeDevice(d.session_id).then(load)}>
                Abmelden
              </button>
            )}
          </Row>
        ))}
        {others.length > 0 && (
          <Row label="Überall sonst abmelden" hint="Zum Beispiel, wenn ein Handy verloren gegangen ist">
            <button
              className="kb st-sbtn"
              style={{ color: '#B3261E', fontWeight: armed ? 600 : 400 }}
              onClick={async () => {
                if (!armed) {
                  setArmed(true);
                  setTimeout(() => setArmed(false), 4000);
                  return;
                }
                setArmed(false);
                for (const d of others) await revokeDevice(d.session_id).catch(() => undefined);
                load();
                toast('Auf allen anderen Geräten abgemeldet.');
              }}
            >
              {armed ? 'Wirklich abmelden?' : 'Abmelden'}
            </button>
          </Row>
        )}
      </div>
    </>
  );
}

// ── Öffentliche Links ─────────────────────────────────────────────────────

function Links() {
  const [cfg, set] = useState(getCfg());
  return (
    <>
      <Head>Öffentliche Links</Head>
      <div className="set-list">
        <Row label="Gültig" hint="Wie lange ein neuer Link funktioniert">
          <Seg
            label="Gültigkeit"
            value={cfg.linkDays}
            opts={
              [
                [7, '7 Tage'],
                [30, '30 Tage'],
                [0, 'Unbegrenzt']
              ] as const
            }
            onPick={(linkDays) => {
              setCfg({ linkDays });
              set(getCfg());
            }}
          />
        </Row>
        <Row label="Recht" hint="Kommentieren und Bearbeiten nur mit Konto">
          <Seg label="Recht" value="read" opts={[['read', 'Lesen']] as const} onPick={() => undefined} />
        </Row>
      </div>
      <p className="set-note">Gilt für neue Links. Jeden Link kannst du im Dokument einzeln ändern.</p>
    </>
  );
}

// ── Daten ─────────────────────────────────────────────────────────────────

function Data() {
  const [cfg, set] = useState(getCfg());
  const [exp, setExp] = useState<'idle' | 'busy' | 'done'>('idle');
  const exportAll = async () => {
    if (exp === 'busy') return;
    setExp('busy');
    try {
      await runExport();
      setExp('done');
      setTimeout(() => setExp('idle'), 4000);
    } catch (e) {
      setExp('idle');
      toast(`Export hat nicht geklappt: ${(e as Error).message}`);
    }
  };
  const runExport = async () => {
    const tables = ['workspaces', 'workspace_members', 'folders', 'pages', 'page_updates', 'tasks', 'shares', 'comments'];
    const out: Record<string, unknown[]> = {};
    for (const t of tables) out[t] = await db.getAll(`SELECT * FROM ${t}`);
    const blob = new Blob([JSON.stringify({ app: 'fude', exported_at: new Date().toISOString(), ...out }, null, 2)], {
      type: 'application/json'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const file = `fude-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    const n = (out.pages as unknown[]).length;
    toast(`Export fertig: ${n} ${n === 1 ? 'Seite' : 'Seiten'} in „${file}“, gespeichert im Download-Ordner.`);
  };
  return (
    <>
      <Head>Daten</Head>
      <div className="set-list">
        <Row label="Alles exportieren" hint="Alle Seiten, Ordner und Einstellungen als eine Datei">
          <button className="kb st-sbtn" onClick={exportAll} disabled={exp === 'busy'} aria-live="polite">
            {exp === 'busy' ? 'Exportiere …' : exp === 'done' ? 'Exportiert ✓' : 'Exportieren'}
          </button>
        </Row>
        <Row label="Papierkorb automatisch leeren" hint="Was länger als 30 Tage drin liegt, wird endgültig gelöscht">
          <button
            className="k-sw"
            role="switch"
            aria-checked={cfg.autoTrash}
            aria-label="Papierkorb automatisch leeren"
            onClick={() => {
              setCfg({ autoTrash: !cfg.autoTrash });
              set(getCfg());
            }}
          />
        </Row>
      </div>
    </>
  );
}
