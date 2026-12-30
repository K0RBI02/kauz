import { PrintEnd } from '../ui/printEnd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GroupMembers, Lock } from '../ui/group';
import { agentOf, AGENTS, AGENTS_HERE, agentsIn } from '../lib/agents';
import { AuthorsChip, CreatedChip, DeadlineChip, roleLabel } from '../ui/DocChrome';
import { ownsPage } from '../lib/groups';
import { PeoplePicker, useAttendees, useKnownPeople } from '../ui/protoPeople';
import { Wordmark } from '../components/Wordmark';
import type * as Y from 'yjs';
import { Editor } from '../components/Editor';
import { Dictate } from '../editor/Dictate';
import { ProtoEditor, protoToDoc, type LineInfo, type Member, type ProtoApi } from '../editor/proto';
import { createPage, endMeeting, MAY_FILE, MY_ROLE, reopenMeeting, restorePage, search, trashPage, type PageKind, type SearchHit } from '../lib/pages';
import { signOut } from '../lib/sync';
import { printPage, savePdf } from '../lib/system';
import { issueCode, rejectRequest } from '../lib/team';
import { SHARE_BASE } from '../ui/cfg';
import { ago, dateLine, go, greeting, href, toast, Toaster, ts, useRoute, useWatch } from '../ui/hooks';
import { useAgentNews } from '../lib/agent';
import { Empty } from '../ui/empty';
import { inboxItems, useInboxData, whenOf } from '../ui/inbox';
import { numChoices, pickNumber, RequestRow, useRequests } from '../ui/requests';
import { initial, tone } from '../ui/people';
import { LONG_OPEN, openSince, ProtoSummary, assigneeName, protoDateLine, protoElapsed, useProtoPause } from '../ui/ProtoChrome';
import type { Ctx } from '../ui/platform';

/*
 * Handy = Werkzeug, nicht die ganze App (nach den Handy-Entwürfen im Prototyp):
 *   Protokoll schnell aufnehmen · Dokumente lesen · Aufgaben und Erwähnungen sehen ·
 *   Anmeldungen am Rechner mit Code bestätigen. Kein langes Schreiben, keine Einstellungen.
 */

const sv = (sw = 1.8, size = 20) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: sw,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
});

