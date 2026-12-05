import { SettingsBody } from "./SettingsPage";
import { useEffect, useMemo, useRef, useState } from "react";
import { db, ftsAvailable } from "../lib/db";
import {
  createFolder,
  createPage,
  deleteFolder,
  emptyTrash,
  purgePage,
  renameFolder,
  restorePage,
  search,
  trashPage,
  type PageKind,
  type SearchHit,
} from "../lib/pages";
import { signOut } from "../lib/sync";
import {
  IcArrow,
  IcCheck,
  IcClock,
  IcDoc,
  IcDone,
  IcFolder,
  IcInbox,
  IcMore,
  IcPlus,
  IcProto,
  IcSearch,
  IcTeam,
  IcTrash,
  KindIcon,
} from "./icons";
import {
  ago,
  dateLine,
  due,
  go,
  greeting,
  href,
  Pop,
  toast,
  usePop,
  useWatch,
  type Route,
} from "./hooks";

type PageRow = {
  id: string;
  kind: PageKind;
  title: string;
  folder_id: string | null;
  folder: string | null;
  deadline: string | null;
  deadline_done: number;
  updated_at: string;
  owner_id: string | null;
  owner_name: string | null;
  ws_owner: string | null;
};
type Mention = {
  id: string;
  body: string;
  author_id: string;
  author_name: string;
  created_at: string;
  page_id: string;
  kind: PageKind;
  title: string;
};
type Active = { id: string; name: string | null; page_id: string };
type TrashRow = { id: string; kind: PageKind; title: string; trash_at: string };
type FolderRow = {
  id: string;
  name: string;
  workspace_id: string;
  team: number;
  ws_name: string | null;
  n: number;
};
type TaskRow = {
  id: string;
  text: string;
  page_id: string;
  kind: PageKind;
  title: string;
  due: string | null;
  assignee_id: string | null;
  created_by: string | null;
  by_name: string | null;
};

import type { Ctx } from "./platform";
import { initial, tone } from "./people";
import { inboxItems } from "./inbox";

const KIND_LABEL: Record<PageKind, string> = {
  doc: "Dokument",
  proto: "Protokoll",
};

