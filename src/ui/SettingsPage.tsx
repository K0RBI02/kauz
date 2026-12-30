import { initial, tone } from './people';
import { RoleSelect, ROLE_OPTS } from './DocChrome';
import { useEffect, useState } from 'react';
import { db } from '../lib/db';
import { createTeam } from '../lib/pages';
import {
  cancelInvite,
  deleteTeam,
  enrollApp,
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
  listTrusted,
  setTrust,
  trustedSessions,
  newRecoveryCodes,
  recoveryLeft,
  untrust,
  type Trusted,
  type Device,
  type Invite,
  type Role
} from '../lib/team';
import { deviceName, forgetTrustHere, supabase, trustThisDevice } from '../lib/sync';
import { ensureNotify, isAndroid, isApp, isDesktopApp } from '../lib/system';
import { AUTO_TRASH, deviceSetting, setAutoTrash } from '../lib/trash';
import { invoke } from '@tauri-apps/api/core';
import { AGENT_URL, agentLinks, cutAgentLink, linkName, useAgentReady, useServer, type AgentLink } from '../lib/agent';
import { useRules } from '../lib/company';
import { AgentRows } from './agent';
import { RequestRow, useRequests } from './requests';
import { getCfg, setCfg, SHARE_BASE } from './cfg';
import { ago, go, href, toast, useWatch } from './hooks';
import type { Ctx } from './platform';

const TABS = [
  ['account', 'Konto'],
  ['team', 'Team'],
  ['devices', 'Geräte'],
  ['app', 'Diese App'],
  ['claude', 'Agenten'],
  ['links', 'Öffentliche Links'],
  ['data', 'Daten']
] as const;

