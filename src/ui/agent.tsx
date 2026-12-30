// Agents next to the people: adding them, and what they have changed.
import { useEffect, useState } from 'react';
import { agentHistory, agentInGroup, agentOnPage, undoAgent, useServer, usesAgent, type AgentEdit } from '../lib/agent';
import { agentOf, AGENT_IDS, AGENTS, agentsIn, type Agent } from '../lib/agents';
import { useRules } from '../lib/company';
import { ago, toast, useWatch } from './hooks';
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

/** What agents changed on a page, for whom, and a way back. */
export function AgentLog({ page, userId, canEdit }: { page: { id: string; workspace_id: string }; userId: string; canEdit: boolean }) {
  const [list, setList] = useState<AgentEdit[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Something new from them while the list is open
  const [n] = useWatch<{ n: number }>(`SELECT count(*) AS n FROM page_updates WHERE page_id = ? AND created_by IN (${AGENT_IDS})`, [page.id]);
  const load = () => agentHistory(page.id).then(setList, (e) => setError(failed(e)));
  useEffect(() => void load(), [page.id, n?.n]);
  if (error) return <p className="set-h">{error}</p>;
  if (!list) return <p className="set-h">Lädt …</p>;
  const undo = async (e: AgentEdit) => {
    setBusy(true);
    try {
      await undoAgent(e, page, userId);
      toast('Zurückgenommen.');
      await load();
    } catch (err) {
      toast(failed(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="agent-log">
      {list.map((e) => (
        <div key={e.id} className="agent-e">
          <span className="agent-et">
            <span>{e.summary || 'Seite bearbeitet'}</span>
            <span className="set-h">
              {(agentOf(e.agent) ?? AGENTS[0]).name} im Auftrag von {e.person} · {ago(e.created_at)}
            </span>
          </span>
          {e.undone_at ? (
            <span className="set-h">zurückgenommen</span>
          ) : (
            canEdit &&
            e.undo && (
              <button className="kb st-sbtn" disabled={busy} onClick={() => undo(e)}>
                Zurücknehmen
              </button>
            )
          )}
        </div>
      ))}
    </div>
  );
}
