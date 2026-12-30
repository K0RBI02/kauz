// Claude as a user (019_agent.sql). It is no member of anything, a mark on the group or the private page says that it is there.
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { fromBase64, saveUpdate } from './pages';
import { serverSchema } from './features';
import { supabase } from './sync';
import { refreshTasks } from './tasks';

export const AGENT_ID = 'c1a0de00-0000-4000-8000-000000000001';
export const AGENT = { user_id: AGENT_ID, name: 'Claude', email: '' };

/** SQL value: is Claude on page p in workspace w? */
export const AGENT_HERE = `CASE WHEN w.kind = 'team' THEN coalesce(w.agent, 0) ELSE coalesce(p.agent, 0) END`;

const ok = <T>(r: { data: unknown; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** What has to be entered in Claude. */
export const AGENT_URL = `${import.meta.env.VITE_SUPABASE_URL ?? ''}/functions/v1/mcp`;

export const agentReady = async () => (await serverSchema()) >= 19;
export function useAgentReady() {
  const [ready, set] = useState(false);
  useEffect(() => void agentReady().then(set), []);
  return ready;
}

export type AgentLink = { id: string; client: string; created_at: string; last_at: string };
// Remembered, so that Claude is only offered to people who use it
const USED = 'kauz.agent';
export async function agentLinks(): Promise<AgentLink[]> {
  const list = ok<AgentLink[]>(await supabase.rpc('agent_links'));
  if (list.length) localStorage.setItem(USED, '1');
  else localStorage.removeItem(USED);
  return list;
}
export const usesAgent = () => localStorage.getItem(USED) === '1';
export const cutAgentLink = async (link: string) => void ok(await supabase.rpc('agent_unlink', { link }));
export const linkName = (l: { client: string }) => (l.client.includes('claude-code') ? 'Claude Code' : 'Claude');

export const agentInGroup = async (ws: string, on: boolean) => void ok(await supabase.rpc('agent_group', { ws, on_: on }));
export const agentOnPage = async (pid: string, on: boolean) => void ok(await supabase.rpc('agent_page', { pid, on_: on }));

// ── What Claude did ───────────────────────────────────────────────────────

export type AgentEdit = { id: string; person: string; summary: string; undo: string | null; undone_at: string | null; created_at: string };
export const agentHistory = async (pid: string) => ok<AgentEdit[]>(await supabase.rpc('agent_history', { pid }));

/** Takes a change back, as a change of one's own. What others have written since stays. */
export async function undoAgent(edit: AgentEdit, page: { id: string; workspace_id: string }, userId: string) {
  await saveUpdate(page.id, page.workspace_id, userId, fromBase64(edit.undo!));
  await refreshTasks(page.id, page.workspace_id, userId);
  ok(await supabase.rpc('agent_undone', { edit: edit.id }));
}

// ── Connecting ────────────────────────────────────────────────────────────

export type ConnectRequest = { id: string; name: string; host: string };
let waiting: string | null = null;
const listeners = new Set<() => void>();
const set = (id: string | null) => {
  waiting = id;
  listeners.forEach((f) => f());
};

/** kauz://connect/<id>: Claude wants to be connected. The question waits in the inbox, also until somebody is signed in. */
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
      if (r) setReq({ id, name: linkName(r), host: new URL(r.redirect).host });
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
  if (yes) localStorage.setItem(USED, '1');
  if (isTauri()) await invoke('plugin:opener|open_url', { url: back });
  else window.open(back, '_blank', 'noopener');
}