/** Einstellungen im Startseiten-Rahmen, wie im Prototyp: links der Bereich, rechts die Bereichsliste. */
export function SettingsBody({ tab, ctx }: { tab: string; ctx: Ctx }) {
  // In a company account, the administration takes care of groups. Guests of a company still have teams of their own
  const [company] = useWatch<{ id: string }>("SELECT id FROM workspaces WHERE owner_id = ? AND kind = 'personal' AND company_id IS NOT NULL LIMIT 1", [
    ctx.userId
  ]);
  const agent = useAgentReady();
  const rules = useRules(!!company);
  const tabs = TABS.filter(([id]) => (id !== 'links' || SHARE_BASE) && (id !== 'team' || !company) && (id !== 'claude' || (agent && (!company || rules?.agents))));
  const cur = tabs.some(([id]) => id === tab) ? tab : 'account';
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
          {cur === 'devices' && <Devices ctx={ctx} />}
          {cur === 'app' && <AppTab />}
          {cur === 'claude' && <Agents />}
          {cur === 'links' && <Links />}
          {cur === 'data' && <Data ctx={ctx} />}
        </section>
        <nav className="set-nav" aria-label="Bereiche der Einstellungen">
          {tabs.map(([id, label]) => (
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

export function Head({ children }: { children: React.ReactNode }) {
  return (
    <div className="set-head">
      <h2>{children}</h2>
    </div>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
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

type TestReq = { id: string; status: string; num: number | null };

/** Zwei-Faktor-Anmeldung wie bei großen Anbietern: Gerät bestätigen, Authenticator-App, Wiederherstellungscodes, vertraute Geräte. */
function TwoFactor({ on, userId }: { on: boolean; userId: string }) {
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [factor, setFactor] = useState<{ id: string } | null>(null);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [appCode, setAppCode] = useState('');
  const [removing, setRemoving] = useState(false);
  const [trusted, setTrusted] = useState<Trusted[]>([]);
  const [testing, setTesting] = useState(false);
  const mineTest = `${deviceName()} · Test`;
  const [test] = useWatch<TestReq>('SELECT id, status, num FROM auth_reqs WHERE user_id = ? AND device = ? ORDER BY created_at DESC LIMIT 1', [
    userId,
    mineTest
  ]);
  const { items } = useRequests(userId);
  const logins = items.filter((r) => r.type === 'login');

  const loadFactor = () =>
    supabase.auth.mfa
      .listFactors()
      .then(({ data }) => setFactor(data?.totp?.find((f) => f.status === 'verified') ?? null))
      .catch(() => undefined);
  const loadRest = () => {
    recoveryLeft()
      .then(setLeft)
      .catch(() => setLeft(null));
    listTrusted()
      .then(setTrusted)
      .catch(() => setTrusted([]));
  };
  useEffect(() => {
    loadFactor();
    loadRest();
  }, [on]);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!on) {
        // Ohne zweites angemeldetes Gerät oder Authenticator-App sperrt man sich aus
        const devs = await listDevices();
        if (!factor && !devs.some((d) => !d.current)) {
          toast('Richte zuerst die Authenticator-App ein oder melde dich auf deinem Handy an. Sonst kannst du die Anmeldung nicht bestätigen.');
          return;
        }
      }
      await setMfa(!on);
      if (!on) {
        // Gleich Wiederherstellungscodes erzeugen, wie bei großen Anbietern
        setCodes(await newRecoveryCodes().catch(() => null));
        toast('Zwei-Faktor-Anmeldung an. Sichere dir jetzt die Wiederherstellungscodes.');
      } else toast('Zwei-Faktor-Anmeldung aus.');
      loadRest();
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const startEnroll = async () => {
    try {
      setEnroll(await enrollApp());
      setAppCode('');
    } catch (e) {
      toast(`Einrichten geht gerade nicht: ${failed(e)}`);
    }
  };

  const confirmApp = async (c: string) => {
    const id = removing ? factor?.id : enroll?.id;
    if (!id) return;
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code: c });
    if (error) {
      setAppCode('');
      return toast('Der Code stimmt nicht. Nimm den aktuellen aus der App.');
    }
    if (removing) {
      const r = await supabase.auth.mfa.unenroll({ factorId: id });
      if (r.error) return toast(`Entfernen ging nicht: ${r.error.message}`);
      setRemoving(false);
      toast('Authenticator-App entfernt.');
    } else {
      setEnroll(null);
      toast('Authenticator-App eingerichtet. Beim Anmelden kannst du jetzt ihren Code nehmen.');
    }
    setAppCode('');
    loadFactor();
  };

  const codeInput = (
    <input
      className="set-field set-code"
      autoFocus
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={appCode}
      onChange={(e) => {
        const c = e.target.value.replace(/\D/g, '').slice(0, 6);
        setAppCode(c);
        if (c.length === 6) confirmApp(c);
      }}
      onKeyDown={(e) => e.key === 'Escape' && (setEnroll(null), setRemoving(false))}
      placeholder="000000"
      aria-label="Code aus der Authenticator-App"
    />
  );

  const sendTest = async () => {
    try {
      await testAuth(deviceName());
      setTesting(true);
      toast('Anfrage ist unterwegs. Schau auf dein anderes Gerät.');
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    }
  };
  const testOpen = testing && test && ['pending', 'shown', 'locked'].includes(test.status);

  return (
    <>
      <Row label="Zwei-Faktor-Anmeldung" hint="Auf einem neuen Gerät fragt Kauz nach dem Passwort zusätzlich nach einer Bestätigung">
        <button className="k-sw" role="switch" aria-checked={on} aria-busy={busy} aria-label="Zwei-Faktor-Anmeldung" onClick={toggle} />
      </Row>

      <Row label="Bestätigen auf einem anderen Gerät" hint="Das neue Gerät zeigt eine Zahl, du tippst sie im Eingang deines Handys oder Rechners an">
        <span className="set-live">immer dabei</span>
      </Row>

      {enroll ? (
        <div className="set-row2 set-enroll">
          <img className="set-qr" src={enroll.qr} alt="QR-Code für die Authenticator-App" width={148} height={148} />
          <span className="set-lbl">
            <span className="set-l">Authenticator-App einrichten</span>
            <span className="set-h">
              1. QR-Code mit der App scannen (Google Authenticator, Microsoft Authenticator, 1Password …). Geht kein Scan, diesen Schlüssel eintippen:
            </span>
            <code className="set-secret">{enroll.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            <span className="set-h">2. Den 6-stelligen Code aus der App hier eingeben:</span>
            <span className="set-acts" style={{ marginTop: 4 }}>
              {codeInput}
              <button className="kb st-sbtn" onClick={() => setEnroll(null)}>
                Abbrechen
              </button>
            </span>
          </span>
        </div>
      ) : (
        <Row
          label="Authenticator-App"
          hint={
            removing
              ? 'Zum Entfernen einmal den aktuellen Code aus der App eingeben'
              : factor
                ? 'Eingerichtet · beim Anmelden „Code aus der Authenticator-App“ wählen'
                : 'Codes aus einer App, funktioniert auch ohne Internet am Handy'
          }
        >
          {removing ? (
            <span className="set-acts">
              {codeInput}
              <button className="kb st-sbtn" onClick={() => setRemoving(false)}>
                Abbrechen
              </button>
            </span>
          ) : factor ? (
            <button className="kb st-sbtn danger" onClick={() => (setAppCode(''), setRemoving(true))}>
              Entfernen
            </button>
          ) : (
            <button className="kb st-sbtn" onClick={startEnroll}>
              Einrichten
            </button>
          )}
        </Row>
      )}

      {codes ? (
        <div className="set-row2 set-enroll">
          <span className="set-lbl">
            <span className="set-l">Deine Wiederherstellungscodes</span>
            <span className="set-h">
              Jeder Code funktioniert einmal, falls du kein Gerät zur Hand hast. Speicher sie an einem sicheren Ort (Passwort-Manager, ausgedruckt). Du siehst
              sie nur jetzt.
            </span>
            <span className="set-codes">
              {codes.map((c) => (
                <code key={c}>{c}</code>
              ))}
            </span>
            <span className="set-acts" style={{ marginTop: 6 }}>
              <button
                className="kb st-sbtn"
                onClick={() =>
                  navigator.clipboard.writeText(`Kauz – Wiederherstellungscodes\n\n${codes.join('\n')}\n`).then(
                    () => toast('Codes kopiert.'),
                    () => toast('Kopieren ging nicht, schreib sie bitte ab.')
                  )
                }
              >
                Kopieren
              </button>
              <button className="kb st-sbtn dark" onClick={() => (setCodes(null), loadRest())}>
                Gesichert
              </button>
            </span>
          </span>
        </div>
      ) : (
        <Row
          label="Wiederherstellungscodes"
          hint={
            left == null
              ? 'Für den Notfall ohne Gerät'
              : left
                ? `${left} von 10 übrig · für den Notfall ohne Gerät`
                : 'Noch keine erzeugt · für den Notfall ohne Gerät'
          }
        >
          <button
            className="kb st-sbtn"
            onClick={() =>
              newRecoveryCodes().then(
                (c) => setCodes(c),
                (e) => toast(failed(e))
              )
            }
          >
            {left ? 'Neue erzeugen' : 'Erzeugen'}
          </button>
        </Row>
      )}

      <Row
        label="Vertrauenswürdige Geräte"
        hint={trusted.length ? 'Fragen 30 Tage lang nicht nach, auch nach Ab- und Anmelden' : 'Beim Anmelden „Diesem Gerät vertrauen“ anhaken'}
      >
        {trusted.length > 1 && (
          <button
            className="kb st-sbtn danger"
            onClick={() =>
              untrust(null).then(
                () => (forgetTrustHere(userId), loadRest()),
                (e) => toast(failed(e))
              )
            }
          >
            Allen entziehen
          </button>
        )}
      </Row>
      {trusted.map((t) => (
        <div key={t.id} className="set-row2 set-sub">
          <span className="set-lbl">
            <span className="set-l">{t.device || 'Gerät'}</span>
            <span className="set-h">
              zuletzt {ago(t.last_used)} · bis {new Date(t.expires_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}
            </span>
          </span>
          <button className="kb st-sbtn" onClick={() => untrust(t.id).then(loadRest, (e) => toast(failed(e)))}>
            Entfernen
          </button>
        </div>
      ))}

      {on && (
        <Row
          label="Anmeldung testen"
          hint={
            testOpen
              ? test?.num != null
                ? `Tippe auf deinem anderen Gerät im Eingang auf ${test.num}`
                : 'Bestätige auf deinem anderen Gerät im Eingang'
              : testing && test?.status === 'ok'
                ? 'Hat geklappt'
                : testing && test?.status === 'rejected'
                  ? 'Abgelehnt oder falsche Zahl getippt'
                  : 'Schickt eine Anfrage an dein anderes Gerät, ohne dich abzumelden'
          }
        >
          {testOpen ? (
            <span className="set-otp">{test?.num ?? '··'}</span>
          ) : testing && test?.status === 'ok' ? (
            <span className="set-live">funktioniert</span>
          ) : (
            <button className="kb st-sbtn" onClick={sendTest}>
              {testing ? 'Noch mal' : 'Testen'}
            </button>
          )}
        </Row>
      )}

      {logins.map((r) => (
        <RequestRow key={r.key} r={r} reload={() => undefined} />
      ))}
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

// ── Agents ────────────────────────────────────────────────────────────────

function Agents() {
  const both = useServer() >= 21;
  const [links, setLinks] = useState<AgentLink[]>([]);
  const load = () => agentLinks().then(setLinks, () => undefined);
  useEffect(() => {
    load();
    // Connecting happens in the browser, this shows it when coming back
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, []);
  return (
    <>
      <Head>Agenten</Head>
      <div className="set-list">
        <Row label="Adresse" hint={both ? 'In Claude oder ChatGPT als eigenen Connector (MCP) eintragen' : 'In Claude unter Einstellungen → Connectors als eigenen Connector eintragen'}>
          <button
            className="kb st-sbtn"
            onClick={() =>
              navigator.clipboard.writeText(AGENT_URL).then(
                () => toast('Adresse kopiert.'),
                () => toast(AGENT_URL)
              )
            }
          >
            Kopieren
          </button>
        </Row>
        {links.map((l) => (
          <Row key={l.id} label={linkName(l)} hint={`Verbunden seit ${new Date(l.created_at).toLocaleDateString('de-DE')} · zuletzt ${ago(l.last_at)}`}>
            <button
              className="kb st-sbtn danger"
              onClick={() =>
                cutAgentLink(l.id).then(
                  () => (toast('Getrennt.'), load()),
                  (e) => toast(`Das hat nicht geklappt: ${failed(e)}`)
                )
              }
            >
              Trennen
            </button>
          </Row>
        ))}
      </div>
    </>
  );
}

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
  const [area] = useWatch<{ agent: number | null }>('SELECT agent FROM workspaces WHERE id = ?', [team.id]);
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

        <AgentRows ws={team.id} here={area?.agent} may={owner} company={false} className="set-row2" />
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

        {owner && <AutoTrash workspaceId={team.id} hint="Was länger als 30 Tage drin liegt, wird für alle endgültig gelöscht" />}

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

function Devices({ ctx }: { ctx: Ctx }) {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [trusted, setTrustedIds] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [armed, setArmed] = useState(false);
  const load = () => {
    listDevices()
      .then((r) => {
        setRows(r);
        setErr('');
      })
      .catch(() => setErr('Die Geräteliste braucht eine Verbindung.'));
    trustedSessions()
      .then((ids) => setTrustedIds(new Set(ids)))
      .catch(() => undefined);
  };
  useEffect(() => {
    load();
  }, []);
  const others = rows?.filter((d) => !d.current) ?? [];

  const flip = async (d: Device) => {
    const on = !trusted.has(d.session_id);
    try {
      await setTrust(d.session_id, on);
      if (d.current) {
        if (on) await trustThisDevice(ctx.userId);
        else forgetTrustHere(ctx.userId);
      }
      toast(
        on
          ? d.current
            ? 'Dieses Gerät ist vertrauenswürdig. 30 Tage keine Bestätigung mehr.'
            : `${d.device || 'Das Gerät'} ist vertrauenswürdig, sobald es das nächste Mal startet.`
          : `${d.device || 'Das Gerät'} fragt wieder nach der Bestätigung.`
      );
      load();
    } catch (e) {
      toast(`Das hat nicht geklappt: ${failed(e)}`);
    }
  };

  return (
    <>
      <Head>Geräte</Head>
      <p className="set-note" style={{ margin: '6px 12px 8px' }}>
        Vertrauenswürdige Geräte fragen bei eingeschalteter Zwei-Faktor-Anmeldung 30 Tage lang nicht nach einer Bestätigung, auch nach Ab- und Anmelden. Wer ein
        Gerät abmeldet, nimmt ihm auch das Vertrauen.
      </p>
      <div className="set-list">
        {err && <Row label="Keine Verbindung" hint={err} />}
        {rows?.map((d) => {
          const tr = trusted.has(d.session_id);
          return (
            <Row
              key={d.session_id}
              label={d.device || 'Gerät'}
              hint={`${d.current ? 'Dieses Gerät' : `angemeldet ${ago(d.created_at)} · zuletzt ${ago(d.seen_at)}`}${tr ? ' · vertrauenswürdig' : ''}`}
            >
              <span className="set-acts">
                <label className="set-trust" title="30 Tage keine Bestätigung beim Anmelden">
                  <span>Vertrauen</span>
                  <button className="k-sw" role="switch" aria-checked={tr} aria-label={`${d.device || 'Gerät'} vertrauen`} onClick={() => flip(d)} />
                </label>
                {d.current ? (
                  <span className="set-live">gerade aktiv</span>
                ) : (
                  <button className="kb st-sbtn danger" onClick={() => revokeDevice(d.session_id).then(load)}>
                    Abmelden
                  </button>
                )}
              </span>
            </Row>
          );
        })}
        {others.length > 0 && (
          <Row label="Überall sonst abmelden" hint="Zum Beispiel, wenn ein Handy verloren gegangen ist. Nimmt den Geräten auch das Vertrauen.">
            <button
              className="kb st-sbtn danger"
              style={{ fontWeight: armed ? 600 : 400 }}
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

function AppTab() {
  const [cfg, set] = useState(getCfg());
  const [auto, setAuto] = useState<boolean | null>(null);
  const [perm, setPerm] = useState<boolean | null>(null);
  const desk = isDesktopApp();

  useEffect(() => {
    if (desk) import('@tauri-apps/plugin-autostart').then((a) => a.isEnabled()).then(setAuto, () => setAuto(null));
    ensureNotify().then(setPerm);
  }, []);

  const patch = (p: Partial<typeof cfg>) => {
    setCfg(p);
    set(getCfg());
  };

  return (
    <>
      <Head>Diese App</Head>
      <div className="set-list">
        <Row
          label="Mitteilungen"
          hint={
            !isApp()
              ? 'Nur in der installierten App'
              : perm === false && cfg.notify
                ? 'Vom System blockiert. In den Systemeinstellungen für Kauz erlauben.'
                : 'Erwähnungen, Anmelde-Anfragen und Team-Einladungen, wenn Kauz im Hintergrund ist'
          }
        >
          <button
            className="k-sw"
            role="switch"
            aria-checked={cfg.notify}
            aria-label="Mitteilungen"
            disabled={!isApp()}
            onClick={async () => {
              patch({ notify: !cfg.notify });
              if (!cfg.notify) setPerm(await ensureNotify(true));
            }}
          />
        </Row>
        {desk && (
          <>
            <Row label="Mit dem System starten" hint="Kauz startet beim Anmelden am PC unsichtbar im Infobereich">
              <button
                className="k-sw"
                role="switch"
                aria-checked={!!auto}
                aria-label="Mit dem System starten"
                disabled={auto === null}
                onClick={async () => {
                  const a = await import('@tauri-apps/plugin-autostart');
                  if (auto) await a.disable();
                  else await a.enable();
                  setAuto(await a.isEnabled());
                }}
              />
            </Row>
            <Row
              label="Beim Schließen weiterlaufen"
              hint="Das Fenster verschwindet in den Infobereich, Mitteilungen kommen weiter. Beenden über das Kauz-Symbol dort."
            >
              <button
                className="k-sw"
                role="switch"
                aria-checked={cfg.closeToTray}
                aria-label="Beim Schließen weiterlaufen"
                onClick={() => {
                  patch({ closeToTray: !cfg.closeToTray });
                  invoke('set_close_to_tray', { on: !cfg.closeToTray }).catch(() => undefined);
                }}
              />
            </Row>
            <Row label="Schnellnotiz von überall" hint="Holt Kauz nach vorn und legt eine neue Notiz an, auch wenn Kauz im Hintergrund ist">
              <span className="set-keys">
                <kbd>Strg</kbd> <kbd>Alt</kbd> <kbd>N</kbd>
              </span>
            </Row>
            <Row label="Vollbild" hint="Ein- und ausschalten">
              <span className="set-keys">
                <kbd>F11</kbd>
              </span>
            </Row>
          </>
        )}
        {isAndroid() && (
          <Row
            label="Am Handy"
            hint="Lange aufs Kauz-Symbol drücken: Schnellnotiz oder Protokoll aufnehmen. Text aus anderen Apps über „Teilen“ → Kauz als Notiz speichern."
          />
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

function AutoTrash({ workspaceId, hint }: { workspaceId: string; hint: string }) {
  const [, redraw] = useState(0);
  const [row] = useWatch<{ auto: number }>(`SELECT ${AUTO_TRASH} AS auto FROM workspaces w WHERE w.id = ?`, [deviceSetting(), workspaceId]);
  const on = !!(row?.auto ?? 1);
  return (
    <Row label="Papierkorb automatisch leeren" hint={hint}>
      <button
        className="k-sw"
        role="switch"
        aria-checked={on}
        aria-label="Papierkorb automatisch leeren"
        onClick={() => setAutoTrash(workspaceId, !on).then(() => redraw((n) => n + 1))}
      />
    </Row>
  );
}

function Data({ ctx }: { ctx: Ctx }) {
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
    const blob = new Blob([JSON.stringify({ app: 'kauz', exported_at: new Date().toISOString(), ...out }, null, 2)], {
      type: 'application/json'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const file = `kauz-export-${new Date().toISOString().slice(0, 10)}.json`;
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
        <AutoTrash workspaceId={ctx.workspaceId} hint="Was länger als 30 Tage drin liegt, wird endgültig gelöscht" />
      </div>
    </>
  );
}
