// Companies (015_companies.sql, 016_company_guests.sql). Everything here needs a connection, the server checks who may do what.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from './sync';

const ok = <T>(r: { data: unknown; error: { message: string; hint?: string | null } | null }) => {
  if (r.error) throw Object.assign(new Error(r.error.message), { hint: r.error.hint });
  return r.data as T;
};

/** The administration has to confirm with its authenticator app (again). */
export const needsFactor = (e: unknown) => (e as { hint?: string } | null)?.hint === 'second_factor';

/** Does the server know companies? Asked before signing in, when servers before 016 give no answer: don't remember that. */
export const hasCompanies = () =>
  Promise.resolve(supabase.rpc('kauz_schema')).then(
    ({ data, error }) => !error && Number(data) >= 16,
    () => false
  );

// ── Invitation ────────────────────────────────────────────────────────────

const JOIN = 'kauz.join';
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** The secret of an invitation: from kauz://join/<secret>, also with text around it. */
export function readJoin(input: string): string | null {
  return /kauz:\/\/\/?join\/([0-9a-f]{64})(?![0-9a-f])/i.exec(input)?.[1].toLowerCase() ?? null;
}
export const joinLink = (token: string) => `kauz://join/${token}`;

/** Remembers the invitation until somebody has signed in. */
export function openJoinLink(input: string): boolean {
  const token = readJoin(input);
  if (!token) return false;
  localStorage.setItem(JOIN, token);
  changed();
  return true;
}
export function forgetJoin() {
  localStorage.removeItem(JOIN);
  changed();
}
export const useJoin = () =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => localStorage.getItem(JOIN)
  );

export async function inviteInfo(token: string): Promise<{ name: string; external: boolean } | null> {
  return ok<{ name: string; external: boolean }[]>(await supabase.rpc('company_invite_info', { token }))[0] ?? null;
}
export const joinCompany = async (token: string) => ok<string>(await supabase.rpc('company_join', { token }));

// ── Own company ───────────────────────────────────────────────────────────

export type MyCompany = { id: string; name: string; admin: boolean; public_links: boolean; agents: boolean; factor_ok: boolean };
/** The company this account belongs to, not those where it is a guest. */
export async function myCompany(): Promise<MyCompany | null> {
  return ok<MyCompany[]>(await supabase.rpc('my_company'))[0] ?? null;
}

/** Founds the company named while registering. Safe to repeat. */
export async function foundCompany(name: string) {
  if (!(await myCompany())) ok(await supabase.rpc('company_create', { name }));
  await dropCompanyWish();
}
/** The name waits in the account, because the email may be confirmed on another device. */
export async function dropCompanyWish() {
  const { error } = await supabase.auth.updateUser({ data: { company: null } });
  if (error) throw error;
}

// Rules of the own company, kept for the time without a connection
const RULES = 'kauz.company';
type Rules = Pick<MyCompany, 'id' | 'public_links' | 'agents'>;
const readRules = (): Rules | null => {
  try {
    return JSON.parse(localStorage.getItem(RULES) ?? 'null');
  } catch {
    return null;
  }
};
/** Pass whether it matters right now: it asks the server every time that turns true. */
export function useRules(active: boolean): Rules | null {
  const [rules, setRules] = useState(readRules);
  useEffect(() => {
    if (!active) return;
    myCompany().then(
      (c) => {
        const r = c && { id: c.id, public_links: c.public_links, agents: c.agents };
        localStorage.setItem(RULES, JSON.stringify(r));
        setRules(r);
      },
      () => undefined
    );
  }, [active]);
  return rules;
}

export type Colleague = { user_id: string; name: string; email: string; external: boolean };
/** Colleagues for sharing and for groups. Guests only get those they have to do with. */
export function useColleagues(active: boolean): Colleague[] {
  const [list, setList] = useState<Colleague[]>([]);
  useEffect(() => {
    if (!active) return;
    Promise.resolve(supabase.rpc('company_people')).then(
      ({ data, error }) => !error && setList((data as Colleague[]) ?? []),
      () => undefined
    );
  }, [active]);
  return list;
}

export type GroupEvent = { action: string; actor: string; person: string; detail: string; created_at: string };
export const groupLog = async (ws: string) => ok<GroupEvent[]>(await supabase.rpc('group_log', { ws }));

// The entrance chosen when signing in, for this start of the app only
const ENTRANCE = 'kauz.admin';
export const chooseAdmin = (on: boolean) => (on ? sessionStorage.setItem(ENTRANCE, '1') : sessionStorage.removeItem(ENTRANCE));
export const adminChosen = () => sessionStorage.getItem(ENTRANCE) === '1';

// ── Administration ────────────────────────────────────────────────────────

export type Person = { id: string; name: string; email: string; admin: boolean; external: boolean; blocked_at: string | null };
export type OpenInvite = { id: string; email: string; external: boolean; groups: string[]; expires_at: string };
export type GroupFolder = { id: string; name: string; system: boolean; pages: number };
export type Group = { id: string; name: string; members: { id: string; lead: boolean }[]; folders: GroupFolder[] };
export type LogRow = { action: string; group_id: string | null; actor_id: string | null; person_id: string | null; detail: string; created_at: string };
export type Overview = {
  company: { id: string; name: string; public_links: boolean; agents: boolean };
  people: Person[];
  invites: OpenInvite[];
  groups: Group[];
  log: LogRow[];
};

/** Deletes accounts that were blocked 30 days ago. The server does it every night as well, if it can. */
export const sweep = async () => void (await supabase.rpc('company_sweep'));

export const overview = async () => ok<Overview>(await supabase.rpc('company_overview'));

const call =
  <A extends Record<string, unknown>, R = void>(fn: string) =>
  async (args: A) =>
    ok<R>(await supabase.rpc(fn, args));

export const invitePerson = call<{ mail: string; external: boolean; groups: string[] }, string>('company_invite');
export const cancelCompanyInvite = call<{ inv: string }>('company_invite_cancel');
export const setAdmin = call<{ person: string; on_: boolean }>('company_admin_set');
export const setBlocked = call<{ person: string; on_: boolean }>('company_block');
/** Ends being a guest. The account itself stays. */
export const removeGuest = call<{ person: string }>('company_guest_remove');
export const setCompany = call<{ name?: string; public_links?: boolean; agents?: boolean }>('company_set');
export const createGroup = call<{ name: string; leads: string[]; folders: string[] }, string>('group_create');
export const renameGroup = call<{ ws: string; name: string }>('group_rename');
export const deleteGroup = call<{ ws: string; target: string | null }, number>('group_delete');
export const addToGroup = call<{ ws: string; person: string }>('group_add');
export const removeFromGroup = call<{ ws: string; person: string }>('group_remove');
export const setLead = call<{ ws: string; person: string; on_: boolean }>('group_lead');
export const addSystemFolder = call<{ ws: string; name: string }, string>('system_folder_add');
export const renameGroupFolder = call<{ fid: string; name: string }>('group_folder_rename');
export const deleteGroupFolder = call<{ fid: string }, number>('group_folder_delete');
