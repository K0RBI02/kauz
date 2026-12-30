// Agents (Claude, ChatGPT) in the app: connecting them, adding them, what they did. Who they are: agents.ts
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useWatch } from '../ui/hooks';
import { AGENT_IDS, agentOfClient, type Agent } from './agents';
import { fromBase64, saveUpdate } from './pages';
import { serverSchema } from './features';
import { supabase } from './sync';
import { refreshTasks } from './tasks';

const ok = <T>(r: { data: unknown; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** What has to be entered in Claude or ChatGPT. */
export const AGENT_URL = `${import.meta.env.VITE_SUPABASE_URL ?? ''}/functions/v1/mcp`;

/** Version of the server, 0 until it is known. Compare with `schema` of an agent. */
export function useServer(): number {
  const [schema, set] = useState(0);
  useEffect(() => void serverSchema().then(set), []);
  return schema;
}
export const useAgentReady = () => useServer() >= 19;

export type AgentLink = { id: string; client: string; created_at: string; last_at: string };
// Remembered, so that an agent is only offered to people who use it. '1' is from the time with Claude only
const USED = 'kauz.agent';
const used = () => (localStorage.getItem(USED) ?? '').replace(/^1$/, 'Claude').split(',').filter(Boolean);
const remember = (names: string[]) => (names.length ? localStorage.setItem(USED, [...new Set(names)].join(',')) : localStorage.removeItem(USED));
export async function agentLinks(): Promise<AgentLink[]> {
  const list = ok<AgentLink[]>(await supabase.rpc('agent_links'));
  remember(list.map((l) => agentOfClient(l.client).name));
  return list;
}
export const usesAgent = (a: Agent) => used().includes(a.name);
export const cutAgentLink = async (link: string) => void ok(await supabase.rpc('agent_unlink', { link }));
export const linkName = (l: { client: string }) => (l.client.includes('claude-code') ? 'Claude Code' : agentOfClient(l.client).name);

// A server before migration 021 only knows Claude, and no name for it
const who = (a: Agent) => (a.schema > 19 ? { who: a.name } : {});
export const agentInGroup = async (a: Agent, ws: string, on: boolean) => void ok(await supabase.rpc('agent_group', { ws, on_: on, ...who(a) }));
export const agentOnPage = async (a: Agent, pid: string, on: boolean) => void ok(await supabase.rpc('agent_page', { pid, on_: on, ...who(a) }));

// ── What they did ───────────────────────────────────────────────────────

export type AgentEdit = { id: string; person: string; summary: string; undo: string | null; undone_at: string | null; created_at: string; /** Missing before migration 021 */ agent?: string; /** Ticked off by this person, missing before migration 022 */ seen?: boolean };
export const agentHistory = async (pid: string) => ok<AgentEdit[]>(await supabase.rpc('agent_history', { pid }));

/** Takes a change back, as a change of one's own. What others have written since stays. */
export async function undoAgent(edit: AgentEdit, page: { id: string; workspace_id: string }, userId: string) {
  await saveUpdate(page.id, page.workspace_id, userId, fromBase64(edit.undo!));
  await refreshTasks(page.id, page.workspace_id, userId);
  ok(await supabase.rpc('agent_undone', { edit: edit.id }));
}

/** Ticks off changes, for this person only. */
export const tickAgent = async (edits: string[]) => void ok(await supabase.rpc('agent_tick', { edits }));

/** Changes for somebody else on pages this person takes part in. */
export type AgentNews = { page_id: string; kind: 'doc' | 'proto'; title: string; agent: string; person: string; edits: string[]; at: string };
export function useAgentNews(): { news: AgentNews[]; tick: (n: AgentNews) => void } {
  const server = useServer();
  const [news, setNews] = useState<AgentNews[]>([]);
  // Again whenever an agent has written something
  const [n] = useWatch<{ n: number }>(`SELECT count(*) AS n FROM page_updates WHERE created_by IN (${AGENT_IDS})`, []);
  useEffect(() => {
    if (server < 22) return;
    let off = false;
    supabase.rpc('agent_news').then(({ data, error }) => void (!off && !error && setNews(data as AgentNews[])));
    return () => void (off = true);
  }, [server, n?.n]);
  const tick = (x: AgentNews) => {
    setNews((l) => l.filter((y) => y !== x));
    // Not online: it comes back the next time
    void tickAgent(x.edits).catch(() => undefined);
  };
  return { news, tick };
}

// ── Connecting ────────────────────────────────────────────────────────────

export type ConnectRequest = { id: string; client: string; name: string; host: string };
let waiting: string | null = null;
const listeners = new Set<() => void>();
const set = (id: string | null) => {
  waiting = id;
  listeners.forEach((f) => f());
};

/** kauz://connect/<id>: an agent wants to be connected. The question waits in the inbox, also until somebody is signed in. */
export function openConnectLink(url: string): boolean {
  const id = /^kauz:\/\/\/?connect\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.exec(url.trim())?.[1];
  if (!id) return false;
  set(id);
  location.hash = '#/';
  return true;
}

/** The open question, for the inbox. */
export function useConnectRequest(): ConnectRequest | null {
  const id = useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => waiting
  );
  const [req, setReq] = useState<ConnectRequest | null>(null);
  useEffect(() => {
    if (!id) return setReq(null);
    let off = false;
    const load = async () => {
      const { data, error } = await supabase.rpc('agent_request', { req: id });
      if (off || error) return;
      const [r] = data as { client: string; redirect: string }[];
      if (r) setReq({ id, client: r.client, name: linkName(r), host: new URL(r.redirect).host });
      // Answered or too old
      else set(null);
    };
    const run = () => void load().catch(() => undefined);
    run();
    const t = setInterval(run, 15000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [id]);
  return req;
}

/** Answers the question and sends the browser back. */
export async function answerConnect(req: ConnectRequest, yes: boolean) {
  const back = ok<string>(await supabase.rpc('agent_answer', { req: req.id, yes }));
  set(null);
  if (yes) remember([...used(), agentOfClient(req.client).name]);
  if (isTauri()) await invoke('plugin:opener|open_url', { url: back });
  else window.open(back, '_blank', 'noopener');
}