/** Strich unter der Kopfzeile, sobald gescrollt wurde. */
function useScrolled() {
  const [s, set] = useState(false);
  useEffect(() => {
    const on = () => set(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return s;
}

export function MobileApp({ ctx }: { ctx: Ctx }) {
  const route = useRoute();
  const tab = location.hash.startsWith('#/m/') ? location.hash.slice(4).split('/')[0] : 'home';
  return (
    <div className="m-app">
      {route.name === 'page' ? (
        <MPage key={route.id} id={route.id} kind={route.kind} ctx={ctx} />
      ) : (
        <MShell
          ctx={ctx}
          tab={route.name === 'start' && (route.pane === 'folder' || route.pane === 'trash' || route.pane === 'shared') ? 'folders' : tab}
          folder={
            route.name === 'start' ? (route.pane === 'folder' ? route.id : route.pane === 'trash' ? 'trash' : route.pane === 'shared' ? 'shared' : null) : null
          }
        />
      )}
      <Toaster />
    </div>
  );
}

// ── Start, Ordner, Suche ───────────────────────────────────────────────────

function MShell({ ctx, tab, folder }: { ctx: Ctx; tab: string; folder: string | null }) {
  const scrolled = useScrolled();
  const { tasks, mentions, pages } = useInboxData(ctx.userId, ctx.name);
  const open = (p: { id: string; kind: PageKind }) => go(href.page(p.kind, p.id));
  const feed = inboxItems(pages, tasks, mentions, open, ctx.userId, useAgentNews()).flatMap((g) => g.items);
  const todo = feed.filter((x) => x.ic !== 'person');
  const rq = useRequests(ctx.userId);
  const [seen, setSeen] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('kauz.seenMentions') || '[]');
    } catch {
      return [];
    }
  });
  const ments = feed
    .filter((x) => x.ic === 'person' && !seen.includes(x.key))
    .map((x) => ({
      ...x,
      doneLabel: x.doneLabel ?? 'Als gelesen markieren',
      done: x.done ?? (() => {
        const n = [...seen, x.key].slice(-200);
        setSeen(n);
        try {
          localStorage.setItem('kauz.seenMentions', JSON.stringify(n));
        } catch {
          /* egal */
        }
      })
    }));
  const [fname] = useWatch<{ name: string }>('SELECT name FROM folders WHERE id = ?', [folder ?? ''], !!folder && folder !== 'trash' && folder !== 'shared');
  const title =
    tab === 'home'
      ? 'Kauz'
      : tab === 'search'
        ? 'Suchen'
        : folder === 'trash'
          ? 'Papierkorb'
          : folder === 'shared'
            ? 'Mit mir geteilt'
            : folder
              ? fname?.name || 'Ordner'
              : 'Ordner';
  const Name = ctx.name ? ctx.name.charAt(0).toUpperCase() + ctx.name.slice(1) : '';

  const record = async () => {
    const id = await createPage(ctx.workspaceId, ctx.userId, 'proto');
    sessionStorage.setItem('kauz.autoRec', id);
    go(href.page('proto', id));
  };

  return (
    <div className="m-shell">
      <header className="m-hdr2" style={{ borderBottomColor: scrolled ? '#DFDED9' : 'transparent' }}>
        {folder && (
          <button className="m-tap m-back" onClick={() => go('#/m/folders')} aria-label="Zurück">
            <svg {...sv(1.8)}>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        {tab === 'home' ? (
          <Wordmark className="wordmark m-hdr-t" style={{ fontSize: 21 }} />
        ) : (
          <span className="m-hdr-t" style={{ fontSize: 17, fontWeight: 600 }}>
            {title}
          </span>
        )}
        <Bell ctx={ctx} />
      </header>
      <main className="m-main2">
        {tab === 'search' ? (
          <MSearch ctx={ctx} />
        ) : tab === 'folders' ? (
          folder ? (
            <MFolder id={folder} ctx={ctx} />
          ) : (
            <MFolders ctx={ctx} />
          )
        ) : (
          <>
            <p className="m-date">{dateLine().replace(/ \d{4}$/, '')}</p>
            <h1 className="m-greet">{greeting(Name)}</h1>
            <button className="m-tap m-fake" onClick={() => go('#/m/search')}>
              <svg {...sv(1.8, 18)}>
                <circle cx="11" cy="11" r="6.5" />
                <path d="M16 16l4 4" />
              </svg>
              Suchen
            </button>
            {rq.items.length > 0 && (
              <section>
                <div className="m-sec2">
                  <h2>Wartet auf dich</h2>
                  <span>{rq.items.length}</span>
                </div>
                {rq.items.map((r) => (
                  <RequestRow key={r.key} r={r} reload={rq.reload} mobile />
                ))}
              </section>
            )}
            {!todo.length && !ments.length && <Empty scene="inbox" title="Heute nichts los." text="Nichts wartet auf dich." />}
            <section hidden={!todo.length && !ments.length}>
              <div className="m-sec2">
                <h2>Aufgaben</h2>
                <span>{todo.length || ''}</span>
              </div>
              {todo.map((x) => (
                <FeedRow key={x.key} x={x} />
              ))}
              {!todo.length && <p className="m-none">Gerade nichts für dich zu tun.</p>}
            </section>
            <section hidden={!todo.length && !ments.length}>
              <div className="m-sec2">
                <h2>Neu für dich</h2>
                <span>{ments.length || ''}</span>
              </div>
              {ments.map((x) => (
                <FeedRow key={x.key} x={x} />
              ))}
              {!ments.length && <p className="m-none">Nichts Neues.</p>}
            </section>
          </>
        )}
      </main>
      <nav className="m-nav" aria-label="Bereiche">
        <div className="m-tabs2">
          <span
            className="m-tabpill"
            aria-hidden="true"
            style={{
              transform: `translateX(${Math.max(0, ['home', 'folders', 'search'].indexOf(tab)) * 100}%)`,
              opacity: ['home', 'folders', 'search'].includes(tab) ? 1 : 0
            }}
          />
          {(
            [
              ['home', 'Start', '#/', <path key="h" d="M4 10.5L12 4l8 6.5V20h-5.5v-5.5h-5V20H4z" />],
              ['folders', 'Ordner', '#/m/folders', <path key="f" d="M3.5 6.5h6l2 2h9v10h-17z" />],
              [
                'search',
                'Suchen',
                '#/m/search',
                <g key="s">
                  <circle cx="11" cy="11" r="6.5" />
                  <path d="M16 16l4 4" />
                </g>
              ]
            ] as const
          ).map(([k, l, to, ic]) => (
            <button key={k} className="m-tap m-tab" aria-current={tab === k} aria-label={l} onClick={() => go(to)}>
              <span style={{ position: 'relative', display: 'flex' }}>
                <svg {...sv(1.8, 22)}>{ic}</svg>
                {k === 'home' && todo.length + ments.length + rq.items.length > 0 && <span className="m-dotb" aria-hidden="true" />}
              </span>
              {l}
            </button>
          ))}
        </div>
        <button className="m-tap m-rec" onClick={record} aria-label="Protokoll aufnehmen" title="Protokoll aufnehmen">
          <svg {...sv(1.8, 24)}>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
          </svg>
        </button>
      </nav>
    </div>
  );
}

function FeedRow({ x }: { x: ReturnType<typeof inboxItems>[number]['items'][number] }) {
  const [gone, setGone] = useState(false);
  const done = x.done && (() => (setGone(true), setTimeout(() => x.done?.(), 180)));
  const late = x.day !== undefined && x.day <= 1;
  return (
    <div className="m-feed" style={gone ? { opacity: 0, transition: 'opacity .18s ease' } : undefined}>
      <button className="m-tap m-feed-tx" onClick={x.open}>
        <span className="m-feed-t">
          <span style={{ fontWeight: 600 }}>{x.lead}</span> {x.text}
        </span>
        <span className="m-feed-m">
          {x.day !== undefined && (
            <span
              className="m-when"
              style={{
                color: late ? '#B3261E' : '#55524E',
                background: late ? '#FBE4E1' : '#E7E7E3'
              }}
            >
              {whenOf(x.day)}
            </span>
          )}
          {x.meta}
        </span>
      </button>
      {done && (
        <button className="m-tap m-done" onClick={done} aria-label={x.doneLabel}>
          <svg {...sv(2, 18)}>
            <path d="M5 12l5 5 9-10" />
          </svg>
        </button>
      )}
    </div>
  );
}

function MSearch({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const recent = useWatch<{
    id: string;
    kind: PageKind;
    title: string;
    updated_at: string;
    folder: string | null;
  }>(
    'SELECT p.id, p.kind, p.title, p.updated_at, f.name AS folder FROM pages p LEFT JOIN folders f ON f.id = p.folder_id WHERE p.trash_at IS NULL ORDER BY p.updated_at DESC LIMIT 12',
    []
  );
  const meta = new Map(recent.map((r) => [r.id, r]));
  useEffect(() => {
    let alive = true;
    if (q.trim()) search(q).then((h) => alive && setHits(h));
    else setHits([]);
    return () => {
      alive = false;
    };
  }, [q]);
  const KN = { doc: 'Dokument', proto: 'Protokoll' } as const;
  const rows = q.trim()
    ? hits.map((h) => ({
        id: h.id,
        kind: h.kind,
        title: h.title,
        meta: [KN[h.kind], meta.get(h.id)?.folder].filter(Boolean).join(' · ')
      }))
    : recent.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        meta: [KN[r.kind], r.folder, ago(r.updated_at)].filter(Boolean).join(' · ')
      }));
  return (
    <>
      <div className="m-q">
        <svg {...sv(1.8, 18)}>
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4 4" />
        </svg>
        <input
          className="m-in"
          type="search"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Seiten, Ordner, Personen"
          aria-label="Suchen"
        />
      </div>
      {q.trim() && !rows.length ? (
        <Empty small scene="search" title={`Nichts gefunden für „${q.trim()}“`} text="Vielleicht heißt es anders?" />
      ) : (
        <p className="m-reshead">{q.trim() ? `${rows.length} Treffer` : 'Zuletzt geöffnet'}</p>
      )}
      {rows.map((r) => (
        <button key={r.id} className="m-tap m-res" onClick={() => go(href.page(r.kind, r.id))}>
          <span style={{ fontSize: 15, fontWeight: 500 }}>{r.title || 'Ohne Titel'}</span>
          <span style={{ fontSize: 12, color: '#6B6863' }}>{r.meta}</span>
        </button>
      ))}
      {q.trim() && (
        <button
          className="m-tap m-create"
          onClick={async () => {
            const id = await createPage(ctx.workspaceId, ctx.userId, 'doc', {
              title: q.trim()
            });
            go(href.page('doc', id));
          }}
        >
          <svg {...sv(2, 16)}>
            <path d="M12 5v14M5 12h14" />
          </svg>
          Neue Seite „{q.trim()}“
        </button>
      )}
    </>
  );
}

