// Claude next to the people: adding it, and what it has changed.
import { useEffect, useState } from 'react';
import { AGENT_ID, agentHistory, agentInGroup, agentOnPage, undoAgent, useAgentReady, usesAgent, type AgentEdit } from '../lib/agent';
import { useRules } from '../lib/company';
import { ago, toast, useWatch } from './hooks';
import { initial, tone } from './people';

const failed = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return /fetch|network|load failed/i.test(m) ? 'Keine Verbindung. Dafür braucht es Internet.' : m;
};

/** Claude as a row in a list of people, with a switch for whoever decides. Nothing at all if it plays no role here. */
export function AgentRow({ ws, page, on, may, company, className = 'grp-p' }: { ws?: string; page?: string; on: boolean; may: boolean; company: boolean; className?: string }) {
  const ready = useAgentReady();
  const rules = useRules(company);
  const [busy, setBusy] = useState(false);
  if (!ready || (company && !rules?.agents) || (!on && (!may || (!company && !usesAgent())))) return null;
  const t = tone(AGENT_ID);
  const flip = async () => {
    setBusy(true);
    try {
      await (ws ? agentInGroup(ws, !on) : agentOnPage(page!, !on));
      toast(on ? 'Claude ist nicht mehr dabei.' : 'Claude ist dabei.');
    } catch (e) {
      toast(failed(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${className} agent-row`}>
      <span className="kav30" style={{ background: t.bg, color: t.fg }} aria-hidden="true">
        {initial('Claude')}
      </span>
      <span className="grp-n">
        Claude <span className="agent-tag">Agent</span>
      </span>
      {may ? <button type="button" className="k-sw" role="switch" aria-checked={on} aria-label="Claude dabei" aria-busy={busy} disabled={busy} onClick={flip} /> : <span className="set-h">dabei</span>}
    </div>
  );
}

/** What Claude changed on a page, for whom, and a way back. */
export function AgentLog({ page, userId, canEdit }: { page: { id: string; workspace_id: string }; userId: string; canEdit: boolean }) {
  const [list, setList] = useState<AgentEdit[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Something new from Claude while the list is open
  const [n] = useWatch<{ n: number }>('SELECT count(*) AS n FROM page_updates WHERE page_id = ? AND created_by = ?', [page.id, AGENT_ID]);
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
              im Auftrag von {e.person} · {ago(e.created_at)}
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
