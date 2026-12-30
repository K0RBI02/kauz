// Agents next to the people: adding them.
import { useState } from 'react';
import { agentInGroup, agentOnPage, useServer, usesAgent } from '../lib/agent';
import { AGENTS, agentsIn, type Agent } from '../lib/agents';
import { useRules } from '../lib/company';
import { toast } from './hooks';
import { initial, tone } from './people';

const failed = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return /fetch|network|load failed/i.test(m) ? 'Keine Verbindung. Dafür braucht es Internet.' : m;
};

type RowProps = { ws?: string; page?: string; /** Who is there, see agents.ts */ here: number | null | undefined; may: boolean; company: boolean; className?: string };

/** The agents as rows in a list of people, with a switch for whoever decides. Nothing at all if they play no role here. */
export function AgentRows({ company, ...props }: RowProps) {
  const server = useServer();
  const rules = useRules(company);
  if (company && !rules?.agents) return null;
  const there = agentsIn(props.here);
  const list = AGENTS.filter((a) => server >= a.schema && (there.includes(a) || (props.may && (company || usesAgent(a)))));
  return (
    <>
      {list.map((a) => (
        <AgentRow key={a.user_id} agent={a} on={there.includes(a)} {...props} />
      ))}
    </>
  );
}

function AgentRow({ agent, ws, page, on, may, className = 'grp-p' }: Omit<RowProps, 'here' | 'company'> & { agent: Agent; on: boolean }) {
  const [busy, setBusy] = useState(false);
  const t = tone(agent.user_id);
  const flip = async () => {
    setBusy(true);
    try {
      await (ws ? agentInGroup(agent, ws, !on) : agentOnPage(agent, page!, !on));
      toast(`${agent.name} ist ${on ? 'nicht mehr ' : ''}dabei.`);
    } catch (e) {
      toast(failed(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${className} agent-row`}>
      <span className="kav30" style={{ background: t.bg, color: t.fg }} aria-hidden="true">
        {initial(agent.name)}
      </span>
      <span className="grp-n">
        {agent.name} <span className="agent-tag">Agent</span>
      </span>
      {may ? <button type="button" className="k-sw" role="switch" aria-checked={on} aria-label={`${agent.name} dabei`} aria-busy={busy} disabled={busy} onClick={flip} /> : <span className="set-h">dabei</span>}
    </div>
  );
}