export function StartPage({
  route,
  ctx,
  settings,
}: {
  route: Extract<Route, { name: "start" }>;
  ctx: Ctx;
  settings?: string;
}) {
  const { workspaceId: ws, userId } = ctx;

  const pages = useWatch<PageRow>(
    `SELECT p.id, p.kind, p.title, p.folder_id, f.name AS folder, p.deadline, p.deadline_done, p.updated_at,
            p.owner_id, coalesce(nullif(om.name, ''), om.email) AS owner_name, w.owner_id AS ws_owner
     FROM pages p LEFT JOIN folders f ON f.id = p.folder_id
     LEFT JOIN workspaces w ON w.id = p.workspace_id
     LEFT JOIN workspace_members om ON om.workspace_id = p.workspace_id AND om.user_id = p.owner_id
     WHERE p.trash_at IS NULL
     ORDER BY p.updated_at DESC`,
    [],
  );
  const folders = useWatch<FolderRow>(
    `SELECT f.id, f.name, f.workspace_id, CASE WHEN w.kind = 'team' THEN 1 ELSE 0 END AS team, w.name AS ws_name,
            (SELECT count(*) FROM pages p WHERE p.folder_id = f.id AND p.trash_at IS NULL) AS n
     FROM folders f LEFT JOIN workspaces w ON w.id = f.workspace_id
     ORDER BY team, w.name, f.pos, f.name`,
    [],
  );
  const teams = useWatch<{ id: string; name: string; role: string }>(
    `SELECT w.id, w.name, m.role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.kind = 'team' AND m.user_id = ? ORDER BY w.name`,
    [userId],
  );
  const trash = useWatch<TrashRow>(
    "SELECT id, kind, title, trash_at FROM pages WHERE trash_at IS NOT NULL ORDER BY trash_at DESC",
    [],
  );
  const tasks = useWatch<TaskRow>(
    `SELECT t.id, t.text, t.page_id, p.kind, p.title, t.due, t.assignee_id, t.created_by, m.name AS by_name
     FROM tasks t JOIN pages p ON p.id = t.page_id
     LEFT JOIN workspace_members m ON m.workspace_id = t.workspace_id AND m.user_id = t.created_by
     WHERE t.done = 0 AND p.trash_at IS NULL
       AND (t.assignee_id = ? OR (t.assignee_id IS NULL AND t.created_by = ?))
     ORDER BY t.due IS NULL, t.due, t.created_at`,
    [userId, userId],
  );

  const first = (ctx.name || "").split(/\s/)[0].toLowerCase();
  const mentions = useWatch<Mention>(
    `SELECT c.id, c.body, c.author_id, c.author_name, c.created_at, c.page_id, p.kind, p.title
     FROM comments c JOIN pages p ON p.id = c.page_id
     WHERE c.resolved_at IS NULL AND c.author_id <> ? AND p.trash_at IS NULL
       AND (lower(c.body) LIKE ? OR lower(c.body) LIKE '%@alle%')
     ORDER BY c.created_at DESC LIMIT 20`,
    [userId, first ? `%@${first}%` : "%@\u0000%"],
  );
  // „gerade aktiv“: wer in den letzten 15 Minuten an etwas geschrieben hat (minütlich neu)
  const [since, setSince] = useState(() =>
    new Date(Date.now() - 15 * 60000).toISOString().slice(0, 16),
  );
  useEffect(() => {
    const t = setInterval(
      () =>
        setSince(new Date(Date.now() - 15 * 60000).toISOString().slice(0, 16)),
      60000,
    );
    return () => clearInterval(t);
  }, []);
  const active = useWatch<Active>(
    `SELECT DISTINCT u.created_by AS id, coalesce(nullif(m.name, ''), m.email) AS name, u.page_id
     FROM page_updates u LEFT JOIN workspace_members m ON m.user_id = u.created_by AND m.workspace_id = u.workspace_id
     WHERE u.created_at > ? AND u.created_by IS NOT NULL AND u.created_by <> ?`,
    [since, userId],
  );
  const activePeople = Array.from(
    new Map(active.map((a) => [a.id, a])).values(),
  );

  const open = (p: { id: string; kind: PageKind }) =>
    go(href.page(p.kind, p.id));
  const feed = inboxItems(pages, tasks, mentions, open, userId);
  const feedN = feed.reduce((n, g) => n + g.items.length, 0);
  const newPage = async (
    kind: PageKind,
    folderId?: string | null,
    title?: string,
  ) =>
    open({ id: await createPage(ws, userId, kind, { folderId, title }), kind });

  const Name = ctx.name
    ? ctx.name.charAt(0).toUpperCase() + ctx.name.slice(1)
    : "";

  return (
    <>
      <Header ctx={ctx} name={Name} pages={pages} onNew={newPage} />
      <main className="st">
        {settings !== undefined ? (
          <SettingsBody tab={settings} ctx={ctx} />
        ) : (
          <>
            <div className="st-top">
              <div>
                <p className="date">{dateLine()}</p>
                <h1 className="serif">{greeting(Name)}</h1>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {mentions.length > 0 && (
                  <button
                    className="chip"
                    onClick={() => (
                      go(href.start()),
                      document
                        .getElementById("st-new")
                        ?.scrollIntoView({
                          behavior: "smooth",
                          block: "center",
                        })
                    )}
                    style={{ cursor: "pointer" }}
                  >
                    <span className="dot" style={{ fontWeight: 600 }}>
                      @
                    </span>
                    {mentions.length === 1
                      ? "1 Erwähnung"
                      : `${mentions.length} Erwähnungen`}
                  </button>
                )}
                {activePeople.length > 0 && (
                  <span
                    className="chip"
                    title={activePeople
                      .map((a) => a.name || "Jemand")
                      .join(", ")}
                  >
                    <span style={{ display: "flex" }}>
                      {activePeople.slice(0, 3).map((a, i) => (
                        <span
                          key={a.id}
                          className="kav20"
                          style={{
                            marginLeft: i ? -6 : 0,
                            background: tone(a.id).bg,
                            color: tone(a.id).fg,
                            boxShadow: "0 0 0 2px #fff",
                          }}
                        >
                          {initial(a.name || "?")}
                        </span>
                      ))}
                      {activePeople.length > 3 && (
                        <span
                          className="kav20"
                          style={{
                            marginLeft: -6,
                            padding: "0 5px",
                            background: "#EFEDEA",
                            color: "#3F3C39",
                            boxShadow: "0 0 0 2px #fff",
                          }}
                        >
                          +{activePeople.length - 3}
                        </span>
                      )}
                    </span>
                    gerade aktiv
                  </span>
                )}
              </div>
            </div>

            <Continue
              pages={pages}
              onOpen={open}
              onNew={newPage}
              active={active}
              userId={userId}
            />

            <div className="split">
              <section aria-live="polite" style={{ minWidth: 0 }}>
                {route.pane === "inbox" && <Inbox feed={feed} />}
                {route.pane === "shared" && (
                  <SharedPane
                    pages={pages.filter(
                      (p) => p.ws_owner && p.ws_owner !== userId,
                    )}
                    onOpen={open}
                  />
                )}
                {route.pane === "folder" && (
                  <FolderPane
                    folder={folders.find((f) => f.id === route.id)}
                    pages={pages.filter((p) => p.folder_id === route.id)}
                    onOpen={open}
                    onNew={(kind) => newPage(kind, route.id)}
                  />
                )}
                {route.pane === "trash" && <TrashPane rows={trash} />}
              </section>

              <nav className="areas" aria-label="Bereiche">
                <button
                  className="area"
                  aria-current={route.pane === "inbox"}
                  onClick={() => go(href.start())}
                >
                  <IcInbox /> <span className="nm">Eingang</span>{" "}
                  {feedN > 0 && (
                    <span className="n" title={`${feedN} offen`}>
                      {feedN}
                    </span>
                  )}
                </button>
                <div className="sec">
                  Ordner
                  <NewFolder
                    teams={teams.filter((t) => t.role !== "viewer")}
                    onCreate={async (target) => {
                      const id = await createFolder(
                        target ?? ws,
                        userId,
                        "Neuer Ordner",
                        !!target,
                      );
                      go(href.folder(id) + "?rename");
                    }}
                  />
                </div>
                {folders.map((f) => (
                  <button
                    key={f.id}
                    className="area"
                    aria-current={route.pane === "folder" && route.id === f.id}
                    onClick={() => go(href.folder(f.id))}
                    title={
                      f.team
                        ? `Teamordner in „${f.ws_name ?? ""}“`
                        : "Privater Ordner"
                    }
                  >
                    <IcFolder /> {f.name || "Ohne Namen"}
                  </button>
                ))}
                <div className="rule" />
                <button
                  className="area shared"
                  aria-current={route.pane === "shared"}
                  onClick={() => go(href.shared())}
                >
                  <IcTeam /> Mit mir geteilt
                </button>
                <button
                  className="area trash"
                  aria-current={route.pane === "trash"}
                  onClick={() => go(href.trash())}
                >
                  <IcTrash /> Papierkorb{" "}
                  {trash.length > 0 && (
                    <span className="n">{trash.length}</span>
                  )}
                </button>
              </nav>
            </div>
          </>
        )}
      </main>
    </>
  );
}

