// Agents are users of their own (019_agent.sql, 021_agent_chatgpt.sql). They are no members of anything: the column `agent`
// of a group or a private page says which of them are there, one bit each.

export type Agent = { user_id: string; name: string; email: string; bit: number; icon: string; /** Since this version of the server */ schema: number };

export const AGENTS: Agent[] = [
  { user_id: 'c1a0de00-0000-4000-8000-000000000001', name: 'Claude', email: '', bit: 1, icon: 'claude', schema: 19 },
  { user_id: 'c1a0de00-0000-4000-8000-000000000002', name: 'ChatGPT', email: '', bit: 2, icon: 'chatgpt', schema: 21 }
];

export const agentOf = (id: string | null | undefined): Agent | undefined => AGENTS.find((a) => a.user_id === id);
export const agentsIn = (mask: number | null | undefined): Agent[] => AGENTS.filter((a) => ((mask ?? 0) & a.bit) !== 0);

/** Which agent is behind a connection */
export const agentOfClient = (client: string): Agent => AGENTS[client.startsWith('https://chatgpt.com/') ? 1 : 0];

/** SQL: which agents are on page p in workspace w? */
export const AGENTS_HERE = `CASE WHEN w.kind = 'team' THEN coalesce(w.agent, 0) ELSE coalesce(p.agent, 0) END`;
/** SQL: the IDs, for `IN (…)` */
export const AGENT_IDS = AGENTS.map((a) => `'${a.user_id}'`).join(', ');
/** SQL: name of the agent with this ID, or null */
export const agentNameSql = (column: string) => `CASE ${column} ${AGENTS.map((a) => `WHEN '${a.user_id}' THEN '${a.name}'`).join(' ')} END`;
