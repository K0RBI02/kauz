// Bedienelemente der Dokument-Ansicht, 1:1 nach dem Prototyp („Kladde – Dokument E1 v2“).
import { isApp, printPage, savePdf } from '../lib/system';
import { askUser } from '../lib/ask';
import { AUTHOR_NAME } from '../lib/names';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, useLayoutEffect } from 'react';
import type { Editor } from '@tiptap/react';
import { createShare, deleteShare, expiryFor, movePage, renewShare, restorePage, setCreated, setDeadline, trashPage, updateShare } from '../lib/pages';
import { useColleagues, useRules } from '../lib/company';
import { mayLink, mayMove, ownsPage, type Area } from '../lib/groups';
import { cancelPageInvite, listPageInvites, movePageToWorkspace, removePageMember, setPageRole, type PageInvite } from '../lib/team';
import { getCfg, SHARE_BASE } from './cfg';
import { AGENT_IDS, agentNameSql, agentOf } from '../lib/agents';
import { AgentLog, AgentRows } from './agent';
import { createPortal } from 'react-dom';
import { anchorOf, anchorText, blocksOf, domOf, findBlock, type Block } from '../editor/commentAnchor';
import { go, href, toast, usePop, useSyncStatus, useWatch } from './hooks';
import { isMail, shareByMail } from './invite';
import { initial, tone } from './people';
import { isMentioned, MentionList, mentionName, mentionOptions, type MentionPerson } from './mention';
import type { Ctx } from './platform';

// ── kleine Bausteine ───────────────────────────────────────────────────────

