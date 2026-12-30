// Eingang: was heute und morgen fällig ist, und was neu für dich ist (Startseite und Handy).
import { useMemo } from 'react';
import type { PageKind } from '../lib/pages';
import { AUTHOR_NAME } from '../lib/names';
import { MY_ROLE, setDeadline } from '../lib/pages';
import type { AgentNews } from '../lib/agent';
import { agentOf } from '../lib/agents';
import { finishTask } from '../lib/tasks';
import { ago, useWatch } from './hooks';
import { isMentioned } from './mention';

export type InPage = { id: string; kind: PageKind; title: string; folder: string | null; deadline: string | null; deadline_done: number; may_edit: number };
export type InTask = {
  id: string;
  text: string;
  page_id: string;
  kind: PageKind;
  title: string;
  folder: string | null;
  due: string | null;
  assignee_id: string | null;
  created_by: string | null;
  by_name: string | null;
  may_edit: number;
};
export type Mention = { id: string; body: string; author_id: string; author_name: string; created_at: string; page_id: string; kind: PageKind; title: string };
type PageRow = InPage;
type TaskRow = InTask;

const MAY_EDIT = `${MY_ROLE} IN ('owner', 'editor') AS may_edit`;
/** Expects my user ID four times. */
export const TASKS_SQL = `SELECT t.id, t.text, t.page_id, p.kind, p.title, f.name AS folder, t.due, t.assignee_id, t.created_by, m.name AS by_name, ${MAY_EDIT}
     FROM tasks t JOIN pages p ON p.id = t.page_id
     LEFT JOIN folders f ON f.id = p.folder_id
     LEFT JOIN workspace_members m ON m.workspace_id = t.workspace_id AND m.user_id = t.created_by
     WHERE t.done = 0 AND p.trash_at IS NULL
       AND (t.assignee_id = ? OR (t.assignee_id IS NULL AND (t.created_by = ? OR lower(t.text) LIKE '%@alle%')))
     ORDER BY t.due IS NULL, t.due, t.created_at`;

/** Offene Aufgaben (für mich oder von mir ohne Person) und Erwähnungen in Kommentaren. */
export function useInboxData(userId: string, name: string) {
  const tasks = useWatch<InTask>(TASKS_SQL, [userId, userId, userId, userId]);
  const comments = useWatch<Mention>(
    `SELECT c.id, c.body, c.author_id, ${AUTHOR_NAME}, c.created_at, c.page_id, p.kind, p.title
     FROM comments c JOIN pages p ON p.id = c.page_id
     WHERE c.resolved_at IS NULL AND c.author_id <> ? AND p.trash_at IS NULL AND c.body LIKE '%@%'
     ORDER BY c.created_at DESC`,
    [userId]
  );
  const mentions = useMemo(() => comments.filter((c) => isMentioned(c.body, name)).slice(0, 20), [comments, name]);
  const pages = useWatch<InPage>(
    `SELECT p.id, p.kind, p.title, f.name AS folder, p.deadline, p.deadline_done, ${MAY_EDIT}
     FROM pages p LEFT JOIN folders f ON f.id = p.folder_id
     WHERE p.trash_at IS NULL AND p.deadline IS NOT NULL AND p.deadline_done = 0`,
    [userId, userId]
  );
  return { tasks, mentions, pages };
}

// ── Eingang: was heute und morgen fällig ist, und was neu für dich ist ─────

