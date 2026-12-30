import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useServer } from '../lib/agent';
import {
  addSystemFolder,
  addToGroup,
  cancelCompanyInvite,
  createGroup,
  deleteGroup,
  deleteGroupFolder,
  invitePerson,
  joinLink,
  myCompany,
  needsFactor,
  overview,
  removeFromGroup,
  removeGuest,
  renameGroup,
  renameGroupFolder,
  setAdmin,
  setBlocked,
  setCompany,
  setLead,
  sweep,
  type Group,
  type Overview,
  type Person
} from '../lib/company';
import { signOut, supabase } from '../lib/sync';
import { enrollApp } from '../lib/team';
import { Splash } from '../components/Splash';
import { Wordmark } from '../components/Wordmark';
import { SHARE_BASE } from './cfg';
import { Armed, Lock } from './group';
import { ago, go, href, toast, Toaster } from './hooks';
import { initial, tone } from './people';
import { Head, Row } from './SettingsPage';

const TABS = [
  ['people', 'Mitarbeiter'],
  ['groups', 'Gruppen'],
  ['rules', 'Firma und Regeln'],
  ['log', 'Verlauf']
] as const;

const failed = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  if (/fetch|network|load failed/i.test(m)) return 'Keine Verbindung. Dafür braucht es Internet.';
  if (/could not find the function/i.test(m)) return 'Der Server kennt Firmen noch nicht (016_company_guests.sql fehlt).';
  return m;
};

const leave = () => {
  go(href.start());
  signOut();
};

/** `act` runs a change and shows the new state. True if it worked. */
type Act = (f: () => Promise<unknown>, done?: string) => Promise<boolean>;
type Props = { o: Overview; act: Act; me: string };