function MFolders({ ctx }: { ctx: Ctx }) {
  const folders = useWatch<{ id: string; name: string; n: number; system: number | null }>(
    `SELECT f.id, f.name, f.system, (SELECT count(*) FROM pages p WHERE p.folder_id = f.id AND p.trash_at IS NULL) AS n,
            CASE WHEN w.kind = 'team' THEN 1 ELSE 0 END AS team
     FROM folders f LEFT JOIN workspaces w ON w.id = f.workspace_id ORDER BY team, w.name, f.pos, f.name`,
    []
  );
  const [shared] = useWatch<{ n: number }>(
    `SELECT count(*) AS n FROM pages p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.trash_at IS NULL AND coalesce(w.owner_id, p.id) <> ?`,
    [ctx.userId]
  );
  const [trash] = useWatch<{ n: number }>(`SELECT count(*) AS n FROM pages p WHERE trash_at IS NOT NULL AND ${MAY_FILE}`, [ctx.userId]);
  const Row = ({ to, name, n, ink, ic, locked }: { to: string; name: string; n: number; ink: string; ic: React.ReactNode; locked?: boolean }) => (
    <button className="m-tap m-fo" onClick={() => go(to)} style={{ color: ink }}>
      <span style={{ flex: 'none', display: 'flex', color: ink }}>
        <svg {...sv(1.7, 20)}>{ic}</svg>
      </span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 500 }}>{name}</span>
      {locked && <Lock />}
      <span style={{ fontSize: 13, color: '#716D67' }}>{n}</span>
    </button>
  );
  return (
    <div style={{ marginTop: 8 }}>
      {folders.map((f) => (
        <Row
          key={f.id}
          to={href.folder(f.id)}
          name={f.name || 'Ohne Namen'}
          n={f.n}
          locked={!!f.system}
          ink="#1F1E1D"
          ic={<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />}
        />
      ))}
      <div aria-hidden="true" style={{ height: 1, background: '#E1E0DB', margin: '10px 0' }} />
      <Row
        to={href.shared()}
        name="Mit mir geteilt"
        n={shared?.n ?? 0}
        ink="#1F4F99"
        ic={
          <>
            <circle cx="9" cy="9" r="3.2" />
            <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
            <circle cx="17" cy="8" r="2.4" />
            <path d="M15.5 13.6A4.5 4.5 0 0 1 21 18" />
          </>
        }
      />
      <Row to={href.trash()} name="Papierkorb" n={trash?.n ?? 0} ink="#6B6863" ic={<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />} />
    </div>
  );
}