const svg = (sw = 1.8, size = 16) => ({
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

/** Popover mit Ein- und Ausblenden wie im Prototyp (Klasse .kpop). */
function KPop({
  state,
  children,
  style,
  role = 'dialog',
  label
}: {
  state: ReturnType<typeof usePop>;
  children: ReactNode;
  style: CSSProperties;
  role?: string;
  label: string;
}) {
  useEffect(() => {
    if (!state.open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && state.close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [state.open, state.close]);
  if (!state.open) return null;
  return (
    <>
      <div className="scrim" onClick={state.close} aria-hidden="true" />
      <div className="kpop" role={role} aria-label={label} data-closing={state.closing} style={style}>
        {children}
      </div>
    </>
  );
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Monatskalender (Mo–So), wie im Prototyp für Erstelldatum und Frist. */
export function Calendar({ value, onPick, min }: { value: string | null; onPick: (d: string) => void; min?: string }) {
  const start = value ? new Date(value + 'T00:00:00') : new Date();
  const [m, setM] = useState(new Date(start.getFullYear(), start.getMonth(), 1));
  const today = ymd(new Date());
  const first = (m.getDay() + 6) % 7;
  const n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const title = m.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const nav = (step: number) => setM(new Date(m.getFullYear(), m.getMonth() + step, 1));
  return (
    <div className="kcal">
      <div className="kcal-head">
        <button className="kb kcal-nav" onClick={() => nav(-1)} aria-label="Vorheriger Monat">
          <svg {...svg(2, 14)}>
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <span>{title}</span>
        <button className="kb kcal-nav" onClick={() => nav(1)} aria-label="Nächster Monat">
          <svg {...svg(2, 14)}>
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      <div className="kcal-grid">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => (
          <span key={w} className="kcal-wd">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const v = ymd(new Date(m.getFullYear(), m.getMonth(), d));
          const sel = v === value;
          const off = !!min && v < min;
          return (
            <button
              key={i}
              className="kcd"
              disabled={off}
              aria-pressed={sel}
              aria-label={new Date(v + 'T00:00:00').toLocaleDateString('de-DE', { dateStyle: 'full' })}
              onClick={() => onPick(v)}
              style={{
                background: sel ? '#1F1E1D' : 'transparent',
                color: sel ? '#F2F3F1' : off ? '#C9C5BF' : '#1F1E1D',
                boxShadow: !sel && v === today ? 'inset 0 0 0 1px #C9C5BF' : 'none',
                fontWeight: sel || v === today ? 600 : 400
              }}
            >
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const IcX = () => (
  <svg {...svg(2, 14)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

// ── Kopfzeile ──────────────────────────────────────────────────────────────

export function SaveState() {
  const s = useSyncStatus();
  // Wird es im Kopf eng, bleibt nur das Symbol (Platz zwischen linker und rechter Seite messen)
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  const shortRef = useRef(short);
  shortRef.current = short;
  useLayoutEffect(() => {
    const el = ref.current;
    const left = el?.parentElement;
    const hdr = el?.closest('.khdr');
    if (!el || !left || !hdr) return;
    const right = left.nextElementSibling as HTMLElement | null;
    let labelW = 80;
    const check = () => {
      const lr = left.getBoundingClientRect().right;
      // bricht der Kopf um (rechte Seite in zweiter Zeile), ist es auch zu eng
      const wrapped = !!right && right.offsetWidth > 0 && Math.abs(right.getBoundingClientRect().top - left.getBoundingClientRect().top) > 20;
      const rr = right && !wrapped ? right.getBoundingClientRect().left : hdr.getBoundingClientRect().right;
      const slack = rr - lr;
      const t = left.querySelector<HTMLElement>('.kcrumb-t');
      const cut = !!t && t.scrollWidth > t.clientWidth + 1 && t.clientWidth < parseFloat(getComputedStyle(t).maxWidth || '9999') - 12;
      if (!shortRef.current) {
        const lab = el.querySelector<HTMLElement>('.ksave-t');
        if (lab) labelW = lab.offsetWidth + 6;
        if (cut || wrapped || slack < 12) setShort(true);
      } else if (!cut && !wrapped && slack > labelW + 24) setShort(false);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(hdr);
    ro.observe(left);
    if (right) ro.observe(right);
    return () => ro.disconnect();
  }, []);
  const label = s.kind === 'ok' ? 'Gespeichert' : s.kind === 'sync' ? 'Speichert …' : s.kind === 'err' ? 'Nicht gespeichert' : 'Offline';
  return (
    <span
      ref={ref}
      className="ksave"
      data-bad={s.kind === 'err' || undefined}
      aria-label={label}
      title={
        s.kind === 'off'
          ? 'Keine Verbindung'
          : s.kind === 'sync'
            ? 'Wird synchronisiert'
            : s.kind === 'err'
              ? 'Der Server hat etwas nicht angenommen, siehe Hinweis unten'
              : 'Alles gespeichert'
      }
    >
      {s.kind === 'ok' && (
        <svg {...svg()}>
          <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z" />
          <path d="M9.5 13l2 2 3.5-3.5" />
        </svg>
      )}
      {s.kind === 'sync' && (
        <svg className="kspin" {...svg()}>
          <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
          <path d="M18 3v4h-4M6 21v-4h4" />
        </svg>
      )}
      {s.kind === 'err' && (
        <svg {...svg()}>
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4M12 17h.01" />
        </svg>
      )}
      {s.kind === 'off' && (
        <svg {...svg()}>
          <path d="M7 18a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 2.1-3.3M11 5.1A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1 1.9 8.4" />
          <path d="M3 3l18 18" />
        </svg>
      )}
      {!short && <span className="ksave-t">{label}</span>}
    </span>
  );
}

/** Ordner im Pfad: Klick öffnet „Verschieben“ und „In den Papierkorb“. */
export function FolderCrumb({
  page,
  ctx,
  canEdit
}: {
  page: { id: string; title: string; folder: string | null; folder_id: string | null; workspace_id: string; ws_kind: string | null; owner_id: string };
  ctx: Ctx;
  canEdit: boolean;
}) {
  const pop = usePop();
  type Folder = Area & { id: string; name: string; team: string | null };
  const all = useWatch<Folder>(
    `SELECT f.id, f.name, f.workspace_id AS ws, CASE WHEN w.kind = 'team' THEN w.name END AS team,
            w.company_id AS company, w.kind, m.role
     FROM folders f LEFT JOIN workspaces w ON w.id = f.workspace_id
     JOIN workspace_members m ON m.workspace_id = f.workspace_id AND m.user_id = ? AND m.role <> 'viewer'
     ORDER BY team IS NOT NULL, team, f.pos, f.name`,
    [ctx.userId]
  );
  const here = all.find((f) => f.ws === page.workspace_id);
  const folders = all.filter((f) => f.ws === page.workspace_id || (!!here && ownsPage(here, page.owner_id, ctx.userId) && mayMove(here, f)));
  const title = page.title || 'Ohne Titel';
  const move = async (f: Folder) => {
    pop.close();
    if (f.id === page.folder_id) return;
    const from = [page.workspace_id, page.folder_id] as const;
    const back = !!here && mayMove(f, here);
    if (f.ws !== page.workspace_id) {
      const sees = f.team ? `Alle ${f.company ? 'in der Gruppe' : 'im Team'} „${f.team}“ können sie dann sehen.` : '';
      const loses = page.ws_kind === 'team' ? `${here?.company ? 'In der bisherigen Gruppe' : 'Im bisherigen Team'} ist sie dann nicht mehr zu sehen.` : '';
      const ok = await askUser({
        title: `„${title}“ nach „${f.name || 'Ohne Namen'}“ verschieben?`,
        text: [sees, loses, back ? '' : 'Zurückholen kannst du sie nicht.'].filter(Boolean).join(' '),
        cancel: 'Abbrechen',
        options: [['move', 'Verschieben', 'main']]
      });
      if (!ok) return;
    }
    await movePage(page.id, f.ws, f.id);
    toast(`„${title}“ liegt jetzt in „${f.name || 'Ohne Namen'}“.`, back ? { label: 'Rückgängig', run: () => movePage(page.id, ...from) } : undefined);
  };
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button className="kl kcrumb-f" onClick={pop.toggle} aria-haspopup="menu" title="Ordner">
        {page.folder ?? 'Start'}
      </button>
      <KPop state={pop} role="menu" label="Ordner" style={{ left: 0, top: 'calc(100% + 6px)', width: 260, padding: 6 }}>
        {folders.map((f) => (
          <button
            key={f.id}
            className="ki kmi"
            role="menuitemradio"
            aria-checked={page.folder_id === f.id}
            disabled={!canEdit}
            onClick={() => move(f)}
          >
            <svg {...svg(1.7)}>
              <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
            </svg>
            <span style={{ flex: 1, minWidth: 0 }}>{f.name || 'Ohne Namen'}</span>
            {f.team && <span style={{ fontSize: 12, color: '#716D67' }}>{f.team}</span>}
            {page.folder_id === f.id && (
              <svg {...svg(2.2)}>
                <path d="M5 12l5 5 9-10" />
              </svg>
            )}
          </button>
        ))}
        <a className="ki kmi" href={page.folder_id ? href.folder(page.folder_id) : href.start()} onClick={pop.close}>
          <svg {...svg(1.8)}>
            <path d="M15 6l-6 6 6 6" />
          </svg>
          Zum Ordner
        </a>
        {canEdit && (
          <>
            <span className="kmi-sep" />
            <button
              className="ki kmi"
              style={{ color: '#B3261E' }}
              onClick={async () => {
                pop.close();
                await trashPage(page.id);
                go(page.folder_id ? href.folder(page.folder_id) : href.start());
                toast(`„${title}“ liegt im Papierkorb.`, { label: 'Rückgängig', run: () => restorePage(page.id) });
              }}
            >
              <svg {...svg(1.7)}>
                <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
              </svg>
              In den Papierkorb
            </button>
          </>
        )}
      </KPop>
    </span>
  );
}

export type Mode = 'edit' | 'comment' | 'read';
const MODES: Record<Mode, { label: string; hint: string; d: string[] }> = {
  edit: { label: 'Bearbeiten', hint: 'Direkt ändern, alle sehen es sofort', d: ['M4 20h4L19 9l-4-4L4 16z'] },
  comment: {
    label: 'Kommentieren',
    hint: 'Text bleibt gesperrt. Abschnitt anklicken und kommentieren',
    d: ['M5 5h14v10H10l-5 4z', 'M9 10h6M12 7v6']
  },
  read: {
    label: 'Lesen',
    hint: 'Nichts kann versehentlich verändert werden',
    d: ['M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z', 'M12 6.5v13']
  }
};
const ModeIc = ({ m, size = 15 }: { m: Mode; size?: number }) => (
  <svg {...svg(1.8, size)}>
    {MODES[m].d.map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);

export function ModeMenu({ mode, setMode, canEdit }: { mode: Mode; setMode: (m: Mode) => void; canEdit: boolean }) {
  const pop = usePop();
  const opts: Mode[] = canEdit ? ['edit', 'comment', 'read'] : ['comment', 'read'];
  return (
    <div style={{ position: 'relative' }}>
      <button className="kb khbtn" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open}>
        <ModeIc m={mode} />
        {MODES[mode].label}
        <svg {...svg(2.2, 11)}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <KPop state={pop} role="menu" label="Modus" style={{ right: 0, top: 'calc(100% + 6px)', width: 300, padding: 6, gap: 4 }}>
        {opts.map((o) => (
          <button
            key={o}
            className="ki kmode"
            role="menuitemradio"
            aria-checked={o === mode}
            style={{ background: o === mode ? '#E0DFDA' : 'transparent' }}
            onClick={() => {
              (document.activeElement as HTMLElement | null)?.blur?.();
              setMode(o);
              pop.close();
            }}
          >
            <span className="kmode-ic">
              <ModeIc m={o} />
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.35 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{MODES[o].label}</span>
              <span style={{ fontSize: 12, color: '#6B6863' }}>{MODES[o].hint}</span>
            </span>
            {o === mode && (
              <svg {...svg(2.2)} stroke="#1F1E1D" style={{ marginLeft: 'auto', alignSelf: 'center', flex: 'none' }}>
                <path d="M5 12l5 5 9-10" />
              </svg>
            )}
          </button>
        ))}
      </KPop>
    </div>
  );
}

type Share = { id: string; exp: string | null; role: string | null; created_at: string };
type Member = { id: string; user_id: string; name: string; email: string; role: string };

/** Schwarzer „Teilen“-Knopf mit Status (privat / Team / öffentlich) und Popover Teilen | Export. */
export function ShareMenu({
  page,
  ctx,
  isOwner,
  ownerName
}: {
  page: { id: string; title?: string; workspace_id: string; ws_kind: string | null; folder_id?: string | null; agent?: number | null };
  ctx: Ctx;
  /** Teilen (Personen, Team, Link) darf nur der Eigentümer der Seite; Export alle außer „kann lesen“ */
  isOwner: boolean;
  ownerName?: string | null;
}) {
  const canEdit = isOwner;
  const pageMembers = useWatch<Member>('SELECT id, user_id, name, email, role FROM page_members WHERE page_id = ? ORDER BY name', [page.id]);
  // Teams, in die ich schreiben darf (Ziel für „Team hinzufügen“)
  const [area] = useWatch<{ company: string | null }>('SELECT company_id AS company FROM workspaces WHERE id = ?', [page.workspace_id]);
  const company = area?.company ?? null;
  const allTeams = useWatch<Area & { id: string; name: string; n: number }>(
    `SELECT w.id, w.id AS ws, w.company_id AS company, w.kind, m.role, w.name, (SELECT count(*) FROM workspace_members x WHERE x.workspace_id = w.id) AS n
     FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ?
     WHERE w.kind = 'team' AND m.role IN ('owner', 'editor') ORDER BY w.name`,
    [ctx.userId]
  );
  // Leute aus meinen Teams (zum Finden per Name)
  const fromTeams = useWatch<{ user_id: string; name: string; email: string }>(
    `SELECT user_id, max(name) AS name, max(email) AS email FROM workspace_members
     WHERE workspace_id IN (SELECT m.workspace_id FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? AND w.company_id IS ?)
       AND user_id <> ?
     GROUP BY user_id ORDER BY name`,
    [ctx.userId, company, ctx.userId]
  );
  const [invites, setInvites] = useState<PageInvite[]>([]);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const pop = usePop();
  // In a company, everybody finds everybody, not only the people of their groups
  const colleagues = useColleagues(pop.open && !!company);
  const known = company && colleagues.length ? colleagues.filter((c) => c.user_id !== ctx.userId) : fromTeams;
  const rules = useRules(pop.open && !!company);
  const [tab, setTab] = useState<'share' | 'export'>('share');
  const [share] = useWatch<Share>('SELECT id, exp, role, created_at FROM shares WHERE page_id = ? ORDER BY created_at DESC LIMIT 1', [page.id]);
  const members = useWatch<Member>(
    'SELECT id, user_id, name, email, role FROM workspace_members WHERE workspace_id = ? ORDER BY role, name',
    [page.workspace_id]
  );
  const [person, setPerson] = useState('');
  const [copied, setCopied] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const [mode, setLinkMode] = useState<string>(() => String(getCfg().linkDays || 'never'));
  const vis: 'private' | 'team' | 'public' = share ? 'public' : members.length > 1 || pageMembers.length > 0 ? 'team' : 'private';
  const visHint = { private: 'Privat: nur du', team: 'Geteilt mit Personen oder Gruppen', public: 'Öffentlicher Link ist aktiv' }[vis];
  const me = members.find((m) => m.user_id === ctx.userId);
  // Wer im selben Team Schreibrecht hat, sieht auch „Nur diese Seite“ und darf den öffentlichen Link anlegen
  const teamEditor = me?.role === 'owner' || me?.role === 'editor';
  const from: Area = { ws: page.workspace_id, company, kind: page.ws_kind, role: me?.role ?? null };
  const canLink = mayLink(from, isOwner, rules);
  const teams = allTeams.filter((t) => mayMove(from, t));
  const group = !!company && page.ws_kind === 'team';
  // Nicht-Inhaber sehen alle mit Zugriff in einer Liste (ohne den Bereich „Nur diese Seite“)
  const others = [
    ...members.filter((m) => m.user_id !== ctx.userId),
    ...(isOwner || teamEditor ? [] : pageMembers.filter((m) => m.user_id !== ctx.userId && !members.some((x) => x.user_id === m.user_id)))
  ];
  const myRole = me?.role ?? pageMembers.find((m) => m.user_id === ctx.userId)?.role;
  const link = share ? SHARE_BASE + share.id : '';

  useEffect(() => {
    if (!share) return;
    setLinkMode(share.exp === null ? 'never' : mode === 'never' ? '7' : mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share?.id, share?.exp]);

  const expOf = (k: string, date?: string) =>
    k === 'never' ? expiryFor('never') : k === 'date' ? (date ? expiryFor({ date }) : expiryFor({ days: 7 })) : expiryFor({ days: Number(k) });
  const pickMode = (k: string) => {
    setLinkMode(k);
    if (share && k !== 'date') updateShare(share.id, { exp: expOf(k) });
  };

  const loadInvites = () => {
    if (canEdit) listPageInvites(page.id).then(setInvites, () => setInvites([]));
  };
  useEffect(() => {
    if (pop.open) loadInvites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop.open, page.id]);

  // Vorschläge: Teams (Seite wandert in den Teamordner), Leute aus meinen Teams (per Name), E-Mail
  const has = new Set([...members.map((m) => m.user_id), ...pageMembers.map((m) => m.user_id)]);
  const q = person.trim().toLowerCase();
  type Sug = { k: string; label: string; hint: string; run: () => Promise<void> | void; team?: boolean };
  const addMail = async (mail: string, label?: string) => void (await shareByMail(page.id, mail, label));
  const run = async (f: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
      setPerson('');
      setSel(0);
      loadInvites();
    } catch (e) {
      toast(`Teilen geht gerade nicht: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const sugs: Sug[] = [];
  if (q) {
    for (const t of teams)
      if (t.id !== page.workspace_id && t.name.toLowerCase().includes(q))
        sugs.push({
          k: 't' + t.id,
          team: true,
          label: t.name,
          hint: `${t.company ? 'Gruppe' : 'Team'} · ${t.n} ${t.n === 1 ? 'Person' : 'Personen'} · Seite kommt in ${t.company ? 'deren Ordner' : 'den Teamordner'}`,
          run: async () => {
            const old = { ws: page.workspace_id, folder: page.folder_id ?? null };
            const back = mayMove(t, from);
            if (
              !back &&
              !(await askUser({
                title: `„${page.title || 'Ohne Titel'}“ in die Gruppe „${t.name}“ verschieben?`,
                text: 'Zurückholen kannst du sie nicht.',
                cancel: 'Abbrechen',
                options: [['move', 'Verschieben', 'main']]
              }))
            )
              return;
            await movePageToWorkspace(page.id, t.id);
            toast(
              `Liegt jetzt ${t.company ? 'in der Gruppe' : 'im Team'} „${t.name}“.`,
              back
                ? {
                    label: 'Rückgängig',
                    run: () => void movePageToWorkspace(page.id, old.ws, old.folder).catch(() => toast('Zurückschieben geht gerade nicht.'))
                  }
                : undefined
            );
          }
        });
    for (const p of known)
      if (!has.has(p.user_id) && ((p.name || '').toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || (p.name || '').toLowerCase().startsWith(q) || p.email.toLowerCase().startsWith(q)))
        sugs.push({ k: 'p' + p.user_id, label: p.name || p.email, hint: p.email, run: () => addMail(p.email, (p.name || p.email).split(/\s/)[0]) });
    const mails = person.split(/[,;\s]+/).filter(Boolean);
    if (mails.length && mails.every(isMail) && !sugs.some((x) => !x.team && x.hint.toLowerCase() === q))
      sugs.push({
        k: 'm',
        label: mails.length > 1 ? `${mails.length} Personen einladen` : mails[0],
        hint: mails.length > 1 ? mails.join(', ') : 'Per E-Mail einladen',
        run: async () => {
          for (const m of mails) await addMail(m);
        }
      });
  }
  const cur = sugs[Math.min(sel, sugs.length - 1)];
  const add = () => {
    if (cur) return run(cur.run);
    if (q) toast(teams.length || known.length ? 'Kein Team und niemand aus deinen Teams heißt so. Gib eine E-Mail-Adresse ein.' : 'Bitte eine E-Mail-Adresse eingeben.');
  };

  const exp = share?.exp ? Date.parse(share.exp) : null;
  const expNote = !share
    ? ''
    : !exp
      ? 'Gilt unbegrenzt.'
      : exp < Date.now()
        ? 'Abgelaufen. Erneuere den Link für einen neuen.'
        : `Gilt bis einschließlich ${new Date(exp - 1).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}.`;

  return (
    <div style={{ position: 'relative' }}>
      <button className="kd khbtn kshare" onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open} title={visHint}>
        <span style={{ display: 'flex' }} role="img" aria-label={`Status: ${visHint}`}>
          {vis === 'private' && (
            <svg {...svg(1.8)}>
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
          )}
          {vis === 'team' && (
            <svg {...svg(1.8)}>
              <circle cx="9" cy="7" r="3.2" />
              <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
              <circle cx="18" cy="8" r="2.7" />
              <path d="M17 13.6A5.6 5.6 0 0 1 23.5 20" />
            </svg>
          )}
          {vis === 'public' && (
            <svg {...svg(1.8)}>
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
            </svg>
          )}
        </span>
        Teilen
      </button>
      <KPop state={pop} label="Teilen und Export" style={{ right: 0, top: 'calc(100% + 8px)', width: 380, borderRadius: 14, overflow: 'hidden', padding: 0 }}>
        <div role="tablist" aria-label="Teilen oder Export" className="ktabs">
          <span className="kpill" aria-hidden="true" style={{ left: tab === 'share' ? 4 : '50%' }} />
          {(['share', 'export'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} style={{ color: tab === t ? '#1F1E1D' : '#6B6863' }}>
              {t === 'share' ? 'Teilen' : 'Export'}
            </button>
          ))}
        </div>
        {tab === 'share' ? (
          <div style={{ padding: '14px 16px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {!isOwner && (
              <p style={{ margin: 0, fontSize: 13, color: '#6B6863' }}>
                Teilen kann nur {ownerName ? (ownerName.split(/\s/)[0]) : 'der Eigentümer'}. Hier siehst du, wer die Seite sieht.
              </p>
            )}
            <div style={{ position: 'relative', display: isOwner ? 'block' : 'none' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="kin"
                  value={person}
                  onChange={(e) => {
                    setPerson(e.target.value);
                    setSel(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      add();
                    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sugs.length) {
                      e.preventDefault();
                      setSel((x) => (x + (e.key === 'ArrowDown' ? 1 : -1) + sugs.length) % sugs.length);
                    }
                  }}
                  disabled={!canEdit}
                  placeholder={teams.length || known.length ? `Name, E-Mail oder ${company ? 'Gruppe' : 'Team'} …` : 'E-Mail-Adresse …'}
                  aria-label="Personen oder Team hinzufügen"
                />

                <button className="kd ksmall" onClick={add} disabled={!canEdit || !q || busy}>
                  Hinzufügen
                </button>
              </div>
              {sugs.length > 0 && (
                <div role="listbox" aria-label="Vorschläge" className="kshsug">
                  {sugs.slice(0, 6).map((x, i) => {
                    const t = x.team ? { bg: '#E0DFDA', fg: '#3F3C39' } : tone(x.k.slice(1), ctx.userId);
                    return (
                      <button
                        key={x.k}
                        role="option"
                        aria-selected={i === sel}
                        className="ki"
                        onMouseEnter={() => setSel(i)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          run(x.run);
                        }}
                        style={{ background: i === sel ? '#E7E7E3' : undefined }}
                      >
                        <span className="kav30" style={{ width: 26, height: 26, fontSize: 11, background: t.bg, color: t.fg }}>
                          {x.team ? (
                            <svg {...svg(1.8, 14)}>
                              <circle cx="9" cy="7" r="3.2" />
                              <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
                              <circle cx="18" cy="8" r="2.7" />
                              <path d="M17 13.6A5.6 5.6 0 0 1 23.5 20" />
                            </svg>
                          ) : x.k === 'm' ? (
                            '@'
                          ) : (
                            initial(x.label)
                          )}
                        </span>
                        <span className="kperson-n">
                          <span>{x.label}</span>
                          <span>{x.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="kperson">
                <span className="kav30" style={{ background: tone(ctx.userId, ctx.userId).bg, color: tone(ctx.userId, ctx.userId).fg }}>
                  {initial(ctx.name)}
                </span>
                <span className="kperson-n">
                  <span>{ctx.name} (du)</span>
                  <span>{myRole === 'owner' ? (group ? 'Minichef' : 'Verwaltet diesen Bereich') : myRole === 'viewer' ? 'Kann lesen und kommentieren' : myRole === 'reader' ? 'Kann lesen' : 'Kann bearbeiten'}</span>
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: '#6B6863' }}>{myRole === 'owner' && !group ? 'Inhaber' : ''}</span>
              </div>
              {others.map((m) => {
                const t = tone(m.user_id, ctx.userId);
                return (
                  <div key={m.id} className="kperson" style={{ borderTop: '1px solid #E3E2DD' }}>
                    <span className="kav30" style={{ background: t.bg, color: t.fg }}>
                      {initial(m.name || m.email)}
                    </span>
                    <span className="kperson-n">
                      <span>{m.name || m.email}</span>
                      <span>{m.email}</span>
                    </span>
                    <span style={{ marginLeft: 'auto', fontSize: 12, color: '#6B6863' }}>{group && m.role === 'owner' ? 'Minichef' : roleLabel(m.role)}</span>
                  </div>
                );
              })}
              <AgentRows
                {...(page.ws_kind === 'team' ? { ws: page.workspace_id } : { page: page.id })}
                here={page.agent}
                may={page.ws_kind === 'team' ? me?.role === 'owner' : isOwner}
                company={!!company}
                className="kperson"
              />
            </div>
            {page.ws_kind === 'team' && !company && me?.role === 'owner' && others.length > 0 && (
              <p style={{ margin: 0, fontSize: 12, color: '#6B6863' }}>
                Diese Rechte gelten im ganzen Team. Ändern kannst du sie unter <a href="#/settings/team">Einstellungen → Team</a>.
              </p>
            )}
            {(isOwner || teamEditor) && (pageMembers.length > 0 || invites.length > 0) && (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <p className="kshh">Nur diese Seite</p>
                {pageMembers.map((m) => {
                  const t = tone(m.user_id, ctx.userId);
                  const mine = m.user_id === ctx.userId;
                  return (
                    <div key={m.id} className="kperson" style={{ borderTop: '1px solid #E3E2DD' }}>
                      <span className="kav30" style={{ background: t.bg, color: t.fg }}>
                        {initial(m.name || m.email)}
                      </span>
                      <span className="kperson-n">
                        <span>{mine ? `${m.name || m.email} (du)` : m.name || m.email}</span>
                        <span>{m.email}</span>
                      </span>
                      <RoleSelect
                        value={m.role === 'viewer' || m.role === 'reader' ? m.role : 'editor'}
                        disabled={!canEdit || mine}
                        onPick={(v) => setPageRole(m.id, v as 'editor' | 'viewer' | 'reader')}
                        label={`Rechte für ${m.name || m.email}`}
                        opts={[...ROLE_OPTS, ['reader', 'kann lesen', 'Nur lesen, nicht kommentieren']]}
                      />
                      {(canEdit || mine) && (
                        <button
                          className="kb kicon28"
                          title={mine ? 'Seite nicht mehr sehen' : 'Zugriff entfernen'}
                          aria-label={mine ? 'Seite nicht mehr sehen' : `${m.name || m.email} entfernen`}
                          onClick={() => removePageMember(m.id)}
                        >
                          <svg {...svg(2.2, 12)}>
                            <path d="M6 6l12 12M18 6L6 18" />
                          </svg>
                        </button>
                      )}
                    </div>
                  );
                })}
                {invites.map((i) => (
                  <div key={i.id} className="kperson" style={{ borderTop: '1px solid #E3E2DD' }}>
                    <span className="kav30" style={{ background: '#E7E7E3', color: '#6B6863' }}>
                      @
                    </span>
                    <span className="kperson-n">
                      <span>{i.email}</span>
                      <span>Eingeladen, noch nicht angemeldet · {i.role === 'viewer' ? 'kommentieren' : i.role === 'reader' ? 'lesen' : 'bearbeiten'}</span>
                    </span>
                    {canEdit && (
                      <button
                        className="kb kicon28"
                        title="Einladung zurückziehen"
                        aria-label={`Einladung an ${i.email} zurückziehen`}
                        onClick={() => cancelPageInvite(i.id).then(loadInvites, () => toast('Geht gerade nicht, keine Verbindung.'))}
                      >
                        <svg {...svg(2.2, 12)}>
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {page.ws_kind !== 'team' && others.length === 0 && pageMembers.length === 0 && invites.length === 0 && (
              <p style={{ margin: 0, fontSize: 12, color: '#6B6863' }}>
                Privat: nur du. Füg Personen per Name oder E-Mail hinzu – oder {company ? 'eine Gruppe, dann kommt die Seite in deren' : 'ein Team, dann kommt die Seite in dessen'} Ordner.
              </p>
            )}
          </div>
        ) : (
          <div style={{ padding: '10px 8px 14px', display: 'flex', flexDirection: 'column' }}>
            <button
              className="ki kexp"
              onClick={() => {
                pop.close();
                setTimeout(() => {
                  savePdf(page.title || 'Dokument', () => isApp() && toast('PDF wird erstellt …')).then(
                    (name) => name && toast(`„${name}“ liegt in Downloads.`),
                    (e) => toast(`PDF geht gerade nicht: ${(e as Error)?.message ?? e}`)
                  );
                }, 150);
              }}
            >
              <svg {...svg(1.7, 18)}>
                <path d="M6 3h8l4 4v14H6z" />
                <path d="M14 3v4h4M12 11v6M9.5 14.5L12 17l2.5-2.5" />
              </svg>
              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.3 }}>
                Als PDF speichern
                <span style={{ fontSize: 12, color: '#6B6863' }}>{isApp() ? 'Landet in „Downloads“ und öffnet sich gleich' : 'Im Druckfenster „Als PDF speichern“ wählen'}</span>
              </span>
            </button>
            <button className="ki kexp" onClick={() => (pop.close(), setTimeout(() => printPage(page.title || 'Dokument').catch((e) => toast(`Drucken geht gerade nicht: ${(e as Error)?.message ?? e}`)), 150))}>
              <svg {...svg(1.7, 18)}>
                <path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
                <path d="M7 14h10v7H7z" />
              </svg>
              Drucken
            </button>
            {canLink && (SHARE_BASE || share) && (
            <div className="kpub">
              <label className="kpub-row">
                <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.3 }}>
                  Öffentlicher Link
                  <span style={{ fontSize: 12, color: '#6B6863' }}>
                    {SHARE_BASE ? 'Jeder mit dem Link kann das Dokument öffnen' : 'Noch an, aber hier ist keine Adresse dafür eingerichtet'}
                  </span>
                </span>
                <button
                  className="k-sw"
                  type="button"
                  role="switch"
                  aria-checked={!!share}
                  aria-label="Öffentlicher Link"
                  disabled={!canLink}
                  onClick={async () => {
                    if (share) {
                      await deleteShare(share.id);
                      toast('Link abgeschaltet. Die alte Adresse funktioniert nicht mehr.');
                    } else {
                      await createShare(page.id, ctx.userId, expOf(mode === 'date' ? '7' : mode));
                    }
                    setRenewed(false);
                  }}
                />
              </label>
              {share && SHARE_BASE && (
                <>
                  <div className="klinkbox">
                    <span className="klink" title="Öffentlicher Link zu diesem Dokument">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <span style={{ color: '#716D67' }}>{SHARE_BASE.replace(/^https?:\/\//, '')}</span>
                        {share.id}
                      </span>
                    </span>
                    <button
                      className="kb kicon36"
                      disabled={!canLink}
                      title="Neuen Link erzeugen, der alte funktioniert dann nicht mehr"
                      aria-label="Link erneuern"
                      onClick={async () => {
                        await renewShare(share.id, ctx.userId);
                        setRenewed(true);
                        setCopied(false);
                      }}
                    >
                      <svg {...svg(1.8)}>
                        <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
                        <path d="M18 3v4h-4M6 21v-4h4" />
                      </svg>
                    </button>
                    <button
                      className="kd ksmall"
                      style={{ minHeight: 36 }}
                      onClick={async () => {
                        await navigator.clipboard.writeText(link);
                        setCopied(true);
                      }}
                    >
                      {copied ? 'Kopiert' : 'Kopieren'}
                    </button>
                  </div>
                  <label className="kpub-line">
                    Wer den Link hat, kann
                    <RoleSelect
                      bordered
                      value={share.role ?? 'read'}
                      disabled={!canLink}
                      onPick={(v) => updateShare(share.id, { role: v })}
                      label="Rechte für den Link"
                      opts={[
                        ['read', 'nur lesen, ohne Konto'],
                        ['comment', 'kommentieren, mit Konto'],
                        ['edit', 'bearbeiten, mit Konto']
                      ]}
                    />
                  </label>
                  <div className="kpub-line">
                    Gültig
                    <div role="radiogroup" aria-label="Wie lange der Link gilt" className="kseg">
                      {[
                        ['7', '7 Tage'],
                        ['30', '30 Tage'],
                        ['date', 'Datum'],
                        ['never', 'Unbegrenzt']
                      ].map(([k, l]) => (
                        <button key={k} role="radio" aria-checked={mode === k} disabled={!canLink} onClick={() => pickMode(k)}>
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>
                  {mode === 'date' && (
                    <label className="kpub-line">
                      Bis einschließlich
                      <input
                        type="date"
                        className="kin"
                        style={{ flex: 'none', width: 'auto' }}
                        min={ymd(new Date())}
                        disabled={!canLink}
                        onChange={(e) => e.target.value && updateShare(share.id, { exp: expOf('date', e.target.value) })}
                        aria-label="Link gilt bis"
                      />
                    </label>
                  )}
                  <p style={{ margin: 0, fontSize: 12, color: exp && exp < Date.now() ? '#B3261E' : '#55524E', fontWeight: exp && exp < Date.now() ? 600 : 400 }}>
                    {expNote}
                  </p>
                  <p style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: '#6B6863' }}>
                    Ausschalten oder Erneuern macht den bisherigen Link ungültig. {renewed ? 'Neuer Link ist aktiv.' : ''}
                  </p>
                </>
              )}
            </div>
            )}
          </div>
        )}
      </KPop>
    </div>
  );
}

// ── Titelzeile: Erstellt, Beteiligte, Frist ────────────────────────────────

export function CreatedChip({ id, created, isOwner }: { id: string; created: string; isOwner: boolean }) {
  const pop = usePop();
  const d = new Date(created);
  const label = d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        className="kb kchip"
        onClick={pop.toggle}
        disabled={!isOwner}
        title={isOwner ? 'Erstelldatum ändern' : `Erstellt am ${label}`}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
      >
        <span style={{ color: '#5F5B56' }}>Erstellt</span> {label}
      </button>
      <KPop state={pop} label="Erstelldatum ändern" style={{ left: 0, top: 'calc(100% + 6px)', width: 284, padding: 12, gap: 10, zIndex: 30 }}>
        <span className="kpop-t">Erstelldatum · nur Inhaber*in</span>
        <button className="kb kpop-x" onClick={pop.close} aria-label="Schließen" title="Schließen">
          <IcX />
        </button>
        <Calendar
          value={ymd(d)}
          onPick={(v) => {
            setCreated(id, v, created);
            pop.close();
          }}
        />
      </KPop>
    </span>
  );
}

/** Beteiligte einer Seite (Eigentümer zuerst), mit Anzeigenamen. */
export function useAuthors(pageId: string, ownerId: string, ctx: Ctx) {
  const rows = useWatch<{ user_id: string; name: string | null }>(
    `SELECT a.user_id,
            coalesce(
              (SELECT coalesce(nullif(m.name, ''), m.email) FROM workspace_members m WHERE m.user_id = a.user_id ORDER BY m.workspace_id = (SELECT workspace_id FROM pages WHERE id = ?) DESC LIMIT 1),
              (SELECT coalesce(nullif(pm.name, ''), pm.email) FROM page_members pm WHERE pm.user_id = a.user_id LIMIT 1)
            ) AS name
     -- The owner has created the page, except where an agent did it for them
     FROM (SELECT ? AS user_id, 0 AS o WHERE NOT EXISTS (SELECT 1 FROM pages WHERE id = ? AND created_by IN (${AGENT_IDS}))
           UNION SELECT DISTINCT created_by, 1 FROM page_updates WHERE page_id = ? AND created_by IS NOT NULL
           UNION SELECT user_id, 1 FROM page_contributors WHERE page_id = ?) a
     GROUP BY a.user_id ORDER BY min(a.o)`,
    [pageId, ownerId, pageId, pageId, pageId]
  );
  return rows.map((r) => ({ id: r.user_id, name: r.user_id === ctx.userId ? ctx.name || 'Du' : agentOf(r.user_id)?.name || r.name || 'Jemand' }));
}

export function AuthorsChip({ pageId, ownerId, ctx }: { pageId: string; ownerId: string; ctx: Ctx }) {
  const list = useAuthors(pageId, ownerId, ctx);
  if (!list.length) return null;
  const top = list.slice(0, 3);
  const more = list.length - 3;
  const names = top.map((x) => x.name).join(', ') + (more > 0 ? ` + ${more} ${more === 1 ? 'Person' : 'Personen'}` : '');
  return (
    <span className="kauth" tabIndex={0} aria-label={`Beteiligt: ${list.map((x) => x.name).join(', ')}`}>
      <span style={{ display: 'flex' }}>
        {top.map((x, i) => {
          const t = tone(x.id, ctx.userId);
          return (
            <span key={x.id} title={x.name} className="kav20" style={{ marginLeft: i ? -6 : 0, background: t.bg, color: t.fg }}>
              {initial(x.name)}
            </span>
          );
        })}
        {more > 0 && (
          <span className="kav20" style={{ marginLeft: -6, padding: '0 5px', minWidth: 20, background: '#D7D5CF', color: '#3F3C39' }}>
            +{more}
          </span>
        )}
      </span>
      <span className="knames">{names}</span>
    </span>
  );
}

/** Only there if an agent has changed something on this page. */
export function AgentChip({ page, userId, canEdit }: { page: { id: string; workspace_id: string }; userId: string; canEdit: boolean }) {
  const pop = usePop();
  const rows = useWatch<{ name: string }>(`SELECT DISTINCT ${agentNameSql('created_by')} AS name FROM page_updates WHERE page_id = ? AND created_by IN (${AGENT_IDS}) ORDER BY name`, [page.id]);
  if (!rows.length) return null;
  const names = rows.map((r) => r.name).join(' und ');
  return (
    <span className="screen-only" style={{ position: 'relative', display: 'inline-flex' }}>
      <button className="kb kchip" onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open}>
        Von {names} geändert
      </button>
      <KPop state={pop} label={`Änderungen von ${names}`} style={{ left: 0, top: 'calc(100% + 6px)', width: 380, padding: 12, gap: 8, zIndex: 30 }}>
        <AgentLog page={page} userId={userId} canEdit={canEdit} />
      </KPop>
    </span>
  );
}

export function DeadlineChip({ id, deadline, done, canEdit }: { id: string; deadline: string | null; done: boolean; canEdit: boolean }) {
  const pop = usePop();
  let chip: { label: string; rest: string; bg: string; ink: string; clock: boolean } | null = null;
  if (deadline) {
    const d = new Date(deadline + 'T00:00:00');
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((d.getTime() - today.getTime()) / 864e5);
    const lab = 'Frist ' + d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
    if (done) chip = { label: lab, rest: 'erledigt', bg: '#E7E7E3', ink: '#716D67', clock: false };
    else if (days < 0) {
      const n = -days;
      chip = {
        label: n <= 5 ? `Überfällig seit ${n} ${n === 1 ? 'Tag' : 'Tagen'}` : `Überfällig seit ${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}`,
        rest: '',
        bg: '#F7D5D0',
        ink: '#8E2B1E',
        clock: true
      };
    } else if (days <= 1) chip = { label: lab, rest: days === 1 ? 'morgen' : 'heute', bg: '#FBE4E1', ink: '#55524E', clock: true };
    else chip = { label: lab, rest: `noch ${days} Tage`, bg: '#E7E7E3', ink: '#55524E', clock: true };
  }
  if (!chip && !canEdit) return null;
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      {chip ? (
        <button
          className="kb kchip kdue"
          onClick={pop.toggle}
          disabled={!canEdit}
          aria-haspopup="dialog"
          aria-expanded={pop.open}
          style={{ background: chip.bg, color: chip.ink, cursor: canEdit ? 'pointer' : 'default' }}
        >
          {chip.clock ? (
            <svg {...svg(1.8, 14)}>
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2.5 1.5M9 2h6" />
            </svg>
          ) : (
            <svg {...svg(2.2, 14)}>
              <path d="M5 12l5 5 9-10" />
            </svg>
          )}
          <span className="screen-only" style={{ textDecoration: done ? 'line-through' : undefined }}>
            {chip.label}
          </span>
          {chip.rest && (
            <span className="screen-only" style={{ opacity: 0.75 }}>
              · {chip.rest}
            </span>
          )}
          {/* On paper „in 3 days“ would be wrong tomorrow */}
          <span className="print-only">Frist {new Date(deadline + 'T00:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
        </button>
      ) : (
        <button className="kb kchip-add" onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open} aria-label="Frist hinzufügen">
          <svg {...svg(2, 12)}>
            <path d="M12 5v14M5 12h14" />
          </svg>
          Frist
        </button>
      )}
      <KPop state={pop} label="Frist festlegen" style={{ left: 0, top: 'calc(100% + 6px)', width: 284, padding: 12, gap: 10, zIndex: 30 }}>
        <span className="kpop-t">Frist für dieses Dokument</span>
        <button className="kb kpop-x" onClick={pop.close} aria-label="Schließen" title="Schließen">
          <IcX />
        </button>
        <Calendar value={deadline} onPick={(v) => setDeadline(id, v, false)} />
        {/* Der schwarze Knopf ist „Fertig“ (schließt nur, das Datum ist schon gespeichert).
            Erledigt markieren ist bewusst ein unauffälliger Knopf daneben, damit man ihn nicht aus Gewohnheit trifft. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button className="kb ktext" onClick={() => (setDeadline(id, null, false), pop.close())}>
            Keine Frist
          </button>
          {deadline && (
            <button className="kb ktext kdl-done" onClick={() => (setDeadline(id, deadline, !done), pop.close())} title={done ? 'Frist wieder öffnen' : 'Frist als erledigt markieren'}>
              <svg {...svg(2.2, 13)}>
                <path d={done ? 'M4 12a8 8 0 1 0 3-6.2M4 4v4h4' : 'M5 12l5 5 9-10'} />
              </svg>
              {done ? 'Wieder offen' : 'Erledigt'}
            </button>
          )}
          <button className="kd ksmall" style={{ marginLeft: 'auto' }} onClick={pop.close}>
            Fertig
          </button>
        </div>
      </KPop>
    </span>
  );
}

// ── Inhaltsverzeichnis rechts ──────────────────────────────────────────────

type Head = { id: number; text: string; div?: boolean };

export function Outline({ editor, source }: { editor: Editor | null; source?: { href: string; title: string } | null }) {
  const [heads, setHeads] = useState<Head[]>([]);
  const [act, setAct] = useState(0);
  const lock = useRef(0);
  // Überschriften immer frisch aus dem Editor holen: Yjs kann die DOM-Knoten jederzeit ersetzen
  // Überschriften und Trenner (Abschnitte) in Reihenfolge
  // Fußnoten-Zeichen („[^1]“) in der Gliederung weglassen
  const nameOf = (el: HTMLElement) =>
    el.matches('h2') ? el.textContent!.replace(/\s*\[\^\d{1,3}\]/g, '').trim() : el.querySelector('[data-divider]')?.getAttribute('data-name') || 'Abschnitt';
  const els = () =>
    editor
      ? (Array.from(editor.view.dom.querySelectorAll(':scope > h2, :scope > .node-divider')) as HTMLElement[]).filter((el) => !el.matches('h2') || el.textContent?.trim())
      : [];
  useEffect(() => {
    if (!editor) return;
    const read = () => {
      const next = els().map((el, i) => ({ id: i, text: nameOf(el), div: !el.matches('h2') }));
      setHeads((cur) => (cur.length === next.length && cur.every((h, i) => h.text === next[i].text && h.div === next[i].div) ? cur : next));
    };
    read();
    editor.on('update', read);
    editor.on('create', read);
    const t = setInterval(read, 2000);
    return () => {
      editor.off('update', read);
      editor.off('create', read);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  // Wie im Prototyp: aktiv ist der Abschnitt unter dem Mauszeiger (letzte Überschrift oberhalb der Maus),
  // auch beim Scrollen mit stehender Maus. Ohne Mausposition (Tastatur, Touch): Abschnitt oben im Fenster.
  const lastY = useRef<number | null>(null);
  useEffect(() => {
    let raf = 0;
    const on = (e?: Event) => {
      if (e instanceof MouseEvent) lastY.current = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (Date.now() < lock.current) return;
        const list = els();
        if (!list.length) return;
        const hd = document.querySelector('.khdr');
        const y = lastY.current ?? (hd ? hd.getBoundingClientRect().height : 64) + 48;
        let cur = 0;
        for (let i = 0; i < list.length; i++) {
          if (list[i].getBoundingClientRect().top <= y + 8) cur = i;
          else break;
        }
        setAct(cur);
      });
    };
    on();
    document.addEventListener('mousemove', on, { passive: true });
    document.addEventListener('scroll', on, { passive: true, capture: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousemove', on);
      document.removeEventListener('scroll', on, { capture: true });
      window.removeEventListener('resize', on);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heads, editor]);
  if (heads.length < 2 && !source) return null;
  const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return (
    <div className="kol-wrap">
      <nav className="knp kol-nav" aria-label="Abschnitte">
        {heads.length >= 2 &&
          heads.map((h, i) => {
            const on = i === act;
            return (
              <a
                key={h.id}
                className="kl kol"
                href="#"
                aria-current={on}
                title={h.text}
                // Trenner über die ganze Breite der Gliederung
                style={{ color: on ? '#1F1E1D' : '#716D67', width: h.div ? '100%' : undefined }}
                onClick={(e) => {
                  e.preventDefault();
                  const el = els()[i];
                  if (!el) return;
                  const hd = document.querySelector('.khdr');
                  const off = (hd ? hd.getBoundingClientRect().height : 64) + 24;
                  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off), behavior: calm() ? 'auto' : 'smooth' });
                  setAct(i);
                  lock.current = Date.now() + 900;
                }}
              >
                {/* Trenner: Strich links und rechts, damit man ihn von Überschriften unterscheidet */}
                {h.div && <span className="kolbar" style={{ flex: 1, minWidth: 10, background: on ? '#1F1E1D' : '#C9C5BF' }} />}
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textTransform: h.div ? 'uppercase' : undefined, letterSpacing: h.div ? '0.06em' : undefined, fontSize: h.div ? 11 : undefined }}>{h.text}</span>
                <span className="kolbar" style={{ width: on ? 18 : 10, background: on ? '#1F1E1D' : '#C9C5BF' }} />
              </a>
            );
          })}
        {source && (
          <>
            {heads.length >= 2 && <span aria-hidden="true" style={{ width: 24, height: 1, background: '#DBDAD5', margin: '2px 0' }} />}
            <a className="kl kol" href={source.href} title={`Ausgearbeitet aus: ${source.title}`} style={{ gap: 6, color: '#6B6863' }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Protokoll</span>
              <svg {...svg(1.8, 13)} style={{ flex: 'none' }}>
                <path d="M5 4h14v11l-5 5H5z" />
                <path d="M14 20v-5h5M9 9h6M9 13h3" />
              </svg>
            </a>
          </>
        )}
      </nav>
    </div>
  );
}

// ── Kommentare am Rand ─────────────────────────────────────────────────────

type Cm = { id: string; anchor: string | null; body: string; author_id: string; author_name: string; created_at: string; resolved_at: string | null };

/** Everything that was said about one block. Without a block the place is gone, but the comments are still open. */
type Thread = { key: string; block?: Block; list: Cm[] };

export function CommentLayer({
  editor,
  pageId,
  ctx,
  compose,
  setCompose,
  onAdd,
  onResolve,
  people = []
}: {
  editor: Editor | null;
  pageId: string;
  ctx: Ctx;
  people?: { user_id: string; name: string; email: string }[];
  /** ID of the block that gets a new comment */
  compose: string | null;
  setCompose: (id: string | null) => void;
  onAdd: (body: string, anchor: string) => void;
  onResolve: (id: string) => void;
}) {
  const rows = useWatch<Cm>(
    `SELECT c.id, c.anchor, c.body, c.author_id, ${AUTHOR_NAME}, c.created_at, c.resolved_at FROM comments c WHERE page_id = ? AND resolved_at IS NULL ORDER BY created_at`,
    [pageId]
  );
  const [, bump] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!editor) return;
    const r = () => bump((x) => x + 1);
    editor.on('update', r);
    window.addEventListener('resize', r);
    const t = setInterval(r, 1500);
    return () => {
      editor.off('update', r);
      window.removeEventListener('resize', r);
      clearInterval(t);
    };
  }, [editor]);
  // Immer nur eine Karte offen; Klick daneben schließt sie (wie im Prototyp)
  useEffect(() => {
    if (compose) setOpen((o) => (o === compose ? o : null));
  }, [compose]);
  useEffect(() => {
    if (!open && !compose) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.kcmcard, .kbub, .kment, .scrim')) return;
      setOpen(null);
      setCompose(null);
    };
    document.addEventListener('mousedown', down, true);
    return () => document.removeEventListener('mousedown', down, true);
  }, [open, compose, setCompose]);

  if (!editor) return null;
  const blocks = rows.length || compose ? blocksOf(editor) : [];
  const threads = new Map<string, Thread>();
  for (const r of rows) {
    const block = findBlock(editor, r.anchor ?? '', blocks);
    const key = block?.id ?? `gone ${r.anchor}`;
    threads.set(key, { key, block, list: [...(threads.get(key)?.list ?? []), r] });
  }
  const fresh = blocks.find((b) => b.id === compose);
  if (fresh && !threads.has(fresh.id)) threads.set(fresh.id, { key: fresh.id, block: fresh, list: [] });
  const base = editor.view.dom.closest('.kart')?.getBoundingClientRect().top ?? 0;
  let gone = 0;

  return (
    <div className="kcmlayer knp">
      {Array.from(threads.values(), ({ key: a, block, list }) => {
        const top = block ? (domOf(editor, block)?.getBoundingClientRect().top ?? base) - base : gone++ * 40;
        const draft = drafts[a] ?? '';
        const setDraft = (v: string) => setDrafts((d) => ({ ...d, [a]: v }));
        const send = () => {
          onAdd(draft.trim(), block ? anchorOf(editor, block) : (list[0].anchor ?? ''));
          setDraft('');
          setCompose(null);
        };
        const first = list[0];
        const showCard = open === a || compose === a;
        const t = first ? tone(first.author_id, ctx.userId) : tone(ctx.userId, ctx.userId);
        const others = Array.from(new Set(list.slice(1).map((c) => c.author_id))).filter((x) => x !== first?.author_id);
        const me = list.some((c) => isMentioned(c.body ?? '', ctx.name));
        return (
          <div key={a} style={{ position: 'absolute', right: 22, top, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <button
              className="kbub"
              onClick={() => (first ? setOpen(open === a ? null : a) : setCompose(null))}
              aria-label={first ? `Kommentar von ${first.author_name}` : 'Neuer Kommentar'}
              aria-expanded={showCard}
              style={{ background: t.bg, color: t.fg }}
            >
              {first ? initial(first.author_name || '?') : initial(ctx.name)}
              {me && <span className="kbub-at">@</span>}
            </button>
            {others.map((o, i) => {
              const c = list.find((x) => x.author_id === o)!;
              const ot = tone(o, ctx.userId);
              return (
                <span key={o} title={c.author_name} className="kav24" style={{ zIndex: 2 - i, background: ot.bg, color: ot.fg }}>
                  {initial(c.author_name || '?')}
                </span>
              );
            })}
            {showCard && (
              <div className="kpop kcmcard" onClick={(e) => e.stopPropagation()}>
                {!block && (
                  <p style={{ margin: 0, fontSize: 12, color: '#6B6863' }}>
                    {anchorText(first.anchor ?? '') ? `Zu „${anchorText(first.anchor!)}“. Diese Stelle gibt es nicht mehr.` : 'Zur ganzen Seite'}
                  </p>
                )}
                {list.map((c, i) => {
                  const ct = tone(c.author_id, ctx.userId);
                  return (
                    <div key={c.id} style={i ? { paddingTop: 10, borderTop: '1px solid #E3E2DD' } : undefined}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                        <span className="kav22" style={{ background: ct.bg, color: ct.fg }}>
                          {initial(c.author_name || '?')}
                        </span>
                        <strong style={{ color: '#1F1E1D', fontWeight: 600 }}>{c.author_name || 'Jemand'}</strong>
                        <span style={{ color: '#6B6863' }}>· {when(c.created_at)}</span>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 14, whiteSpace: 'pre-wrap' }}>{c.body}</p>
                    </div>
                  );
                })}
                <MentionArea
                  people={people}
                  me={ctx.userId}
                  autoFocus={compose === a}
                  value={draft}
                  onChange={setDraft}
                  placeholder={first ? 'Antworten … (Enter)' : 'Was würdest du ändern? @ erwähnt jemanden'}
                  onKeyDown={(e) => {
                    const done = first ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' && (e.ctrlKey || e.metaKey);
                    if (done && draft.trim()) {
                      e.preventDefault();
                      send();
                    }
                    if (e.key === 'Escape') (setCompose(null), setOpen(null));
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  {first ? (
                    <button
                      className="kb ktext"
                      onClick={() => {
                        list.forEach((c) => onResolve(c.id));
                        setOpen(null);
                      }}
                    >
                      Erledigt
                    </button>
                  ) : (
                    <button className="kb ktext" onClick={() => setCompose(null)}>
                      Abbrechen
                    </button>
                  )}
                  <button
                    className="kd ksmall"
                    disabled={!draft.trim()}
                    onClick={send}
                  >
                    {first ? 'Antworten' : 'Kommentieren'}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function when(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  return new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}

// ── Schwebende Leiste unten ────────────────────────────────────────────────

export function Dock({
  editor,
  mode,
  pageId,
  ctx,
  onComment,
  onSearch
}: {
  editor: Editor | null;
  mode: Mode;
  pageId: string;
  ctx: Ctx;
  onComment: () => void;
  onSearch: () => void;
}) {
  const list = usePop();
  const [tab, setTab] = useState<'all' | 'me'>('all');
  const rows = useWatch<Cm>(
    `SELECT c.id, c.anchor, c.body, c.author_id, ${AUTHOR_NAME}, c.created_at, c.resolved_at FROM comments c WHERE page_id = ? AND resolved_at IS NULL ORDER BY created_at DESC`,
    [pageId]
  );
  const forMe = rows.filter((r) => r.author_id !== ctx.userId && isMentioned(r.body ?? '', ctx.name));
  const shown = tab === 'me' ? forMe : rows;
  const canEdit = mode === 'edit';
  const B = ({ label, d, run, extra }: { label: string; d: ReactNode; run: () => void; extra?: string }) => (
    <button className="kb kdock-b" aria-label={label} title={extra ?? label} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {d}
    </button>
  );
  if (mode === 'read')
    return (
      <div className="knp kdock">
        <button className="kb kdock-s" onClick={onSearch} aria-haspopup="dialog" aria-keyshortcuts="Control+K">
          <svg {...svg(1.8)}>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          Suche<span className="kdock-k">Strg K</span>
        </button>
      </div>
    );
  return (
    <div className="knp kdock">
      {canEdit && editor && (
        <>
          <B
            label="Tabelle einfügen"
            run={() => editor.chain().focus().insertSheet().run()}
            d={
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
                <path d="M3.5 10h17M3.5 15h17M10 4.5v15" />
              </svg>
            }
          />
          <B
            label="Diagramm einfügen"
            run={() => editor.chain().focus().insertChart().run()}
            d={
              <svg {...svg(1.7, 18)}>
                <path d="M5 20V11M12 20V5M19 20v-6" />
              </svg>
            }
          />
          <B
            label="Graph einfügen"
            extra="Graph – Liniendiagramm mit eigenen Werten"
            run={() => editor.chain().focus().insertLineChart().run()}
            d={
              <svg {...svg(1.7, 18)}>
                <path d="M4 19h16" />
                <path d="M5 15l4.5-5 3.5 3 6-7" />
              </svg>
            }
          />
          <B
            label="Trenner einfügen"
            extra="Trenner – teilt das Dokument in Abschnitte, die sich beim Drucken einzeln abwählen lassen"
            run={() => editor.chain().focus().insertDivider().run()}
            d={
              <svg {...svg(1.7, 18)}>
                <path d="M3 12h5M16 12h5" />
                <rect x="9" y="9.5" width="6" height="5" rx="2.5" />
              </svg>
            }
          />
          <B
            label="Checkliste einfügen"
            run={() => editor.chain().focus().toggleTaskList().run()}
            d={
              <svg {...svg(1.7, 18)}>
                <path d="M4 7l2 2 3-4M13 7h7M4 16l2 2 3-4M13 16h7" />
              </svg>
            }
          />
        </>
      )}
      <B
        label="Kommentieren"
        run={onComment}
        d={
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 5h14v10H10l-5 4z" />
          </svg>
        }
      />
      {mode === 'comment' && rows.length > 0 && (
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <button
            className="kb kdock-s"
            onClick={list.toggle}
            aria-haspopup="dialog"
            aria-expanded={list.open}
            aria-label="Kommentar-Übersicht"
            title="Kommentar-Übersicht"
            style={{ background: list.open ? '#E7E7E3' : 'transparent' }}
          >
            <svg {...svg(1.7, 18)}>
              <path d="M5 5h14v10H10l-5 4z" />
              <path d="M9 9h6M9 12h4" />
            </svg>
            {forMe.length > 0 ? <span className="kdock-at">@{forMe.length}</span> : <span style={{ fontSize: 13 }}>{rows.length}</span>}
          </button>
          <KPop
            state={list}
            label="Kommentar-Übersicht"
            style={{ left: '50%', bottom: 'calc(100% + 14px)', top: 'auto', transform: 'translateX(-50%)', width: 360, maxHeight: '52vh', overflowY: 'auto', padding: 8, gap: 4 }}
          >
            <div role="tablist" aria-label="Kommentare filtern" className="ktabs" style={{ margin: 0 }}>
              <span className="kpill" aria-hidden="true" style={{ left: tab === 'all' ? 4 : '50%' }} />
              <button role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')} style={{ color: tab === 'all' ? '#1F1E1D' : '#6B6863' }}>
                Alle
              </button>
              <button role="tab" aria-selected={tab === 'me'} onClick={() => setTab('me')} style={{ color: tab === 'me' ? '#1F1E1D' : '#6B6863' }}>
                @ dich
              </button>
            </div>
            {!shown.length && <p style={{ margin: '8px 6px', fontSize: 13, color: '#6B6863' }}>{tab === 'me' ? 'Niemand hat dich erwähnt.' : 'Keine offenen Kommentare.'}</p>}
            {shown.map((c) => {
              const t = tone(c.author_id, ctx.userId);
              const isMe = forMe.includes(c);
              return (
                <button
                  key={c.id}
                  className="ki kcmrow"
                  onClick={() => {
                    list.close();
                    if (!editor) return;
                    const block = findBlock(editor, c.anchor ?? '');
                    if (block) domOf(editor, block)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    else window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <span className="kav26" style={{ background: t.bg, color: t.fg }}>
                    {initial(c.author_name || '?')}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                      <strong style={{ fontWeight: 600, color: '#1F1E1D' }}>{c.author_name || 'Jemand'}</strong>
                      <span style={{ color: '#716D67' }}>· {when(c.created_at)}</span>
                      {isMe && <span className="kat-me">@ dich</span>}
                    </span>
                    <span className="kclamp">{c.body}</span>
                  </span>
                </button>
              );
            })}
          </KPop>
        </span>
      )}
      <span style={{ width: 1, height: 22, background: '#DBDAD5', margin: '0 6px' }} />
      <button className="kb kdock-s" onClick={onSearch} aria-haspopup="dialog" aria-keyshortcuts="Control+K">
        <svg {...svg(1.8)}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        Suche<span className="kdock-k">Strg K</span>
      </button>
    </div>
  );
}

/** The same bar below the minutes. */
export function ProtoDock({ onMark, dictate, readOnly, onSearch }: { onMark: (kind: 'decision' | 'task') => void; dictate: ReactNode; readOnly: boolean; onSearch: () => void }) {
  return (
    <div className="knp kdock">
      {!readOnly && (
        <>
          <button className="kb kdock-s" title="Beschluss (! am Zeilenanfang)" onMouseDown={(e) => e.preventDefault()} onClick={() => onMark('decision')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 3l9 9-9 9-9-9z" />
            </svg>
            Beschluss<span className="kdock-k">!</span>
          </button>
          <button className="kb kdock-s" title="Aufgabe (@Name)" onMouseDown={(e) => e.preventDefault()} onClick={() => onMark('task')}>
            <svg {...svg(1.8)}>
              <rect x="4" y="4" width="16" height="16" rx="4" />
              <path d="M8 12.4l2.8 2.8 5.2-5.7" />
            </svg>
            Aufgabe<span className="kdock-k">@</span>
          </button>
          {dictate}
          <span style={{ width: 1, height: 22, background: '#DBDAD5', margin: '0 6px' }} />
        </>
      )}
      <button className="kb kdock-s" onClick={onSearch} aria-haspopup="dialog" aria-keyshortcuts="Control+K">
        <svg {...svg(1.8)}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        Suche<span className="kdock-k">Strg K</span>
      </button>
    </div>
  );
}

/** Textfeld mit @-Erwähnen: Auswahlliste der Leute im Team (wie im Prototyp). */
function MentionArea({
  people,
  me,
  value,
  onChange,
  placeholder,
  autoFocus,
  onKeyDown
}: {
  people: { user_id: string; name: string; email: string }[];
  me: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoFocus?: boolean;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [q, setQ] = useState<{ q: string; at: number } | null>(null);
  const [i, setI] = useState(0);
  const opts = q ? mentionOptions(people, me, q.q) : [];
  const scan = (el: HTMLTextAreaElement) => {
    const c = el.selectionStart ?? el.value.length;
    const m = /(^|\s)@([\p{L}\d._-]*)$/u.exec(el.value.slice(0, c));
    setQ(m ? { q: m[2], at: c - m[2].length - 1 } : null);
    setI(0);
  };
  const pick = (p: MentionPerson) => {
    const el = ta.current;
    if (!el || !q) return;
    const c = el.selectionStart ?? el.value.length;
    const nm = mentionName(p);
    const nv = value.slice(0, q.at) + '@' + nm + ' ' + value.slice(c);
    onChange(nv);
    setQ(null);
    const pos = q.at + nm.length + 2;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      <textarea
        ref={ta}
        className="kin"
        autoFocus={autoFocus}
        rows={2}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          scan(e.target);
        }}
        onClick={(e) => scan(e.currentTarget)}
        placeholder={placeholder}
        style={{ resize: 'none' }}
        onKeyDown={(e) => {
          if (opts.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setI((x) => (x + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              pick(opts[i]);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setQ(null);
              return;
            }
          }
          onKeyDown(e);
        }}
      />
      {opts.length > 0 && <MentionList options={opts} active={i} me={me} onPick={pick} />}
    </span>
  );
}

export const ROLE_OPTS: [string, string, string][] = [
  ['editor', 'kann bearbeiten', 'Lesen, schreiben und ändern'],
  ['viewer', 'kann kommentieren', 'Lesen und Kommentare schreiben']
];
export const roleLabel = (r: string) =>
  r === 'owner' ? 'Inhaber' : r === 'reader' ? 'kann lesen' : r === 'viewer' ? 'kann kommentieren' : 'kann bearbeiten';

/** Rechte-Auswahl als eigenes kleines Menü (statt der Windows-Auswahlliste). */
export function RoleSelect({
  value,
  opts,
  onPick,
  disabled,
  label,
  bordered
}: {
  value: string;
  opts: ([string, string] | [string, string, string])[];
  onPick: (v: string) => void;
  disabled?: boolean;
  label: string;
  bordered?: boolean;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const [closing, setClosing] = useState(false);
  const close = () => {
    setClosing(true);
    setTimeout(() => (setAt(null), setClosing(false)), 120);
  };
  useEffect(() => {
    if (!at) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [at]);
  const cur = opts.find((o) => o[0] === value) ?? opts[0];
  const open = () => {
    const r = btn.current!.getBoundingClientRect();
    const h = opts.length * 52 + 12;
    const up = r.bottom + 6 + h > window.innerHeight;
    setAt({ x: Math.max(8, Math.round(r.right - 250)), y: Math.round(up ? window.innerHeight - r.top + 6 : r.bottom + 6), up });
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={bordered ? 'krole bordered' : 'krole'}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={!!at}
        aria-label={label}
        onClick={() => (at ? close() : open())}
      >
        {cur[1]}
        {!disabled && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        )}
      </button>
      {at &&
        createPortal(
          <>
            <div className="scrim" style={{ zIndex: 60 }} onClick={close} aria-hidden="true" />
            <div
              className="kpop krole-menu"
              role="listbox"
              aria-label={label}
              data-closing={closing}
              style={at.up ? { left: at.x, bottom: at.y } : { left: at.x, top: at.y }}
            >
              {opts.map(([v, l, hint]) => (
                <button
                  key={v}
                  type="button"
                  role="option"
                  aria-selected={v === value}
                  className="ki"
                  onClick={() => {
                    if (v !== value) onPick(v);
                    close();
                  }}
                >
                  <span className="krole-t">
                    <span>{l}</span>
                    {hint && <span>{hint}</span>}
                  </span>
                  {v === value && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12l5 5L19 7" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