/** Tage bis zum Datum (heute = 0, gestern = -1). */
const daysTo = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(y, m - 1, d).getTime();
  const n = new Date();
  n.setHours(0, 0, 0, 0);
  return Math.round((t - n.getTime()) / 864e5);
};
export const whenOf = (n: number) => (n < 0 ? (n === -1 ? 'seit gestern' : `seit ${-n} Tagen`) : n === 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`);

type Feed = {
  key: string;
  sort: number;
  ic: 'clock' | 'check' | 'person';
  person?: { id: string; name: string };
  lead: string;
  text: string;
  meta: string;
  day?: number;
  open: () => void;
  done?: () => void;
  doneLabel?: string;
};

export function inboxItems(pages: PageRow[], tasks: TaskRow[], mentions: Mention[], onOpen: (p: { id: string; kind: PageKind }) => void, userId: string, agents: { news: AgentNews[]; tick: (n: AgentNews) => void } = { news: [], tick: () => {} }) {
  const openTask = (t: TaskRow) => ({
    key: 't' + t.id,
    text: t.text || 'Aufgabe ohne Text',
    day: t.due ? daysTo(t.due) : undefined,
    open: () => onOpen({ id: t.page_id, kind: t.kind }),
    done: t.may_edit ? () => finishTask(t, userId) : undefined,
    doneLabel: 'Als erledigt markieren'
  });
  // Own tasks for later only come up the day before, but someone else's task shows up right away
  const isNew = (t: TaskRow) => !t.due || (daysTo(t.due) > 1 && !!t.created_by && t.created_by !== userId);
  const dated: Feed[] = [
    ...pages
      .filter((p) => p.deadline && !p.deadline_done)
      .map((p) => {
        const n = daysTo(p.deadline!);
        return {
          key: 'd' + p.id,
          sort: n,
          ic: 'clock' as const,
          lead: 'Frist',
          text: p.title || 'Ohne Titel',
          meta: `${p.kind === 'proto' ? 'Ganzes Protokoll' : 'Ganzes Dokument'} · ${p.folder ?? 'Ohne Ordner'}`,
          day: n,
          open: () => onOpen(p),
          done: p.may_edit ? () => setDeadline(p.id, p.deadline, true) : undefined,
          doneLabel: 'Als erledigt markieren'
        };
      }),
    ...tasks
      .filter((t) => !isNew(t))
      .map((t) => ({
        ...openTask(t),
        sort: daysTo(t.due!),
        ic: 'check' as const,
        lead: 'Termin',
        meta: `${t.title || 'Ohne Titel'} · ${t.folder ?? 'Ohne Ordner'}`
      }))
  ].filter((x) => x.day! <= 1);
  const fresh: Feed[] = [
    ...tasks.filter(isNew).map((t) => ({
      ...openTask(t),
      sort: -2000,
      ic: 'check' as const,
      lead: 'Aufgabe für dich:',
      meta: `${t.title || 'Ohne Titel'} · ${t.created_by && t.created_by !== userId && t.by_name ? `von ${t.by_name}` : t.kind === 'proto' ? 'aus dem Protokoll' : 'aus dem Dokument'}`
    })),
    ...mentions.map((m) => ({
      key: 'm' + m.id,
      sort: -1000,
      ic: 'person' as const,
      person: { id: m.author_id, name: m.author_name || 'Jemand' },
      lead: (m.author_name || 'Jemand').split(/\s/)[0],
      text: `hat dich erwähnt: „${m.body.length > 60 ? m.body.slice(0, 59) + '…' : m.body}“`,
      meta: `${m.title || 'Ohne Titel'} · ${ago(m.created_at)}`,
      open: () => onOpen({ id: m.page_id, kind: m.kind })
    })),
    ...agents.news.map((n) => ({
      key: `a${n.page_id} ${n.agent}`,
      sort: -500,
      ic: 'person' as const,
      person: { id: n.agent, name: agentOf(n.agent)?.name ?? 'Agent' },
      lead: agentOf(n.agent)?.name ?? 'Agent',
      text: `hat „${n.title || 'Ohne Titel'}“ geändert`,
      meta: `für ${n.person} · ${n.edits.length === 1 ? '1 Änderung' : `${n.edits.length} Änderungen`} · ${ago(n.at)}`,
      open: () => onOpen({ id: n.page_id, kind: n.kind }),
      done: () => agents.tick(n),
      doneLabel: 'Abhaken'
    }))
  ];
  return [
    { label: 'Heute und morgen', items: dated.sort((a, b) => a.sort - b.sort) },
    { label: 'Neu für dich', items: fresh.sort((a, b) => a.sort - b.sort) }
  ].filter((g) => g.items.length);
}
