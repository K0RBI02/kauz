import { useEffect, useState } from "react";
import { db } from "../lib/db";
import { createTeam } from "../lib/pages";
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
  type Role,
} from "../lib/team";
import { getCfg, setCfg } from "./cfg";
import { ago, go, href, toast, useWatch } from "./hooks";
import type { Ctx } from "./platform";

const TABS = [
  ["account", "Konto"],
  ["team", "Team"],
  ["devices", "Geräte"],
  ["links", "Öffentliche Links"],
  ["data", "Daten"],
] as const;

/** Einstellungen im Startseiten-Rahmen, wie im Prototyp: links der Bereich, rechts die Bereichsliste. */
export function SettingsBody({ tab, ctx }: { tab: string; ctx: Ctx }) {
  const cur = TABS.some(([id]) => id === tab) ? tab : "account";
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
          {cur === "account" && <Account ctx={ctx} />}
          {cur === "team" && <Team ctx={ctx} />}
          {cur === "devices" && <Devices />}
          {cur === "links" && <Links />}
          {cur === "data" && <Data />}
        </section>
        <nav className="set-nav" aria-label="Bereiche der Einstellungen">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              className="st-ol set-tab"
              aria-current={cur === id}
              onClick={() => go(`#/settings/${id}`)}
            >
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

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children?: React.ReactNode;
}) {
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
  onPick,
}: {
  label: string;
  value: T;
  opts: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
}) {
  return (
    <div className="set-seg" role="radiogroup" aria-label={label}>
      {opts.map(([v, l]) => (
        <button
          key={String(v)}
          role="radio"
          aria-checked={value === v}
          onClick={() => onPick(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

// ── Konto ─────────────────────────────────────────────────────────────────

function Account({ ctx }: { ctx: Ctx }) {
  const [profile] = useWatch<{ name: string; email: string; mfa: number }>(
    "SELECT name, email, mfa FROM profiles WHERE id = ?",
    [ctx.userId],
  );
  const [name, setNameDraft] = useState(ctx.name);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState("");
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
            onBlur={() =>
              name.trim() &&
              name !== profile?.name &&
              safe(() => setName(ctx.userId, name.trim()), "Name gespeichert.")
            }
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            aria-label="Name"
          />
        </Row>
        <Row label="E-Mail">
          <span className="set-val">{ctx.email}</span>
        </Row>
        <Row
          label="Passwort"
          hint={pwOpen ? "Mindestens 8 Zeichen" : undefined}
        >
          {pwOpen ? (
            <form
              style={{ display: "flex", gap: 6, alignItems: "center" }}
              onSubmit={(e) => {
                e.preventDefault();
                if (pw.length < 8)
                  return toast("Das Passwort braucht mindestens 8 Zeichen.");
                safe(() => setPassword(pw), "Passwort geändert.").then(
                  () => (setPw(""), setPwOpen(false)),
                );
              }}
            >
              <input
                className="set-field"
                type="password"
                autoFocus
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                onKeyDown={(e) =>
                  e.key === "Escape" && (setPw(""), setPwOpen(false))
                }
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
        <Row
          label="Zwei-Faktor-Anmeldung"
          hint="Beim Anmelden zusätzlich ein Code aus der Fude-App auf deinem Handy"
        >
          <button
            className="k-sw"
            role="switch"
            aria-checked={!!profile?.mfa}
            aria-label="Zwei-Faktor-Anmeldung"
            onClick={() =>
              safe(
                () => setMfa(!profile?.mfa),
                profile?.mfa
                  ? "Zwei-Faktor-Anmeldung aus."
                  : "Zwei-Faktor-Anmeldung an.",
              )
            }
          />
        </Row>
      </div>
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

function Team({ ctx }: { ctx: Ctx }) {
  const teams = useWatch<TeamRow>(
    `SELECT w.id, w.name, m.role AS my_role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.kind = 'team' AND m.user_id = ? ORDER BY w.name`,
    [ctx.userId],
  );
  const [newName, setNewName] = useState("");

  return (
    <>
      <Head>Team</Head>
      <p className="set-note" style={{ margin: "6px 12px 18px" }}>
        Alles in einem Team sehen alle Mitglieder. Deine privaten Ordner bleiben
        nur bei dir.
      </p>
      {teams.map((t) => (
        <TeamBlock key={t.id} team={t} ctx={ctx} />
      ))}
      <form
        className="set-row2"
        style={{ borderTop: "1px solid #F0EEEB" }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          await createTeam(ctx.userId, newName.trim());
          setNewName("");
          toast("Team angelegt. Lade jetzt Leute ein.");
        }}
      >
        <span className="set-lbl">
          <span className="set-l">Neues Team</span>
          <span className="set-h">
            Bekommt gleich einen Ordner mit seinem Namen
          </span>
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            className="set-field"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="z. B. Gründerzentrum"
            aria-label="Name des Teams"
          />
          <button
            className="kb st-sbtn"
            type="submit"
            disabled={!newName.trim()}
          >
            Anlegen
          </button>
        </div>
      </form>
    </>
  );
}

function TeamBlock({ team, ctx }: { team: TeamRow; ctx: Ctx }) {
  const members = useWatch<MemberRow>(
    "SELECT id, user_id, name, email, role FROM workspace_members WHERE workspace_id = ? ORDER BY role, name",
    [team.id],
  );
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRoleDraft] = useState<"editor" | "viewer">("editor");
  const owner = team.my_role === "owner";

  const reload = () =>
    listInvites(team.id)
      .then(setInvites)
      .catch(() => setInvites(null));
  useEffect(() => {
    reload();
  }, [team.id]);

  return (
    <div className="team">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {owner ? (
          <input
            className="field team-name"
            defaultValue={team.name}
            onBlur={(e) =>
              e.target.value.trim() &&
              e.target.value !== team.name &&
              renameWorkspace(team.id, e.target.value.trim())
            }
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
          <span className="avatar small">
            {(m.name || m.email || "?").charAt(0).toUpperCase()}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            {m.name || m.email} <span className="hint">{m.email}</span>
          </span>
          {owner && m.user_id !== ctx.userId ? (
            <>
              <select
                className="field select"
                value={m.role}
                onChange={(e) => setRole(m.id, e.target.value as Role)}
                aria-label={`Rolle von ${m.name}`}
              >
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
          <h3
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: "var(--mute)",
              margin: "12px 0 4px",
            }}
          >
            Eingeladen
          </h3>
          {invites.map((i) => (
            <div key={i.id} className="person">
              <span
                className="avatar small"
                style={{ background: "var(--fill)", color: "var(--mute)" }}
              >
                @
              </span>
              <span style={{ flex: 1 }}>
                {i.email} <span className="hint">seit {ago(i.created_at)}</span>
              </span>
              <span className="hint">{ROLE_LABEL[i.role]}</span>
              {owner && (
                <button
                  className="btn"
                  onClick={() => cancelInvite(i.id).then(reload)}
                >
                  Zurückziehen
                </button>
              )}
            </div>
          ))}
        </>
      )}

      {owner ? (
        <form
          style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await invite(team.id, email, role);
              setEmail("");
              reload();
              toast(
                "Eingeladen. Die Person tritt bei, sobald sie sich mit dieser E-Mail bei Fude anmeldet.",
              );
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
          <select
            className="field select"
            value={role}
            onChange={(e) =>
              setRoleDraft(e.target.value as "editor" | "viewer")
            }
            aria-label="Rolle"
          >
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
      {invites === null && owner && (
        <p className="hint">Einladungen brauchen eine Verbindung.</p>
      )}
    </div>
  );
}

// ── Geräte ────────────────────────────────────────────────────────────────

function Devices() {
  const [rows, setRows] = useState<Device[] | null>(null);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  const load = () =>
    listDevices()
      .then((r) => {
        setRows(r);
        setErr("");
      })
      .catch(() => setErr("Die Geräteliste braucht eine Verbindung."));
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
          <Row
            key={d.session_id}
            label={d.device || "Gerät"}
            hint={
              d.current
                ? "Dieses Gerät"
                : `angemeldet ${ago(d.created_at)} · zuletzt ${ago(d.seen_at)}`
            }
          >
            {d.current ? (
              <span className="set-live">gerade aktiv</span>
            ) : (
              <button
                className="kb st-sbtn"
                style={{ color: "#B3261E" }}
                onClick={() => revokeDevice(d.session_id).then(load)}
              >
                Abmelden
              </button>
            )}
          </Row>
        ))}
        {others.length > 0 && (
          <Row
            label="Überall sonst abmelden"
            hint="Zum Beispiel, wenn ein Handy verloren gegangen ist"
          >
            <button
              className="kb st-sbtn"
              style={{ color: "#B3261E", fontWeight: armed ? 600 : 400 }}
              onClick={async () => {
                if (!armed) {
                  setArmed(true);
                  setTimeout(() => setArmed(false), 4000);
                  return;
                }
                setArmed(false);
                for (const d of others)
                  await revokeDevice(d.session_id).catch(() => undefined);
                load();
                toast("Auf allen anderen Geräten abgemeldet.");
              }}
            >
              {armed ? "Wirklich abmelden?" : "Abmelden"}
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
                [7, "7 Tage"],
                [30, "30 Tage"],
                [0, "Unbegrenzt"],
              ] as const
            }
            onPick={(linkDays) => {
              setCfg({ linkDays });
              set(getCfg());
            }}
          />
        </Row>
        <Row label="Recht" hint="Kommentieren und Bearbeiten nur mit Konto">
          <Seg
            label="Recht"
            value="read"
            opts={[["read", "Lesen"]] as const}
            onPick={() => undefined}
          />
        </Row>
      </div>
      <p className="set-note">
        Gilt für neue Links. Jeden Link kannst du im Dokument einzeln ändern.
      </p>
    </>
  );
}

// ── Daten ─────────────────────────────────────────────────────────────────

function Data() {
  const [cfg, set] = useState(getCfg());
  const exportAll = async () => {
    const tables = [
      "workspaces",
      "workspace_members",
      "folders",
      "pages",
      "page_updates",
      "tasks",
      "shares",
      "comments",
    ];
    const out: Record<string, unknown[]> = {};
    for (const t of tables) out[t] = await db.getAll(`SELECT * FROM ${t}`);
    const blob = new Blob(
      [
        JSON.stringify(
          { app: "fude", exported_at: new Date().toISOString(), ...out },
          null,
          2,
        ),
      ],
      {
        type: "application/json",
      },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fude-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <Head>Daten</Head>
      <div className="set-list">
        <Row
          label="Alles exportieren"
          hint="Alle Seiten, Ordner und Einstellungen als eine Datei"
        >
          <button className="kb st-sbtn" onClick={exportAll}>
            Exportieren
          </button>
        </Row>
        <Row
          label="Papierkorb automatisch leeren"
          hint="Was länger als 30 Tage drin liegt, wird endgültig gelöscht"
        >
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