/** The administration of a company: people, groups and rules, but no content. */
export function AdminPage({ tab, userId }: { tab: string; userId: string }) {
  const [state, setState] = useState<'load' | 'factor' | 'none' | 'ok' | 'error'>('load');
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState('');

  const swept = useRef(false);
  const load = useCallback(async () => {
    try {
      if (!swept.current) await sweep();
      swept.current = true;
      setO(await overview());
      setState('ok');
    } catch (e) {
      if (needsFactor(e)) return setState('factor');
      const mine = await myCompany().catch(() => undefined);
      if (mine === undefined) {
        setErr(failed(e));
        setState('error');
      } else setState(mine?.admin ? 'error' : 'none');
      setErr(failed(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act: Act = async (f, done) => {
    try {
      await f();
      if (done) toast(done);
      await load();
      return true;
    } catch (e) {
      if (needsFactor(e)) setState('factor');
      else toast(failed(e));
      return false;
    }
  };

  let body: ReactNode;
  if (state === 'load') return <Splash />;
  if (state === 'factor') body = <Confirm onDone={load} />;
  else if (state === 'none')
    body = (
      <Note title="Kein Zugang zur Administration">
        <p className="tfa-txt">Dieses Konto gehört nicht zur Administration einer Firma.</p>
      </Note>
    );
  else if (state === 'error' || !o)
    body = (
      <Note title="Das hat nicht geklappt">
        <p className="tfa-txt">{err}</p>
        <button className="btn dark tfa-main" type="button" onClick={load}>
          Noch einmal versuchen
        </button>
      </Note>
    );
  else {
    const cur = TABS.some(([id]) => id === tab) ? tab : 'people';
    const props = { o, act, me: userId };
    body = (
      <div className="adm">
        <header className="adm-top">
          <div>
            <span className="set-h">Administration</span>
            <h1 className="set-h1">{o.company.name}</h1>
          </div>
          <span className="set-acts">
            <button className="kb st-sbtn" onClick={() => go(href.start())}>
              Zu meinen Dokumenten
            </button>
            <button className="kb st-sbtn" onClick={leave}>
              Abmelden
            </button>
          </span>
        </header>
        <div className="set-grid">
          <section style={{ minWidth: 0 }}>
            {cur === 'people' && <People {...props} />}
            {cur === 'groups' && <Groups {...props} />}
            {cur === 'rules' && <Rules {...props} />}
            {cur === 'log' && <Log {...props} />}
          </section>
          <nav className="set-nav" aria-label="Bereiche der Administration">
            {TABS.map(([id, label]) => (
              <button key={id} className="st-ol set-tab" aria-current={cur === id} onClick={() => go(`#/admin/${id}`)}>
                <span className="set-bar" aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
        </div>
      </div>
    );
  }
  return (
    <>
      {body}
      <Toaster />
    </>
  );
}

// ── Before it opens ───────────────────────────────────────────────────────

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="login">
      <form className="tfa" onSubmit={(e) => e.preventDefault()}>
        <Wordmark style={{ fontSize: 34, marginBottom: 6 }} />
        <h1 className="serif" style={{ fontSize: 28 }}>
          {title}
        </h1>
        {children}
        <div className="tfa-links">
          <button type="button" className="tfa-link" onClick={() => go(href.start())}>
            Zu meinen Dokumenten
          </button>
          <button type="button" className="tfa-link" onClick={leave}>
            Abmelden
          </button>
        </div>
      </form>
    </div>
  );
}

/** Code from the authenticator app. Sets one up first if there is none yet. */
function Confirm({ onDone }: { onDone: () => Promise<void> }) {
  const [factor, setFactor] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const started = useRef(false);

  const prepare = async () => {
    setErr('');
    try {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      const f = data.totp.find((x) => x.status === 'verified');
      if (f) return setFactor(f.id);
      const e = await enrollApp();
      setSetup(e);
      setFactor(e.id);
    } catch (e) {
      setErr(failed(e));
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    prepare();
  }, []);

  const check = async (c: string) => {
    if (!factor || busy) return;
    setBusy(true);
    setErr('');
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor, code: c });
      if (error) throw error;
      await onDone();
    } catch (e) {
      setCode('');
      setErr(/invalid|expired/i.test(String((e as Error).message)) ? 'Der Code stimmt nicht. Nimm den aktuellen aus der App.' : failed(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Note title={setup ? 'Administration absichern' : 'Bestätige, dass du es bist'}>
      {setup ? (
        <>
          <p className="tfa-txt">Scanne den Code mit einer Authenticator-App, zum Beispiel Google Authenticator.</p>
          <img className="set-qr" style={{ alignSelf: 'center' }} src={setup.qr} alt="QR-Code für die Authenticator-App" width={168} height={168} />
          <p className="tfa-txt">Oder tipp den Schlüssel ein:</p>
          <code className="set-secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        </>
      ) : (
        <p className="tfa-txt">Gib den Code aus deiner Authenticator-App ein.</p>
      )}
      {factor ? (
        <input
          className="field code"
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          disabled={busy}
          aria-label="Code aus der Authenticator-App"
          placeholder="000000"
          onChange={(e) => {
            const c = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(c);
            if (c.length === 6) check(c);
          }}
        />
      ) : (
        err && (
          <button className="btn dark tfa-main" type="button" onClick={prepare}>
            Noch einmal versuchen
          </button>
        )
      )}
      {err && (
        <p className="err" role="alert" style={{ margin: 0 }}>
          {err}
        </p>
      )}
    </Note>
  );
}

// ── Building blocks ───────────────────────────────────────────────────────

const nameOf = (p: Person | undefined) => (p ? p.name || p.email.split('@')[0] : 'Jemand');
const goneOn = (blocked: string) => new Date(Date.parse(blocked) + 30 * 864e5).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
const pagesText = (n: number) => (n === 1 ? '1 Seite' : `${n} Seiten`);

function Rename({ value, label, className = '', onSave }: { value: string; label: string; className?: string; onSave: (v: string) => Promise<boolean> }) {
  const [v, setV] = useState(value);
  const esc = useRef(false);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className={`set-inline adm-name ${className}`}
      value={v}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={async () => {
        const n = v.trim();
        if (esc.current || !n || n === value) {
          esc.current = false;
          return setV(value);
        }
        if (!(await onSave(n))) setV(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') esc.current = true;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}

function Who({ p, hint, me }: { p: Person; hint?: string; me?: boolean }) {
  const t = tone(p.id);
  return (
    <span className="set-who">
      <span className="kav30" style={{ background: t.bg, color: t.fg }} aria-hidden="true">
        {initial(nameOf(p))}
      </span>
      <span className="set-lbl">
        <span className="set-l">
          {nameOf(p)}
          {p.external && ' (Extern)'}
          {me && <span className="set-h"> (du)</span>}
        </span>
        <span className="set-h">{hint ?? p.email}</span>
      </span>
    </span>
  );
}

// ── People ────────────────────────────────────────────────────────────────

function People({ o, act, me }: Props) {
  const [mail, setMail] = useState('');
  const [external, setExternal] = useState(false);
  const [groups, setGroups] = useState<string[]>([]);
  const [made, setMade] = useState<{ email: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const invite = async (email: string, ext: boolean, into: string[]) => {
    if (busy) return;
    setBusy(true);
    let link = '';
    const worked = await act(async () => (link = joinLink(await invitePerson({ mail: email, external: ext, groups: into }))));
    setBusy(false);
    if (!worked) return;
    setMade({ email, link });
    setMail('');
    setGroups([]);
    setExternal(false);
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast('Kopiert.'),
      () => toast('Kopieren ging nicht, markier den Link bitte von Hand.')
    );
  const inGroups = (p: Person) => o.groups.filter((g) => g.members.some((m) => m.id === p.id)).map((g) => g.name);

  return (
    <>
      <Head>Mitarbeiter</Head>
      <form
        className="adm-box"
        onSubmit={(e) => {
          e.preventDefault();
          invite(mail.trim(), external, groups);
        }}
      >
        <span className="set-l">Einladen</span>
        <div className="adm-line">
          <input
            className="set-field"
            type="email"
            required
            value={mail}
            onChange={(e) => setMail(e.target.value)}
            placeholder="name@firma.de"
            aria-label="E-Mail-Adresse der eingeladenen Person"
          />
          <button className="kb st-sbtn dark" type="submit" disabled={!mail.trim() || busy}>
            Einladen
          </button>
        </div>
        {o.groups.length > 0 && (
          <fieldset className="adm-picks">
            <legend className="set-h">Gleich in diese Gruppen</legend>
            {o.groups.map((g) => (
              <label key={g.id}>
                <input
                  type="checkbox"
                  checked={groups.includes(g.id)}
                  onChange={(e) => setGroups(e.target.checked ? [...groups, g.id] : groups.filter((x) => x !== g.id))}
                />
                {g.name}
              </label>
            ))}
          </fieldset>
        )}
        <label className="adm-check">
          <input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />
          <span>Extern</span>
        </label>
        {made && (
          <div className="adm-made" role="status">
            <span className="set-l">Link für {made.email}</span>
            <span className="set-h">Schick den Link weiter. Er gilt 14 Tage.</span>
            <div className="adm-line">
              <input className="set-field" readOnly value={made.link} aria-label="Einladungslink" onFocus={(e) => e.target.select()} />
              <button type="button" className="kb st-sbtn dark" onClick={() => copy(made.link)}>
                Link kopieren
              </button>
            </div>
            <button
              type="button"
              className="kb st-sbtn"
              style={{ alignSelf: 'flex-start', marginLeft: -12 }}
              onClick={() =>
                copy(
                  `Hallo,\n\ndu bist bei „${o.company.name}“ in Kauz eingeladen.\n\n1. Installiere Kauz und öffne es.\n2. Geh auf „Konto anlegen“ und dort auf „Einladung einlösen“.\n3. Füg diesen Link ein:\n${made.link}\n\nNimm für das Konto diese E-Mail-Adresse: ${made.email}\nDer Link gilt 14 Tage.`
                )
              }
            >
              Mit Anleitung kopieren
            </button>
          </div>
        )}
      </form>

      <div className="set-list">
        {o.people.map((p) => (
          <div key={p.id} className="set-row2 adm-row">
            <Who p={p} me={p.id === me} hint={[p.email, ...inGroups(p)].join(' · ')} />
            <span className="set-acts">
              {p.admin && <span className="adm-tag">Administration</span>}
              {p.blocked_at && <span className="adm-tag off">gesperrt, wird am {goneOn(p.blocked_at)} gelöscht</span>}
              {!p.external && !p.blocked_at && !p.admin && (
                <Armed
                  calm
                  label="Zur Administration"
                  sure="Wirklich dazunehmen?"
                  onClick={() => act(() => setAdmin({ person: p.id, on_: true }), `${nameOf(p)} gehört jetzt zur Administration.`)}
                />
              )}
              {p.admin && o.people.filter((x) => x.admin && !x.blocked_at).length > 1 && (
                <Armed
                  label="Aus der Administration"
                  sure="Wirklich herausnehmen?"
                  onClick={() => act(() => setAdmin({ person: p.id, on_: false }), `${nameOf(p)} gehört nicht mehr zur Administration.`)}
                />
              )}
              {p.external && (
                <Armed
                  label="Entfernen"
                  sure="Wirklich entfernen?"
                  name={`${nameOf(p)} entfernen`}
                  onClick={() => act(() => removeGuest({ person: p.id }), `${nameOf(p)} hat keinen Zugang mehr.`)}
                />
              )}
              {p.id !== me &&
                !p.external &&
                (p.blocked_at ? (
                  <button className="kb st-sbtn" onClick={() => act(() => setBlocked({ person: p.id, on_: false }), `${nameOf(p)} kann sich wieder anmelden.`)}>
                    Entsperren
                  </button>
                ) : (
                  <Armed
                    label="Sperren"
                    sure="Wirklich sperren?"
                    name={`${nameOf(p)} sperren`}
                    onClick={() => act(() => setBlocked({ person: p.id, on_: true }), `${nameOf(p)} ist gesperrt und überall abgemeldet.`)}
                  />
                ))}
            </span>
          </div>
        ))}
        {o.invites.map((i) => {
          const old = new Date(i.expires_at) < new Date();
          return (
            <div key={i.id} className="set-row2 adm-row">
              <span className="set-who">
                <span className="kav30 set-inv" aria-hidden="true">
                  @
                </span>
                <span className="set-lbl">
                  <span className="set-l">
                    {i.email}
                    {i.external && ' (Extern)'}
                  </span>
                  <span className="set-h">
                    {old
                      ? 'Einladung abgelaufen'
                      : `eingeladen · Link gilt bis ${new Date(i.expires_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })}`}
                  </span>
                </span>
              </span>
              <span className="set-acts">
                <button
                  className="kb st-sbtn"
                  disabled={busy}
                  onClick={() =>
                    invite(
                      i.email,
                      i.external,
                      i.groups.filter((g) => o.groups.some((x) => x.id === g))
                    )
                  }
                >
                  Neuer Link
                </button>
                <button
                  className="kb st-sbtn"
                  onClick={() => {
                    if (made?.email === i.email) setMade(null);
                    act(() => cancelCompanyInvite({ inv: i.id }), 'Einladung zurückgezogen.');
                  }}
                >
                  Zurückziehen
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ── Groups ────────────────────────────────────────────────────────────────

function Groups({ o, act, me }: Props) {
  const [name, setName] = useState('');
  const [lead, setLeadDraft] = useState('');
  const [folders, setFolders] = useState('');
  const can = o.people.filter((p) => !p.external && !p.blocked_at);
  return (
    <>
      <Head>Gruppen</Head>
      <form
        className="adm-box"
        onSubmit={async (e) => {
          e.preventDefault();
          const list = folders
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
          if (await act(() => createGroup({ name: name.trim(), leads: [lead], folders: list }), `Gruppe „${name.trim()}“ angelegt.`)) {
            setName('');
            setLeadDraft('');
            setFolders('');
          }
        }}
      >
        <span className="set-l">Neue Gruppe</span>
        <div className="adm-line">
          <input
            className="set-field"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="z. B. Baustellen"
            aria-label="Name der Gruppe"
          />
          <select className="set-field" required value={lead} onChange={(e) => setLeadDraft(e.target.value)} aria-label="Minichef der Gruppe">
            <option value="">Minichef wählen</option>
            {can.map((p) => (
              <option key={p.id} value={p.id}>
                {nameOf(p)}
              </option>
            ))}
          </select>
        </div>
        <div className="adm-line">
          <input
            className="set-field"
            value={folders}
            onChange={(e) => setFolders(e.target.value)}
            placeholder="Systemordner, mit Komma getrennt: Aufmaße, Protokolle"
            aria-label="Systemordner"
          />
          <button className="kb st-sbtn dark" type="submit" disabled={!name.trim() || !lead}>
            Anlegen
          </button>
        </div>
      </form>
      {o.groups.map((g) => (
        <GroupBlock key={g.id} g={g} o={o} act={act} me={me} />
      ))}
      {!o.groups.length && <p className="set-note">Noch keine Gruppe.</p>}
    </>
  );
}

function GroupBlock({ g, o, act, me }: Props & { g: Group }) {
  const [folder, setFolder] = useState('');
  const [target, setTarget] = useState('');
  const by = new Map(o.people.map((p) => [p.id, p]));
  const others = o.people.filter((p) => !p.blocked_at && !g.members.some((m) => m.id === p.id));
  // Somebody who is blocked leads nothing
  const active = g.members.filter((m) => m.lead && !by.get(m.id)?.blocked_at);
  const last = (id: string) => !active.some((m) => m.id !== id);
  const pages = g.folders.reduce((n, f) => n + f.pages, 0);
  return (
    <div className="set-team">
      <div className="set-team-h">
        <Rename
          value={g.name}
          label="Name der Gruppe"
          className="set-team-name"
          onSave={(n) => act(() => renameGroup({ ws: g.id, name: n }), 'Name gespeichert.')}
        />
        <span className="set-h">
          {g.members.length === 1 ? '1 Mitglied' : `${g.members.length} Mitglieder`} · {pagesText(pages)}
        </span>
        {!active.length && <span className="adm-tag off">Kein Minichef</span>}
      </div>
      <div className="set-list">
        {g.members
          .map((m) => ({ ...m, p: by.get(m.id) }))
          .filter((m): m is typeof m & { p: Person } => !!m.p)
          .sort((a, b) => Number(b.lead) - Number(a.lead) || nameOf(a.p).localeCompare(nameOf(b.p)))
          .map(({ p, lead }) => (
            <div key={p.id} className="set-row2 adm-row">
              <Who
                p={p}
                me={p.id === me}
                hint={[lead ? 'Minichef' : p.external ? 'Extern' : 'Mitarbeiter', p.blocked_at && 'gesperrt'].filter(Boolean).join(' · ')}
              />
              <span className="set-acts">
                {!p.external && !p.blocked_at && !(lead && last(p.id)) && (
                  <button className="kb st-sbtn" onClick={() => act(() => setLead({ ws: g.id, person: p.id, on_: !lead }))}>
                    {lead ? 'Nicht mehr Minichef' : 'Zum Minichef machen'}
                  </button>
                )}
                {!(lead && last(p.id)) && (
                  <Armed
                    label="Entfernen"
                    sure="Wirklich entfernen?"
                    name={`${nameOf(p)} aus ${g.name} entfernen`}
                    onClick={() => act(() => removeFromGroup({ ws: g.id, person: p.id }), `${nameOf(p)} ist nicht mehr in „${g.name}“.`)}
                  />
                )}
              </span>
            </div>
          ))}
        {others.length > 0 && (
          <div className="set-row2 adm-row">
            <span className="set-lbl">
              <span className="set-l">Dazuholen</span>
            </span>
            <select
              className="set-field"
              value=""
              aria-label={`Person in ${g.name} holen`}
              onChange={(e) => {
                const p = by.get(e.target.value);
                if (p) act(() => addToGroup({ ws: g.id, person: p.id }), `${nameOf(p)} ist jetzt in „${g.name}“.`);
              }}
            >
              <option value="">Person wählen</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {nameOf(p)}
                  {p.external ? ' (Extern)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <h4 className="adm-sub">Ordner</h4>
      <div className="set-list">
        {g.folders.map((f) => (
          <div key={f.id} className="set-row2 adm-row">
            <span className="adm-folder">
              {f.system && <Lock />}
              <Rename
                value={f.name}
                label={`Name des Ordners ${f.name}`}
                onSave={(n) => act(() => renameGroupFolder({ fid: f.id, name: n }), 'Name gespeichert.')}
              />
            </span>
            <span className="set-acts">
              <span className="set-h">{pagesText(f.pages)}</span>
              {g.folders.length > 1 && (
                <Armed
                  label="Löschen"
                  sure={f.pages ? `${pagesText(f.pages)} in den Papierkorb?` : 'Wirklich löschen?'}
                  name={`Ordner ${f.name} löschen`}
                  onClick={() => act(() => deleteGroupFolder({ fid: f.id }), `Ordner „${f.name}“ gelöscht.`)}
                />
              )}
            </span>
          </div>
        ))}
        <form
          className="set-row2 adm-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => addSystemFolder({ ws: g.id, name: folder.trim() }))) setFolder('');
          }}
        >
          <span className="set-lbl">
            <span className="set-l">Neuer Systemordner</span>
          </span>
          <span className="set-acts">
            <input
              className="set-field"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="z. B. Protokolle"
              aria-label={`Neuer Systemordner in ${g.name}`}
            />
            <button className="kb st-sbtn dark" type="submit" disabled={!folder.trim()}>
              Anlegen
            </button>
          </span>
        </form>
        <div className="set-row2 adm-row">
          <span className="set-lbl">
            <span className="set-l">Gruppe löschen</span>
          </span>
          <span className="set-acts">
            {o.groups.length > 1 && (
              <select
                className="set-field"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                aria-label={`Gruppe, die die Seiten von ${g.name} bekommt`}
              >
                <option value="">Seiten gehen an …</option>
                {o.groups
                  .filter((x) => x.id !== g.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            )}
            <Armed
              label="Löschen"
              sure="Wirklich löschen?"
              name={`Gruppe ${g.name} löschen`}
              onClick={() => act(() => deleteGroup({ ws: g.id, target: target || null }), `Gruppe „${g.name}“ gelöscht.`)}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

// ── Rules ─────────────────────────────────────────────────────────────────

function Rules({ o, act }: Props) {
  const on = o.company.public_links;
  const agents = o.company.agents;
  const server = useServer();
  const names = server >= 21 ? 'Claude und ChatGPT' : 'Claude';
  return (
    <>
      <Head>Firma und Regeln</Head>
      <div className="set-list">
        <Row label="Name der Firma">
          <Rename value={o.company.name} label="Name der Firma" onSave={(n) => act(() => setCompany({ name: n }), 'Name gespeichert.')} />
        </Row>
        <Row label="Öffentliche Links" hint={SHARE_BASE ? 'Ausschalten löscht alle bestehenden Links' : 'Noch keine Adresse dafür eingerichtet'}>
          <button
            className="k-sw"
            role="switch"
            aria-checked={on}
            aria-label="Öffentliche Links"
            disabled={!SHARE_BASE && !on}
            onClick={() =>
              act(() => setCompany({ public_links: !on }), on ? 'Öffentliche Links sind aus, bestehende gelöscht.' : 'Öffentliche Links sind erlaubt.')
            }
          />
        </Row>
        {server >= 19 && (
          <Row label="Agenten" hint={agents ? `Ausschalten holt ${names} aus allen Gruppen und Seiten` : `Minichefs können ${names} dann in ihre Gruppe holen, jeder verbindet sein eigenes Konto`}>
            <button
              className="k-sw"
              role="switch"
              aria-checked={agents}
              aria-label="Agenten"
              onClick={() => act(() => setCompany({ agents: !agents }), agents ? 'Agenten sind aus.' : 'Agenten sind erlaubt.')}
            />
          </Row>
        )}
      </div>
    </>
  );
}

// ── Log ───────────────────────────────────────────────────────────────────

function Log({ o }: Props) {
  const person = (id: string | null) => nameOf(o.people.find((p) => p.id === id));
  const text = (l: Overview['log'][number]): string => {
    const a = person(l.actor_id);
    const p = person(l.person_id);
    const g = `„${o.groups.find((x) => x.id === l.group_id)?.name ?? 'einer gelöschten Gruppe'}“`;
    const self = l.actor_id === l.person_id;
    switch (l.action) {
      case 'company_created':
        return `${a} hat die Firma angelegt`;
      case 'invited':
        return `${a} hat ${l.detail} eingeladen`;
      case 'invite_cancelled':
        return `${a} hat die Einladung für ${l.detail} zurückgezogen`;
      case 'joined':
        return `${a} ist der Firma beigetreten`;
      case 'guest_removed':
        return `${a} hat ${l.detail} (Extern) entfernt`;
      case 'group_created':
        return `${a} hat die Gruppe „${l.detail}“ angelegt`;
      case 'group_renamed':
        return `${a} hat eine Gruppe in „${l.detail}“ umbenannt`;
      case 'group_deleted':
        return `${a} hat die Gruppe „${l.detail}“ gelöscht`;
      case 'group_received':
        return `${g} hat die Seiten von „${l.detail}“ bekommen`;
      case 'member_added':
        return self ? `${a} hat sich selbst in ${g} geholt` : `${a} hat ${p} in ${g} geholt`;
      case 'member_removed':
        return self ? `${a} ist aus ${g} gegangen` : `${a} hat ${p} aus ${g} entfernt`;
      case 'agent_added':
        return `${a} hat ${l.detail || 'Claude'} in ${g} geholt`;
      case 'agent_removed':
        return `${a} hat ${l.detail || 'Claude'} aus ${g} entfernt`;
      case 'lead_added':
        return `${a} hat ${self ? 'sich selbst' : p} zum Minichef von ${g} gemacht`;
      case 'lead_removed':
        return self ? `${a} ist nicht mehr Minichef von ${g}` : `${a} hat ${p} als Minichef von ${g} abgesetzt`;
      case 'folder_added':
        return `${a} hat den Systemordner „${l.detail}“ in ${g} angelegt`;
      case 'folder_renamed':
        return `${a} hat einen Ordner in ${g} in „${l.detail}“ umbenannt`;
      case 'folder_deleted':
        return `${a} hat den Ordner „${l.detail}“ in ${g} gelöscht`;
      case 'admin_added':
        return `${a} hat ${p} in die Administration geholt`;
      case 'admin_removed':
        return self ? `${a} hat die Administration abgegeben` : `${a} hat ${p} aus der Administration genommen`;
      case 'blocked':
        return `${a} hat ${p} gesperrt`;
      case 'deleted':
        return `Das Konto von ${l.detail} wurde gelöscht`;
      case 'unblocked':
        return `${a} hat ${p} entsperrt`;
      case 'rules_changed':
        return `${a} hat ${/public_links=t/.test(l.detail) ? 'öffentliche Links erlaubt' : /public_links=f/.test(l.detail) ? 'öffentliche Links ausgeschaltet' : /agents=t/.test(l.detail) ? 'Agenten erlaubt' : /agents=f/.test(l.detail) ? 'Agenten ausgeschaltet' : 'den Namen der Firma geändert'}`;
      default:
        return `${a}: ${l.action}`;
    }
  };
  return (
    <>
      <Head>Verlauf</Head>
      <div className="set-list">
        {o.log.map((l, i) => (
          <div key={i} className="set-row2 adm-row">
            <span className="set-val">{text(l)}</span>
            <span className="set-h">{ago(l.created_at)}</span>
          </div>
        ))}
      </div>
    </>
  );
}