function MFolder({ id, ctx }: { id: string; ctx: Ctx }) {
  const list =
    id === 'trash'
      ? `p.trash_at IS NOT NULL AND ${MAY_FILE} ORDER BY p.trash_at DESC`
      : id === 'shared'
        ? 'p.trash_at IS NULL AND coalesce(w.owner_id, p.id) <> ? ORDER BY p.updated_at DESC'
        : 'p.folder_id = ? AND p.trash_at IS NULL ORDER BY p.updated_at DESC';
  const pages = useWatch<{
    id: string;
    kind: PageKind;
    title: string;
    updated_at: string;
    owner_id: string;
    owner_name: string | null;
    gone: number;
    may_file: number;
  }>(
    `SELECT p.id, p.kind, p.title, p.updated_at, p.owner_id, m.name AS owner_name, p.trash_at IS NOT NULL AS gone, ${MAY_FILE} AS may_file
     FROM pages p LEFT JOIN workspaces w ON w.id = p.workspace_id
     LEFT JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = p.owner_id
     WHERE ${list}`,
    [ctx.userId, id === 'trash' || id === 'shared' ? ctx.userId : id]
  );
  const [group] = useWatch<{ ws: string; name: string; n: number }>(
    `SELECT w.id AS ws, w.name, (SELECT count(*) FROM workspace_members m WHERE m.workspace_id = w.id) AS n
     FROM folders f JOIN workspaces w ON w.id = f.workspace_id WHERE f.id = ? AND w.kind = 'team' AND w.company_id IS NOT NULL`,
    [id]
  );
  const [people, setPeople] = useState(false);
  const KN = { doc: 'Dokument', proto: 'Protokoll' } as const;
  return (
    <div style={{ marginTop: 8 }}>
      {group && (
        <div className="m-grp">
          <button className="m-tap m-grp-h" aria-expanded={people} onClick={() => setPeople(!people)}>
            <span>{group.name}</span>
            <span>{group.n === 1 ? '1 Mitglied' : `${group.n} Mitglieder`}</span>
          </button>
          {people && <GroupMembers ws={group.ws} userId={ctx.userId} />}
        </div>
      )}
      {pages.map((p) => (
        <div key={p.id} className="m-file">
          <button
            className="m-tap m-file-tx"
            style={{ color: p.gone ? '#55524E' : '#1F1E1D' }}
            onClick={() => (p.gone ? toast('Erst zurückholen, dann öffnen.') : go(href.page(p.kind, p.id)))}
          >
            <span
              style={{
                fontSize: 15,
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {p.title || 'Ohne Titel'}
            </span>
            <span style={{ fontSize: 12, color: '#6B6863' }}>
              {KN[p.kind]} ·{' '}
              {p.gone
                ? 'im Papierkorb'
                : `${p.owner_id === ctx.userId ? 'von dir' : `von ${(p.owner_name || 'jemandem').split(/\s/)[0]}`} · ${ago(p.updated_at)}`}
            </span>
          </button>
          {p.gone ? (
            <button className="m-tap m-restore" onClick={() => restorePage(p.id)}>
              Zurückholen
            </button>
          ) : (
            !!p.may_file && (
              <button
                className="m-tap m-trash"
                aria-label="In den Papierkorb"
                onClick={async () => {
                  await trashPage(p.id);
                  toast(`„${p.title || 'Ohne Titel'}“ liegt im Papierkorb.`, {
                    label: 'Rückgängig',
                    run: () => restorePage(p.id)
                  });
                }}
              >
                <svg {...sv(1.7, 18)}>
                  <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
                </svg>
              </button>
            )
          )}
        </div>
      ))}
      {!pages.length && (
        <>
          {id === 'trash' && <Empty scene="trash" title="Alles aufgeräumt." text="Der Papierkorb ist leer." />}
          {id === 'shared' && <Empty scene="shared" title="Neben dir ist noch frei." text="Noch hat niemand etwas mit dir geteilt." />}
          {id !== 'trash' && id !== 'shared' && <Empty scene="folder" title="Noch ein weißes Blatt." />}
        </>
      )}
      {id === 'trash' && pages.length > 0 && <p style={{ margin: '16px 4px 0', fontSize: 12.5, color: '#6B6863' }}>Endgültig löschen geht am Rechner im Papierkorb.</p>}
    </div>
  );
}

// ── Glocke: Anmelde-Anfragen und Abmelden ─────────────────────────────────

type Req = { id: string; device: string; status: string; created_at: string; num?: number | null };

function Bell({ ctx }: { ctx: Ctx }) {
  const reqs = useWatch<Req>(
    "SELECT id, device, status, created_at, num FROM auth_reqs WHERE user_id = ? AND status IN ('pending', 'shown', 'locked') ORDER BY created_at DESC",
    [ctx.userId]
  );
  // Alte Anfragen (älter als 10 Min.) nicht mehr anbieten
  const open = reqs.filter((r) => Date.now() - ts(r.created_at) < 10 * 60000);
  const [on, setOn] = useState(false);
  const [closing, setClosing] = useState(false);
  const [code, setCode] = useState<{
    req: Req;
    code: string;
    until: number;
  } | null>(null);
  const [outArmed, setOutArmed] = useState(false);
  const close = () => {
    setClosing(true);
    setTimeout(() => (setOn(false), setClosing(false), setOutArmed(false)), 150);
  };

  const show = async (r: Req) => {
    close();
    try {
      const c = await issueCode(r.id);
      setCode({ req: r, code: c, until: Date.now() + 30000 });
    } catch (e) {
      toast(`Code geht gerade nicht: ${(e as Error).message}`);
    }
  };

  return (
    <>
      <button
        className="m-tap m-bell"
        onClick={() => (on ? close() : setOn(true))}
        aria-label={open.length ? `Benachrichtigungen, ${open.length} offen` : 'Benachrichtigungen'}
        aria-expanded={on}
      >
        <svg {...sv(1.7, 22)}>
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
          <path d="M10 20.5a2 2 0 0 0 4 0" />
        </svg>
        {open.length > 0 && <span className="m-bell-dot" aria-hidden="true" />}
      </button>
      {on && (
        <>
          <div onClick={close} aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 25 }} />
          <div className="m-dock" data-side="down" data-closing={closing} role="dialog" aria-label="Benachrichtigungen">
            <p className="m-dock-h">Benachrichtigungen</p>
            {open.map((r) => (
              <div key={r.id} style={{ padding: '10px 4px', borderTop: '1px solid #E3E2DD' }}>
                <p
                  style={{
                    margin: 0,
                    fontSize: 15,
                    fontWeight: 600,
                    color: '#1F1E1D'
                  }}
                >
                  Anmeldung angefragt
                </p>
                <p
                  style={{
                    margin: '2px 0 10px',
                    fontSize: 13,
                    color: '#6B6863'
                  }}
                >
                  {r.device || 'Ein Rechner'} · {ago(r.created_at)}
                </p>
                {r.num != null ? (
                  <>
                    <p style={{ margin: '-4px 0 10px', fontSize: 13, color: '#6B6863' }}>Warst du das? Tippe die Zahl, die dort angezeigt wird.</p>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {numChoices(r.id, r.num).map((n) => (
                        <button
                          key={n}
                          className="m-tap m-show m-num"
                          onClick={() => {
                            close();
                            pickNumber(r.id, n).catch((e) => toast(`Das hat nicht geklappt: ${(e as Error).message}`));
                          }}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                    <button
                      className="m-tap m-deny"
                      style={{ width: '100%', marginTop: 8 }}
                      onClick={() => {
                        close();
                        rejectRequest(r.id).then(() => toast('Anmeldung abgelehnt.'));
                      }}
                    >
                      Nein, das war ich nicht
                    </button>
                  </>
                ) : (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      className="m-tap m-deny"
                      onClick={() => {
                        close();
                        rejectRequest(r.id).then(() => toast('Anmeldung abgelehnt.'));
                      }}
                    >
                      Ablehnen
                    </button>
                    <button className="m-tap m-show" onClick={() => show(r)}>
                      Code zeigen
                    </button>
                  </div>
                )}
              </div>
            ))}
            {!open.length && (
              <p
                style={{
                  margin: 0,
                  padding: '10px 4px 6px',
                  borderTop: '1px solid #E3E2DD',
                  fontSize: 14,
                  color: '#6B6863'
                }}
              >
                Keine offenen Anfragen.
              </p>
            )}
            <div className="m-dock-foot">
              <button
                className="m-tap m-out"
                style={{
                  background: outArmed ? '#FBE4E1' : 'transparent',
                  fontWeight: outArmed ? 700 : 600
                }}
                onClick={() => {
                  if (!outArmed) {
                    setOutArmed(true);
                    setTimeout(() => setOutArmed(false), 4000);
                    return;
                  }
                  signOut();
                }}
              >
                <svg {...sv(1.7, 18)}>
                  <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
                  <path d="M10 16l-4-4 4-4M6 12h10" />
                </svg>
                {outArmed ? 'Wirklich abmelden?' : `Abmelden (${ctx.email})`}
              </button>
            </div>
          </div>
        </>
      )}
      {code && <CodeOverlay code={code} onNew={() => show(code.req)} onClose={() => setCode(null)} />}
    </>
  );
}

function CodeOverlay({ code, onNew, onClose }: { code: { req: Req; code: string; until: number }; onNew: () => void; onClose: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, code.until - now);
  const expired = left === 0;
  return (
    <div className="m-fade m-codebg" role="dialog" aria-modal="true" aria-label="Anmeldecode" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 320 }}>
        <p style={{ margin: 0, fontSize: 14, fontWeight: 500, opacity: 0.9 }}>Anmeldecode für {code.req.device || 'einen Rechner'}</p>
        {expired ? (
          <>
            <p style={{ margin: '14px 0 0', fontSize: 22, fontWeight: 600 }}>Code abgelaufen</p>
            <p style={{ margin: '6px 0 0', fontSize: 14, opacity: 0.9 }}>Fordere einen neuen an.</p>
          </>
        ) : (
          <>
            <p
              aria-live="polite"
              style={{
                margin: '14px 0 0',
                fontFamily: 'var(--mono)',
                fontSize: 52,
                lineHeight: 1,
                letterSpacing: '.04em'
              }}
            >
              {code.code}
            </p>
            <div
              aria-hidden="true"
              style={{
                margin: '22px auto 0',
                width: 200,
                height: 3,
                borderRadius: 999,
                background: 'rgba(242, 243, 241,0.3)',
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${(left / 30000) * 100}%`,
                  height: '100%',
                  background: '#F2F3F1',
                  borderRadius: 999,
                  transition: 'width .25s linear'
                }}
              />
            </div>
            <p style={{ margin: '10px 0 0', fontSize: 13, opacity: 0.85 }}>Noch {Math.ceil(left / 1000)} Sekunden gültig</p>
          </>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 28 }}>
          <button className="m-tap m-code-new" onClick={onNew}>
            Neuer Code
          </button>
          <button className="m-tap m-code-ok" onClick={onClose}>
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}

/** Opens a page as soon as it is there. A link can point to a deleted page or be faster than the sync. */
function MPage({ id, kind, ctx }: { id: string; kind: PageKind; ctx: Ctx }) {
  const [page] = useWatch<{ id: string }>('SELECT id FROM pages WHERE id = ?', [id]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(t);
  }, []);
  if (page) return kind === 'proto' ? <MProto id={id} ctx={ctx} /> : <MDoc id={id} ctx={ctx} />;
  return (
    <>
      <header className="m-prhdr">
        <a className="m-tap m-back" href="#/" aria-label="Zurück zur Startseite">
          <svg {...sv(1.8)}>
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
      </header>
      {waited && (
        <Empty scene="gone" title="Hier war mal was." text="Die Seite gibt es nicht mehr, oder sie ist noch nicht synchronisiert." />
      )}
    </>
  );
}

// ── Dokument: Leseansicht wie das PDF, zoombar ────────────────────────────


const PAGE_W = 794; // A4 bei 96 dpi, wie der PDF-Export

function MDoc({ id, ctx }: { id: string; ctx: Ctx }) {
  const [row] = useWatch<{
    title: string;
    workspace_id: string;
    folder: string | null;
    deadline: string | null;
    deadline_done: number;
    ws_kind: string | null;
    company: string | null;
    n: number;
    created_at: string;
    updated_at: string;
    owner_id: string;
    my_role: string | null;
    in_ws: number;
  }>(
    `SELECT p.title, p.workspace_id, f.name AS folder, p.deadline, p.deadline_done, w.kind AS ws_kind, w.company_id AS company, p.created_at, p.updated_at, p.owner_id,
            (SELECT count(*) FROM workspace_members m WHERE m.workspace_id = p.workspace_id) AS n,
            ${MY_ROLE} AS my_role,
            (SELECT count(*) FROM workspace_members m WHERE m.workspace_id = p.workspace_id AND m.user_id = ?) AS in_ws
     FROM pages p LEFT JOIN folders f ON f.id = p.folder_id LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?`,
    [ctx.userId, ctx.userId, ctx.userId, id]
  );
  // einzeln für diese Seite freigegebene Personen („Nur diese Seite“)
  const pageMembers = useWatch<{ user_id: string; name: string; email: string; role: string }>(
    'SELECT user_id, name, email, role FROM page_members WHERE page_id = ? ORDER BY created_at',
    [id]
  );
  const [share] = useWatch<{ id: string }>('SELECT id FROM shares WHERE page_id = ? ORDER BY created_at DESC LIMIT 1', [id]);
  const people = useWatch<{
    user_id: string;
    name: string;
    email: string;
    role: string;
  }>('SELECT m.user_id, m.name, m.email, m.role FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ?', [id]);
  const view = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const fit = () => Math.max(0.2, ((view.current?.clientWidth ?? 390) - 24) / PAGE_W);
  const [z, setZ] = useState(0.45);
  const [h, setH] = useState(1600);
  const [sheet, setSheet] = useState<null | 'share' | 'outline'>(null);
  const [heads, setHeads] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setZ(fit());
    // Höhe und Überschriften nachführen – nur neu zeichnen, wenn sich etwas geändert hat
    const t = setInterval(() => {
      const el = page.current;
      if (!el) return;
      const nh = Math.max(400, el.offsetHeight);
      setH((old) => (old === nh ? old : nh));
      const nx = Array.from(el.querySelectorAll('.kbody > h2'))
        .map((e) => (e.textContent ?? '').replace(/\s*\[\^\d{1,3}\]/g, '').trim())
        .filter(Boolean);
      setHeads((old) => (old.length === nx.length && old.every((x, i) => x === nx[i]) ? old : nx));
    }, 600);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const zRef = useRef(z);
  zRef.current = z;
  const keep = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const zoomAt = (nz: number, cx?: number, cy?: number) => {
    const v = view.current;
    if (!v) return setZ(nz);
    const r = v.getBoundingClientRect();
    const x = cx ?? r.left + r.width / 2;
    const y = cy ?? r.top + r.height / 2;
    const z0 = zRef.current;
    nz = Math.max(fit(), Math.min(2.5, nz));
    // Stelle unter dem Finger merken; gescrollt wird gleich nach dem Neusetzen (ohne Ruckeln)
    keep.current = { px: (v.scrollLeft + (x - r.left) - 12) / z0, py: (v.scrollTop + (y - r.top) - 12) / z0, x: x - r.left, y: y - r.top };
    setZ(nz);
  };
  useLayoutEffect(() => {
    const v = view.current;
    const k = keep.current;
    if (!v || !k) return;
    keep.current = null;
    v.scrollLeft = k.px * z + 12 - k.x;
    v.scrollTop = k.py * z + 12 - k.y;
  }, [z]);
  // Zwei Finger, Doppeltippen, Strg+Mausrad
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let tapAt = 0;
    let pinch: { d: number; z: number; cx: number; cy: number; k: number } | null = null;
    const box = v.firstElementChild as HTMLElement | null;
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || pinch) return;
      const now = Date.now();
      if (now - tapAt < 300) {
        zoomAt(zRef.current > fit() + 0.05 ? fit() : 1, e.clientX, e.clientY);
        tapAt = 0;
      } else tapAt = now;
    };
    const ts = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const [a, b] = [e.touches[0], e.touches[1]];
      const r = v.getBoundingClientRect();
      pinch = {
        d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        z: zRef.current,
        cx: (a.clientX + b.clientX) / 2,
        cy: (a.clientY + b.clientY) / 2,
        k: 1
      };
      if (box) box.style.transformOrigin = `${v.scrollLeft + pinch.cx - r.left}px ${v.scrollTop + pinch.cy - r.top}px`;
    };
    // beim Ziehen nur per CSS skalieren (flüssig), beim Loslassen wirklich neu setzen
    const tm = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const lo = fit() / pinch.z;
      const hi = 2.5 / pinch.z;
      pinch.k = Math.max(lo, Math.min(hi, d / pinch.d));
      if (box) box.style.transform = `scale(${pinch.k})`;
    };
    const te = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const p = pinch;
      pinch = null;
      if (box) box.style.transform = '';
      if (Math.abs(p.k - 1) > 0.01) zoomAt(p.z * p.k, p.cx, p.cy);
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomAt(zRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY);
    };
    const rs = () => zRef.current < fit() && setZ(fit());
    v.addEventListener('pointerdown', down);
    v.addEventListener('touchstart', ts, { passive: true });
    v.addEventListener('touchmove', tm, { passive: false });
    v.addEventListener('touchend', te);
    v.addEventListener('touchcancel', te);
    v.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('resize', rs);
    return () => {
      v.removeEventListener('pointerdown', down);
      v.removeEventListener('touchstart', ts);
      v.removeEventListener('touchmove', tm);
      v.removeEventListener('touchend', te);
      v.removeEventListener('touchcancel', te);
      v.removeEventListener('wheel', wheel);
      window.removeEventListener('resize', rs);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const vis = share
    ? { label: 'ÖFFENTLICH', bg: '#FCEFD3', ink: '#7A4E08' }
    : row && row.n > 1
      ? { label: 'TEAM', bg: '#EAF1FA', ink: '#1F4F99' }
      : pageMembers.length
        ? { label: 'GETEILT', bg: '#EAF1FA', ink: '#1F4F99' }
        : { label: 'PRIVAT', bg: '#E7E7E3', ink: '#3F3C39' };
  const reader = row?.my_role === 'reader';
  const viewer = row?.my_role === 'viewer';
  const known = useKnownPeople(ctx.userId);
  const names = useMemo(() => [...AGENTS, ...known], [known]);
  const dn =
    row?.deadline && !row.deadline_done ? Math.round((new Date(row.deadline + 'T00:00:00').getTime() - new Date().setHours(0, 0, 0, 0)) / 864e5) : null;
  // Seite eines anderen Bereichs, die nur mit mir geteilt ist: kein eigener Ordner
  const crumb = `${row && !row.in_ws ? 'Mit mir geteilt' : (row?.folder ?? 'Privat')} / ${row?.title || 'Ohne Titel'}`;

  return (
    <div className="m-docv">
      <header className="m-dochdr">
        <a className="m-tap m-back" href="#/" aria-label="Zurück zur Startseite">
          <svg {...sv(1.8)}>
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        <span className="m-crumb">{crumb}</span>
        {(reader || viewer) && <span className="m-rochip">{reader ? 'Nur lesen' : 'Nur kommentieren'}</span>}
        <button className="m-tap m-share" onClick={() => setSheet('share')}>
          {reader || viewer ? 'Personen' : 'Teilen'}
        </button>
      </header>
      <div ref={view} className="m-view">
        <div
          data-m-view
          style={{
            width: Math.round(PAGE_W * z),
            padding: 12,
            boxSizing: 'content-box'
          }}
        >
          <div className="m-paper2" style={{ width: Math.round(PAGE_W * z), height: Math.round(h * z) }}>
            <div ref={page} className="mpage" style={{ width: PAGE_W, transform: `scale(${z})` }}>
              {row && (
                <>
                  <PrintEnd updated={row.updated_at} />
                  <h1 className="mpage-t">{row.title || 'Ohne Titel'}</h1>
                  {/* Druck/PDF: Kopf wie am Rechner (Erstellt, Beteiligte, Frist) */}
                  <div className="kmeta print-only">
                    <CreatedChip id={id} created={row.created_at} isOwner={false} />
                    <AuthorsChip pageId={id} ownerId={row.owner_id} ctx={ctx} />
                    <DeadlineChip id={id} deadline={row.deadline} done={!!row.deadline_done} canEdit={false} />
                  </div>
                  <div className="mpage-m">
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: '.02em',
                        background: vis.bg,
                        color: vis.ink,
                        borderRadius: 6,
                        padding: '3px 8px'
                      }}
                    >
                      {vis.label}
                    </span>
                    {dn !== null && (
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          background: dn <= 1 ? '#FBE4E1' : '#E7E7E3',
                          color: dn <= 1 ? '#B3261E' : '#55524E',
                          borderRadius: 6,
                          padding: '2px 8px'
                        }}
                      >
                        Frist {dn < 0 ? `seit ${-dn} Tagen` : dn === 0 ? 'heute' : dn === 1 ? 'morgen' : `in ${dn} Tagen`}
                      </span>
                    )}
                    <span>{crumb}</span>
                  </div>
                  <div className="mbody">
                    <Editor pageId={id} workspaceId={row.workspace_id} userId={ctx.userId} userName={ctx.name} readOnly people={names} mayUndo={!reader && !viewer} />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="m-zoomwrap">
        {heads.length > 1 && (
          <button className="m-tap m-olbtn" onClick={() => setSheet('outline')} aria-label="Gliederung">
            <svg {...sv(2, 16)}>
              <path d="M4 6h16M8 12h12M8 18h12" />
            </svg>
          </button>
        )}
        <div className="m-zoom">
          <button className="m-tap" onClick={() => zoomAt(z / 1.4)} aria-label="Verkleinern">
            −
          </button>
          <button className="m-tap m-zoom-l" onClick={() => setZ(fit())} aria-label="An Breite anpassen">
            {Math.round(z * 100)} %
          </button>
          <button className="m-tap" onClick={() => zoomAt(z * 1.4)} aria-label="Vergrößern">
            +
          </button>
        </div>
      </div>
      {sheet && (
        <div
          onClick={() => setSheet(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 30,
            background: 'rgba(31,30,29,0.3)',
            display: 'flex',
            alignItems: 'flex-end'
          }}
        >
          <div
            className="m-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={sheet === 'share' ? 'Teilen' : 'Gliederung'}
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden="true" className="m-grab" />
            <p className="m-sheet-t">{sheet === 'share' ? 'Teilen' : 'Gliederung'}</p>
            {sheet === 'outline' &&
              heads.map((t, i) => (
                <button
                  key={i}
                  className="m-tap m-olrow"
                  onClick={() => {
                    setSheet(null);
                    const el = Array.from(page.current?.querySelectorAll<HTMLElement>('.kbody > h2') ?? []).filter((h) => h.textContent?.trim())[i];
                    if (el && view.current)
                      view.current.scrollTo({
                        top: el.offsetTop * z - 12,
                        behavior: 'smooth'
                      });
                  }}
                >
                  {t}
                </button>
              ))}
            {sheet === 'share' && (
              <>
                <div className="m-shrow">
                  <span style={{ fontSize: 15, fontWeight: 500 }}>Sichtbar für</span>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      background: vis.bg,
                      color: vis.ink,
                      borderRadius: 6,
                      padding: '3px 8px'
                    }}
                  >
                    {vis.label}
                  </span>
                </div>
                {people.map((p) => (
                  <div key={p.user_id} className="m-shrow" style={{ gap: 12, justifyContent: 'flex-start' }}>
                    <span
                      className="m-av32"
                      style={{
                        background: tone(p.user_id, ctx.userId).bg,
                        color: tone(p.user_id, ctx.userId).fg
                      }}
                    >
                      {initial(p.name || p.email)}
                    </span>
                    <span style={{ flex: 1, fontSize: 15 }}>{p.user_id === ctx.userId ? `${p.name || p.email} (du)` : p.name || p.email}</span>
                    <span style={{ fontSize: 13, color: '#6B6863' }}>{row?.company && row.ws_kind === 'team' && p.role === 'owner' ? 'Minichef' : roleLabel(p.role)}</span>
                  </div>
                ))}
                {pageMembers.length > 0 && (
                  <div className="m-shrow" style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', color: '#6B6863', paddingBottom: 4 }}>
                    NUR DIESE SEITE
                  </div>
                )}
                {pageMembers.map((p) => (
                  <div key={'pm' + p.user_id} className="m-shrow" style={{ gap: 12, justifyContent: 'flex-start' }}>
                    <span className="m-av32" style={{ background: tone(p.user_id, ctx.userId).bg, color: tone(p.user_id, ctx.userId).fg }}>
                      {initial(p.name || p.email)}
                    </span>
                    <span style={{ flex: 1, fontSize: 15, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.user_id === ctx.userId ? `${p.name || p.email} (du)` : p.name || p.email}
                    </span>
                    <span style={{ fontSize: 13, color: '#6B6863' }}>{roleLabel(p.role)}</span>
                  </div>
                ))}
                {(SHARE_BASE || share) && (
                <div className="m-shrow" style={{ gap: 10 }}>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column'
                    }}
                  >
                    <span style={{ fontSize: 15, fontWeight: 500 }}>Öffentlicher Link</span>
                    <span
                      style={{
                        fontSize: 13,
                        color: '#6B6863',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {!share ? 'Aus' : SHARE_BASE ? (SHARE_BASE + share.id).replace(/^https?:\/\//, '') : 'Noch an, aber hier ist keine Adresse dafür eingerichtet'}
                    </span>
                  </span>
                  {share && SHARE_BASE && (
                    <button
                      className="m-tap m-copy"
                      onClick={async () => {
                        await navigator.clipboard.writeText(SHARE_BASE + share.id);
                        setCopied(true);
                      }}
                    >
                      {copied ? 'Kopiert' : 'Kopieren'}
                    </button>
                  )}
                </div>
                )}
                <button
                  className="m-tap m-shrow m-export"
                  onClick={() => {
                    setSheet(null);
                    exportPdf(row?.title || 'Dokument');
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                    <span style={{ fontSize: 15, fontWeight: 500 }}>Als PDF speichern</span>
                    <span style={{ fontSize: 13, color: '#6B6863' }}>Landet in „Downloads“ und öffnet sich gleich</span>
                  </span>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 3h8l4 4v14H6z" />
                    <path d="M14 3v4h4M12 11v6M9.5 14.5L12 17l2.5-2.5" />
                  </svg>
                </button>
                <button
                  className="m-tap m-shrow m-export"
                  onClick={() => {
                    setSheet(null);
                    setTimeout(() => printPage(row?.title || 'Dokument').catch(() => toast('Drucken geht gerade nicht.')), 250);
                  }}
                >
                  <span style={{ flex: 1, fontSize: 15, fontWeight: 500, textAlign: 'left' }}>Drucken</span>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
                    <path d="M7 14h10v7H7z" />
                  </svg>
                </button>
                <p
                  style={{
                    margin: '10px 4px 0',
                    fontSize: 13,
                    color: '#6B6863'
                  }}
                >
                  Personen hinzufügen und Links einstellen geht am Rechner.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Protokoll am Handy ────────────────────────────────────────────────────

function MProto({ id, ctx }: { id: string; ctx: Ctx }) {
  const [row] = useWatch<{
    title: string;
    workspace_id: string;
    ended_at: string | null;
    folder_id: string | null;
    folder: string | null;
    trash_at: string | null;
    created_at: string;
    updated_at: string;
    owner_id: string;
    my_role: string | null;
    in_ws: number;
    ws_kind: string | null;
    company: string | null;
    agent: number | null;
  }>(
    `SELECT p.title, p.workspace_id, p.ended_at, p.folder_id, f.name AS folder, p.trash_at, p.created_at, p.updated_at, p.owner_id,
            ${MY_ROLE} AS my_role, w.kind AS ws_kind, w.company_id AS company, ${AGENTS_HERE} AS agent,
            (SELECT count(*) FROM workspace_members m WHERE m.workspace_id = p.workspace_id AND m.user_id = ?) AS in_ws
     FROM pages p LEFT JOIN folders f ON f.id = p.folder_id LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?`,
    [ctx.userId, ctx.userId, ctx.userId, id]
  );
  const members = useWatch<Member>(
    `SELECT m.user_id, m.name, m.email FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ?
     UNION SELECT pm.user_id, pm.name, pm.email FROM page_members pm WHERE pm.page_id = ?`,
    [id, id]
  );
  const api = useRef<ProtoApi | null>(null);
  const [lines, setLines] = useState<LineInfo[]>([]);
  const [doc, setDoc] = useState<Y.Doc | null>(null);
  const onDoc = useCallback((d: Y.Doc | null) => setDoc(d), []);
  const pause = useProtoPause(doc);
  const [addPp, setAddPp] = useState(false);
  const known = useKnownPeople(ctx.userId);
  const [more, setMore] = useState(false);
  const [now, setNow] = useState(Date.now());
  const scrolled = useScrolled();
  const [auto] = useState(() => {
    const a = sessionStorage.getItem('kauz.autoRec') === id;
    sessionStorage.removeItem('kauz.autoRec');
    return a;
  });
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const everyone = [...members, ...AGENTS, ...known.filter((k) => !members.some((m) => m.user_id === k.user_id))];
  const { ids: people, ...attendees } = useAttendees({
    ydoc: doc,
    pageId: id,
    ownerId: row?.owner_id ?? '',
    meId: ctx.userId,
    people: everyone.filter((p) => !agentOf(p.user_id)),
    access: members,
    readOnly: !row || !!row.trash_at || row.my_role === 'reader' || row.my_role === 'viewer',
    mayShare: !!row && ownsPage({ company: row.company, kind: row.ws_kind, role: row.my_role }, row.owner_id, ctx.userId)
  });
  if (!row) return null;
  // nur lesen/kommentieren dürfen (einzeln geteilt oder Rolle im Bereich): Protokoll nicht bearbeiten
  const noEdit = row.my_role === 'reader' || row.my_role === 'viewer';
  const readOnly = !!row.ended_at || !!row.trash_at || noEdit;
  const paused = !row.ended_at && !!pause.pausedAt;
  const s = protoElapsed(row.created_at, row.ended_at, paused ? pause.pausedAt! : now, pause);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const clock =
    !row.ended_at && s >= LONG_OPEN
      ? openSince(row.created_at)
      : s >= 3600
        ? `${Math.floor(s / 3600)}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`
        : `${p2(Math.floor(s / 60))}:${p2(s % 60)}`;
  const nameOf = (uid: string) => assigneeName(uid, everyone, ctx.userId);
  const reopen = (ended: number) => {
    pause.skip(ended);
    reopenMeeting(id);
  };

  return (
    <div className="m-pr">
      <header className="m-prhdr" style={{ borderBottomColor: scrolled ? '#DFDED9' : 'transparent' }}>
        <a className="m-tap m-back" href="#/" aria-label="Zurück zur Startseite">
          <svg {...sv(1.8)}>
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        <span className="m-crumb">{!row.in_ws ? 'Mit mir geteilt' : (row.folder ?? 'Privat')}</span>
        {noEdit && <span className="m-rochip">Nur lesen</span>}
        <button
          className="m-tap m-clock"
          disabled={readOnly}
          aria-label={paused ? 'Uhr weiterlaufen lassen' : 'Uhr anhalten'}
          onClick={() => (paused ? pause.resume() : pause.pause())}
          style={{ color: row.ended_at || paused ? '#716D67' : '#1F1E1D' }}
        >
          {!row.ended_at && !paused && <span className="m-dot" aria-hidden="true" />}
          {paused && (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-label="Pause">
              <rect x="5" y="4" width="5" height="16" rx="1.5" />
              <rect x="14" y="4" width="5" height="16" rx="1.5" />
            </svg>
          )}
          {row.ended_at && (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          )}
          <span style={{ fontFamily: 'var(--mono)', fontSize: 13 }}>{clock}</span>
        </button>
        <span style={{ position: 'relative' }}>
          <button className="m-tap m-back" onClick={() => setMore(!more)} aria-label="Mehr" aria-expanded={more}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
          {more && (
            <>
              <div onClick={() => setMore(false)} aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 25 }} />
              <div className="m-dock" data-side="down" role="dialog" aria-label="Protokoll" style={{ right: 0, top: 46, left: 'auto', width: 260 }}>
                <p className="m-dock-h">Protokoll</p>
                {!noEdit && (
                  <button
                    className="m-tap m-menu"
                    onClick={async () => {
                      setMore(false);
                      const docId = await protoToDoc({
                        lines,
                        members,
                        title: row.title,
                        protoId: id,
                        folderId: row.in_ws ? row.folder_id : null,
                        workspaceId: row.in_ws ? row.workspace_id : ctx.workspaceId,
                        userId: ctx.userId
                      });
                      go(href.page('doc', docId));
                    }}
                  >
                    Als Dokument ausarbeiten
                  </button>
                )}
                {!readOnly && (
                  <button
                    className="m-tap m-menu"
                    onClick={() => {
                      setMore(false);
                      if (paused) pause.resume();
                      else pause.pause();
                    }}
                  >
                    {paused ? 'Uhr weiterlaufen lassen' : 'Uhr anhalten'}
                  </button>
                )}
                {!readOnly && (
                  <button
                    className="m-tap m-menu"
                    onClick={() => {
                      setMore(false);
                      const ended = Date.now();
                      endMeeting(id);
                      toast('Besprechung beendet.', { label: 'Rückgängig', run: () => reopen(ended) });
                    }}
                  >
                    Besprechung beenden
                  </button>
                )}
                {row.ended_at && !row.trash_at && !noEdit && (
                  <button
                    className="m-tap m-menu"
                    onClick={() => {
                      setMore(false);
                      reopen(ts(row.ended_at));
                    }}
                  >
                    Wieder öffnen
                  </button>
                )}
                <button
                  className="m-tap m-menu"
                  onClick={() => {
                    setMore(false);
                    exportPdf(row.title || 'Protokoll');
                  }}
                >
                  Als PDF speichern
                </button>
                <button
                  className="m-tap m-menu"
                  onClick={() => {
                    setMore(false);
                    setTimeout(() => printPage(row.title || 'Protokoll').catch(() => toast('Drucken geht gerade nicht.')), 250);
                  }}
                >
                  Drucken
                </button>
              </div>
            </>
          )}
        </span>
      </header>
      <main style={{ padding: '4px 16px 0' }}>
        <h1 className="m-prt">{row.title || 'Protokoll'}</h1>
        <p style={{ margin: 0, fontSize: 13, color: '#6B6863' }}>
          {protoDateLine(row.created_at, row.ended_at)}
          {row.ended_at && (
            <>
              {' '}
              · <span style={{ fontWeight: 600, color: '#55524E' }}>Beendet</span>
            </>
          )}
        </p>
        <div className="m-dabei">
          <span style={{ fontSize: 12, color: '#6B6863', marginRight: 2 }}>Dabei</span>
          {people.map((uid) => (
            <span key={uid} className="m-pp">
              <span
                className="m-pp-av"
                style={{
                  background: tone(uid, ctx.userId).bg,
                  color: tone(uid, ctx.userId).fg
                }}
              >
                {initial(uid === ctx.userId ? ctx.name || 'Du' : nameOf(uid))}
              </span>
              {nameOf(uid)}
              {!row.trash_at && !noEdit && people.length > 1 && (
                <button className="m-pp-x" onClick={() => attendees.remove(uid)} aria-label={`${nameOf(uid)} entfernen`}>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              )}
            </span>
          ))}
          {!row.trash_at && !noEdit && doc && (
            <button className="m-tap m-pp-add" onClick={() => setAddPp(true)} aria-label="Person hinzufügen">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          )}
        </div>
        {addPp && (
          <div onClick={() => setAddPp(false)} style={{ position: 'fixed', inset: 0, zIndex: 30, background: 'rgba(31,30,29,0.3)', display: 'flex', alignItems: 'flex-end' }}>
            <div className="m-sheet" role="dialog" aria-label="Person hinzufügen" onClick={(e) => e.stopPropagation()}>
              <div aria-hidden="true" className="m-grab" />
              <p className="m-sheet-t">Wer ist dabei?</p>
              <PeoplePicker phone people={everyone} taken={people} meId={ctx.userId} onPick={attendees.add} onInvite={attendees.invite} />
            </div>
          </div>
        )}
        <div className="m-lines">
          <ProtoEditor
            pageId={id}
            workspaceId={row.workspace_id}
            userId={ctx.userId}
            userName={ctx.name}
            readOnly={readOnly}
            members={row.agent ? [...members, ...agentsIn(row.agent)] : members}
            onLines={setLines}
            editorRef={api}
            onDoc={onDoc}
          />
        </div>
        {!readOnly && (
          <div className="m-recwrap">
            <Dictate wide phone autoStart={auto} pageId={id} userId={ctx.userId} editorRef={api} />
          </div>
        )}
        <ProtoSummary lines={lines} nameOf={nameOf} />
        <PrintEnd updated={row.updated_at} />
      </main>
    </div>
  );
}

/** PDF speichern mit Rückmeldung. Kurz warten, damit Blatt oder Menü vorher zu sind. */
function exportPdf(title: string) {
  setTimeout(() => {
    savePdf(title, () => toast('PDF wird erstellt …')).then(
      (name) => name && toast(`„${name}“ liegt in Downloads.`),
      (e) => toast(`PDF geht gerade nicht: ${(e as Error)?.message ?? e}`)
    );
  }, 300);
}