// ── Kopfzeile mit Suche ────────────────────────────────────────────────────

function Header({
  ctx,
  name,
  pages,
  onNew,
}: {
  ctx: Ctx;
  name: string;
  pages: PageRow[];
  onNew: (kind: PageKind, folderId?: string | null, title?: string) => void;
}) {
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const [sel, setSel] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    search(q)
      .then((h) => alive && setHits(h))
      .catch(() => alive && setHits([]));
    return () => {
      alive = false;
    };
  }, [q, pages]);

  // Strg+K fokussiert die Suche
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const rows = q.trim()
    ? hits.map((h) => ({
        id: h.id,
        kind: h.kind,
        title: h.title,
        meta: h.snippet || KIND_LABEL[h.kind],
      }))
    : pages.slice(0, 6).map((p) => ({
        id: p.id,
        kind: p.kind,
        title: p.title,
        meta: [p.folder, ago(p.updated_at)].filter(Boolean).join(" · "),
      }));
  const show = focus;
  useEffect(() => setSel(0), [q]);

  const pick = (i: number) => {
    const r = rows[i];
    if (!r) return;
    input.current?.blur();
    setQ("");
    go(href.page(r.kind, r.id));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && q.trim()) {
      e.preventDefault();
      onNew("doc", null, q.trim());
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(sel);
    } else if (e.key === "Escape") {
      input.current?.blur();
    }
  };

  return (
    <header className="st-hdr">
      <span className="wordmark">Fude</span>

      <div className="st-sw">
        <div className="st-search" data-open={show}>
          <label>
            <IcSearch />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onFocus={() => setFocus(true)}
              onBlur={() => setTimeout(() => setFocus(false), 120)}
              onKeyDown={onKey}
              placeholder="Suchen in allem"
              role="combobox"
              aria-expanded={show}
              aria-controls="st-res"
              aria-label="Suchen"
              autoComplete="off"
              spellCheck={false}
            />
            {!show && <span className="kbd">Strg K</span>}
          </label>
          <div
            style={{ display: "flex" }}
            role="group"
            aria-label="Neu anlegen"
          >
            <button
              className="st-kind"
              onClick={() => onNew("doc")}
              aria-label="Neues Dokument"
              title="Neues Dokument"
            >
              <IcDoc />
            </button>
            <button
              className="st-kind"
              onClick={() => onNew("proto")}
              aria-label="Neues Protokoll"
              title="Neues Protokoll"
            >
              <IcProto />
            </button>
          </div>
        </div>
        {show && (
          <div
            className="st-res"
            id="st-res"
            role="listbox"
            aria-label="Treffer"
          >
            {!q.trim() && rows.length > 0 && (
              <p
                style={{
                  margin: "10px 20px 0",
                  fontSize: 12,
                  fontWeight: 500,
                  color: "var(--mute)",
                }}
              >
                Zuletzt bearbeitet
              </p>
            )}
            <div className="list">
              {rows.map((r, i) => (
                <button
                  key={r.id}
                  className="row"
                  role="option"
                  aria-selected={i === sel}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setSel(i)}
                  onClick={() => pick(i)}
                >
                  <span className="ic" style={{ width: 20, height: 22 }}>
                    <KindIcon kind={r.kind} />
                  </span>
                  <span className="tx">
                    <span className="t">{r.title || "Ohne Titel"}</span>
                    <Snippet text={r.meta} />
                  </span>
                  {i === sel && (
                    <span
                      style={{
                        marginLeft: "auto",
                        alignSelf: "center",
                        fontSize: 12,
                        color: "var(--mute-2)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Öffnen <span className="kbd">↵</span>
                    </span>
                  )}
                </button>
              ))}
              {q.trim() && !rows.length && (
                <div style={{ padding: "20px 12px 18px", textAlign: "center" }}>
                  <p
                    style={{
                      margin: "0 0 4px",
                      fontWeight: 500,
                      color: "var(--ink)",
                    }}
                  >
                    Nichts gefunden für „{q}“
                  </p>
                  <p
                    style={{
                      margin: "0 0 12px",
                      fontSize: 13,
                      color: "var(--mute-2)",
                    }}
                  >
                    Prüfe die Schreibweise oder lege direkt eine Seite dazu an.
                  </p>
                  <button
                    className="btn fill"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onNew("doc", null, q.trim())}
                  >
                    Neue Seite „{q}“ anlegen
                  </button>
                </div>
              )}
              {!q.trim() && !rows.length && (
                <p className="empty">Noch keine Seiten.</p>
              )}
            </div>
            <div className="foot">
              <span>
                <b>↑↓</b> auswählen
              </span>
              <span>
                <b>↵</b> öffnen
              </span>
              <span>
                <b>Esc</b> schließen
              </span>
              {q.trim() && (
                <span>
                  <b>Strg ↵</b> neue Seite „{q}“
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="st-mewrap">
        <div className="st-me">
          <button
            className="st-mebtn"
            aria-haspopup="menu"
            title={ctx.email}
            onClick={() => go("#/settings")}
          >
            <span className="avatar">{(name || "?").charAt(0)}</span>
            {name}
            <svg
              className="st-chev"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          <div role="menu" className="st-meic">
            {(
              [
                ["Einstellungen", () => go("#/settings")],
                [
                  "Tastenkürzel",
                  () =>
                    window.dispatchEvent(
                      new KeyboardEvent("keydown", { key: "/", ctrlKey: true }),
                    ),
                ],
                ["Sync-Details", () => ctx.onDebug()],
                ["Abmelden", () => signOut()],
              ] as const
            ).map(([l, run]) => (
              <span key={l} className="st-miw">
                <button
                  className="kb st-mi"
                  role="menuitem"
                  aria-label={l}
                  onClick={run}
                >
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {l === "Einstellungen" && (
                      <>
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
                      </>
                    )}
                    {l === "Tastenkürzel" && (
                      <>
                        <rect x="3" y="6" width="18" height="12" rx="2" />
                        <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
                      </>
                    )}
                    {l === "Sync-Details" && (
                      <>
                        <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
                        <path d="M18 3v4h-4M6 21v-4h4" />
                      </>
                    )}
                    {l === "Abmelden" && (
                      <>
                        <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
                        <path d="M10 16l-4-4 4-4M6 12h10" />
                      </>
                    )}
                  </svg>
                </button>
                <span className="st-avn st-mitip" role="tooltip">
                  {l}
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}

/** Suchtreffer: [markierte] Stellen aus FTS5 hervorheben. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]*\])/g);
  return (
    <span className="m">
      {parts.map((p, i) =>
        p.startsWith("[") && p.endsWith("]") ? (
          <mark key={i}>{p.slice(1, -1)}</mark>
        ) : (
          p
        ),
      )}
    </span>
  );
}

// ── „Weitermachen“: zuletzt bearbeitete Seiten ────────────────────────────

function Continue({
  pages,
  onOpen,
  onNew,
  active,
  userId,
}: {
  pages: PageRow[];
  onOpen: (p: PageRow) => void;
  onNew: (kind: PageKind) => void;
  active: Active[];
  userId: string;
}) {
  const hero = pages[0];
  const rest = pages.slice(1, 4);
  const [snip, setSnip] = useState("");

  useEffect(() => {
    if (!hero || !ftsAvailable) return setSnip("");
    let alive = true;
    db.getOptional<{ t: string }>(
      "SELECT substr(plaintext, 1, 400) AS t FROM pages_fts WHERE id = ?",
      [hero.id],
    )
      .then((r) => alive && setSnip(r?.t ?? ""))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [hero?.id, hero?.updated_at]);

  if (!hero) {
    return (
      <div
        className="card hero"
        style={{ marginTop: 28, cursor: "default", minHeight: 200 }}
      >
        <span className="eyebrow">Los geht’s</span>
        <span className="title">Noch keine Seiten</span>
        <span className="snip">
          Leg ein Dokument an oder starte ein Protokoll für die nächste
          Besprechung.
        </span>
        <span className="bottom">
          <button className="btn dark" onClick={() => onNew("doc")}>
            <IcDoc size={16} /> Neues Dokument
          </button>
          <button className="btn fill" onClick={() => onNew("proto")}>
            <IcProto size={16} /> Neues Protokoll
          </button>
        </span>
      </div>
    );
  }

  const d = hero.deadline && !hero.deadline_done ? due(hero.deadline) : null;
  const inHero = Array.from(
    new Map(
      active.filter((a) => a.page_id === hero.id).map((a) => [a.id, a]),
    ).values(),
  );
  const names = inHero.map((a) => (a.name || "Jemand").split(/\s/)[0]);
  const who =
    names.length === 1
      ? `${names[0]} ist gerade drin`
      : names.length > 1
        ? `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]} sind gerade drin`
        : "";
  return (
    <div
      className="st-cont"
      style={rest.length ? undefined : { gridTemplateColumns: "minmax(0,1fr)" }}
    >
      <div
        className="card hero"
        role="link"
        tabIndex={0}
        onClick={() => onOpen(hero)}
        onKeyDown={(e) => e.key === "Enter" && onOpen(hero)}
        aria-label={`${hero.title || "Ohne Titel"} öffnen`}
      >
        <span className="over">
          <span className="eyebrow">Zuletzt bearbeitet</span>
          <span className="sep" />
          <span>
            {hero.folder ?? "Ohne Ordner"}{" "}
            <span style={{ color: "#b5b1ab" }}>/</span>{" "}
            <span style={{ color: "var(--ink)", fontWeight: 500 }}>
              {KIND_LABEL[hero.kind]}
            </span>
          </span>
        </span>
        <span className="title">{hero.title || "Ohne Titel"}</span>
        {snip && <span className="snip">{snip}</span>}
        <span className="bottom">
          {d && (
            <span
              className="pill"
              style={
                d.late
                  ? { background: "var(--danger-bg)", color: "var(--danger)" }
                  : undefined
              }
            >
              <IcClock size={13} /> Frist {d.text}
            </span>
          )}
          {who ? (
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
            >
              <span style={{ display: "flex" }}>
                {inHero.slice(0, 3).map((a, i) => (
                  <span
                    key={a.id}
                    className="kav20"
                    style={{
                      width: 22,
                      height: 22,
                      marginLeft: i ? -6 : 0,
                      background: tone(a.id).bg,
                      color: tone(a.id).fg,
                      boxShadow: "0 0 0 2px #fff",
                    }}
                  >
                    {initial(a.name || "?")}
                  </span>
                ))}
              </span>
              {who}
            </span>
          ) : (
            <span>{ago(hero.updated_at)}</span>
          )}
          <span className="open">
            Öffnen <IcArrow />
          </span>
        </span>
      </div>
      {rest.length > 0 && (
        <div className="recent">
          {rest.map((p) => (
            <button key={p.id} className="card" onClick={() => onOpen(p)}>
              <span className="ic">
                <KindIcon kind={p.kind} />
              </span>
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <span
                  style={{
                    fontSize: 15,
                    fontWeight: 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {p.title || "Ohne Titel"}
                </span>
                <span style={{ fontSize: 12, color: "var(--mute-2)" }}>
                  {[
                    KIND_LABEL[p.kind],
                    ago(p.updated_at),
                    p.owner_id && p.owner_id !== userId && p.owner_name
                      ? `von ${p.owner_name.split(/\s/)[0]}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Inbox({ feed }: { feed: ReturnType<typeof inboxItems> }) {
  const whenOf = (n: number) =>
    n < 0
      ? n === -1
        ? "seit gestern"
        : `seit ${-n} Tagen`
      : n === 0
        ? "heute"
        : n === 1
          ? "morgen"
          : `in ${n} Tagen`;
  return (
    <>
      <div className="pane-head">
        <h2 className="serif">Eingang</h2>
      </div>
      {feed.map((g) => (
        <div
          key={g.label}
          style={{ marginTop: 12 }}
          id={g.label === "Neu für dich" ? "st-new" : undefined}
        >
          <p className="grp">{g.label}</p>
          {g.items.map((it) => (
            <div key={it.key} className="row ib-row">
              <span
                className="ic"
                style={
                  it.ic === "clock" && it.day! <= 1
                    ? { color: "#B3261E" }
                    : undefined
                }
              >
                {it.ic === "clock" && <IcClock size={18} />}
                {it.ic === "check" && <IcCheck size={18} />}
                {it.ic === "person" && it.person && (
                  <span
                    className="ib-av"
                    style={{
                      background: tone(it.person.id).bg,
                      color: tone(it.person.id).fg,
                    }}
                  >
                    {initial(it.person.name)}
                  </span>
                )}
              </span>
              <button className="tx ib-tx" onClick={it.open}>
                <span className="ib-t">
                  <span style={{ fontWeight: 500 }}>{it.lead}</span> {it.text}
                </span>
                <span className="m">{it.meta}</span>
              </button>
              {it.day !== undefined && (
                <span
                  className="when"
                  style={
                    it.day <= 1
                      ? { color: "#B3261E", background: "#FBE4E1" }
                      : undefined
                  }
                >
                  <IcClock size={12} /> {whenOf(it.day)}
                </span>
              )}
              {it.done && (
                <button
                  className="btn icon hover-only st-done"
                  title={it.doneLabel}
                  aria-label={it.doneLabel}
                  onClick={it.done}
                >
                  <IcDone />
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
      {!feed.length && (
        <p className="empty">Dein Eingang ist leer. Nichts wartet auf dich.</p>
      )}
    </>
  );
}

// ── Mit mir geteilt ────────────────────────────────────────────────────────

function SharedPane({
  pages,
  onOpen,
}: {
  pages: PageRow[];
  onOpen: (p: PageRow) => void;
}) {
  return (
    <>
      <div className="pane-head">
        <h2 className="serif">Mit mir geteilt</h2>
      </div>
      <div style={{ marginTop: 12 }}>
        {pages.map((p) => (
          <button key={p.id} className="row" onClick={() => onOpen(p)}>
            <span className="ic">
              <KindIcon kind={p.kind} />
            </span>
            <span className="tx">
              <span className="t">{p.title || "Ohne Titel"}</span>
              <span className="m">
                {[
                  p.folder,
                  p.owner_name ? `von ${p.owner_name.split(/\s/)[0]}` : null,
                  ago(p.updated_at),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </button>
        ))}
        {!pages.length && (
          <p className="empty">Noch hat niemand etwas mit dir geteilt.</p>
        )}
      </div>
    </>
  );
}

// ── Ordner ─────────────────────────────────────────────────────────────────

function FolderPane({
  folder,
  pages,
  onOpen,
  onNew,
}: {
  folder: FolderRow | undefined;
  pages: PageRow[];
  onOpen: (p: PageRow) => void;
  onNew: (kind: PageKind) => void;
}) {
  const [renaming, setRenaming] = useState(() =>
    location.hash.endsWith("?rename"),
  );
  const [draft, setDraft] = useState("");
  const menu = usePop();
  const add = usePop();

  useEffect(() => {
    if (folder) setDraft(folder.name);
  }, [folder?.id, folder?.name]);
  useEffect(() => {
    if (location.hash.endsWith("?rename"))
      history.replaceState(null, "", location.hash.replace("?rename", ""));
  }, []);

  if (!folder)
    return <p className="empty">Diesen Ordner gibt es nicht mehr.</p>;

  const commit = () => {
    setRenaming(false);
    const n = draft.trim();
    if (n && n !== folder.name) renameFolder(folder.id, n);
    else setDraft(folder.name);
  };

  return (
    <>
      <div className="pane-head">
        {renaming ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setDraft(folder.name);
                setRenaming(false);
              }
            }}
            aria-label="Ordnername"
          />
        ) : (
          <h2
            className="serif"
            onDoubleClick={() => setRenaming(true)}
            title="Doppelklick zum Umbenennen"
          >
            {folder.name || "Ohne Namen"}
          </h2>
        )}
        <span style={{ fontSize: 13, color: "var(--faint)" }}>
          {folder.team ? "Team" : "privat"}
        </span>
        <span style={{ flex: 1 }} />
        <div style={{ position: "relative", alignSelf: "center" }}>
          <button className="btn" onClick={add.toggle} aria-haspopup="menu">
            <IcPlus /> Neue Seite
          </button>
          <Pop
            state={add}
            label="Neue Seite"
            style={{ right: 0, top: "calc(100% + 6px)", minWidth: 200 }}
          >
            <button
              className="item"
              onClick={() => (add.close(), onNew("doc"))}
            >
              <IcDoc size={16} /> Dokument
            </button>
            <button
              className="item"
              onClick={() => (add.close(), onNew("proto"))}
            >
              <IcProto size={16} /> Protokoll
            </button>
          </Pop>
        </div>
        <div style={{ position: "relative", alignSelf: "center" }}>
          <button
            className="btn icon"
            onClick={menu.toggle}
            aria-label="Ordner-Aktionen"
            aria-haspopup="menu"
          >
            <IcMore />
          </button>
          <Pop
            state={menu}
            label="Ordner"
            style={{ right: 0, top: "calc(100% + 6px)", minWidth: 220 }}
          >
            <button
              className="item"
              onClick={() => (menu.close(), setRenaming(true))}
            >
              Umbenennen
            </button>
            <button
              className="item danger"
              onClick={async () => {
                menu.close();
                await deleteFolder(folder.id);
                go(href.start());
                toast(
                  `Ordner „${folder.name}“ gelöscht. Die Seiten darin sind noch da.`,
                );
              }}
            >
              Ordner auflösen
            </button>
          </Pop>
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        {pages.map((p) => (
          <div
            key={p.id}
            className="row"
            style={{ padding: 0, paddingRight: 8, alignItems: "center" }}
          >
            <button
              className="row"
              style={{ background: "transparent" }}
              onClick={() => onOpen(p)}
            >
              <span className="ic">
                <KindIcon kind={p.kind} />
              </span>
              <span className="tx">
                <span className="t">{p.title || "Ohne Titel"}</span>
                <span className="m">
                  {KIND_LABEL[p.kind]} · {ago(p.updated_at)}
                </span>
              </span>
            </button>
            <button
              className="btn icon danger hover-only"
              style={{ width: 30, height: 30, color: "var(--mute-2)" }}
              title="In den Papierkorb"
              aria-label={`„${p.title}“ in den Papierkorb`}
              onClick={async () => {
                await trashPage(p.id);
                toast(`„${p.title || "Ohne Titel"}“ liegt im Papierkorb.`, {
                  label: "Rückgängig",
                  run: () => restorePage(p.id),
                });
              }}
            >
              <IcTrash />
            </button>
          </div>
        ))}
        {!pages.length && (
          <p className="empty">
            Noch leer. Mit „Neue Seite“ legst du hier die erste an.
          </p>
        )}
      </div>
    </>
  );
}

// ── Papierkorb ─────────────────────────────────────────────────────────────

function TrashPane({ rows }: { rows: TrashRow[] }) {
  const [armed, setArmed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const arm = (id: string) => {
    setArmed(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setArmed(null), 4000);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const days = useMemo(
    () => (iso: string) =>
      Math.max(0, 30 - Math.floor((Date.now() - Date.parse(iso)) / 864e5)),
    [],
  );

  return (
    <>
      <div className="pane-head">
        <h2 className="serif">Papierkorb</h2>
        <span style={{ flex: 1 }} />
        {rows.length > 0 && (
          <button
            className={`btn danger${armed === "*" ? " armed" : ""}`}
            style={{ alignSelf: "center" }}
            onClick={async () => {
              if (armed !== "*") return arm("*");
              setArmed(null);
              const n = await emptyTrash();
              toast(
                n === 1
                  ? "1 Seite endgültig gelöscht."
                  : `${n} Seiten endgültig gelöscht.`,
              );
            }}
          >
            {armed === "*" ? "Wirklich alles löschen?" : "Papierkorb leeren"}
          </button>
        )}
      </div>
      <div style={{ marginTop: 12 }}>
        {rows.map((p) => (
          <div
            key={p.id}
            className="row"
            style={{ cursor: "default", alignItems: "center" }}
          >
            <span className="ic" style={{ color: "var(--faint)" }}>
              <KindIcon kind={p.kind} />
            </span>
            <span className="tx">
              <span className="t" style={{ color: "var(--mute)" }}>
                {p.title || "Ohne Titel"}
              </span>
              <span className="m">
                Gelöscht {ago(p.trash_at)} · noch {days(p.trash_at)} Tage
              </span>
            </span>
            <button
              className="btn"
              style={{ height: 32, fontSize: 13 }}
              onClick={() => restorePage(p.id)}
            >
              Wiederherstellen
            </button>
            <button
              className={`btn danger${armed === p.id ? " armed" : ""}`}
              style={{ height: 32, fontSize: 13 }}
              onClick={async () => {
                if (armed !== p.id) return arm(p.id);
                setArmed(null);
                await purgePage(p.id);
              }}
            >
              {armed === p.id ? "Wirklich löschen?" : "Endgültig löschen"}
            </button>
          </div>
        ))}
        {!rows.length && <p className="empty">Der Papierkorb ist leer.</p>}
      </div>
    </>
  );
}

/** „+“ bei den Ordnern: privat oder in einem Team. */
function NewFolder({
  teams,
  onCreate,
}: {
  teams: { id: string; name: string }[];
  onCreate: (teamWs: string | null) => void;
}) {
  const pop = usePop();
  if (!teams.length) {
    return (
      <button
        className="btn icon"
        style={{ width: 26, height: 26 }}
        aria-label="Neuer Ordner"
        title="Neuer Ordner"
        onClick={() => onCreate(null)}
      >
        <IcPlus />
      </button>
    );
  }
  return (
    <span style={{ position: "relative" }}>
      <button
        className="btn icon"
        style={{ width: 26, height: 26 }}
        aria-label="Neuer Ordner"
        title="Neuer Ordner"
        onClick={pop.toggle}
        aria-haspopup="menu"
      >
        <IcPlus />
      </button>
      <Pop
        state={pop}
        label="Neuer Ordner"
        style={{ right: 0, top: "calc(100% + 6px)", minWidth: 220 }}
      >
        <button className="item" onClick={() => (pop.close(), onCreate(null))}>
          <IcFolder /> Privater Ordner
        </button>
        {teams.map((t) => (
          <button
            key={t.id}
            className="item"
            onClick={() => (pop.close(), onCreate(t.id))}
          >
            <IcTeam /> Ordner in „{t.name}“
          </button>
        ))}
      </Pop>
    </span>
  );
}
