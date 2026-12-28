import { useMemo, useState } from 'react';
import { dismiss, reason, REJECTS_SQL, rescuePage, type Reject } from '../lib/rejects';
import { go, href, toast, useWatch } from './hooks';
import type { Ctx } from './platform';

const WHAT: Record<string, string> = {
  pages: 'Titel, Ordner oder Frist',
  tasks: 'Eine Aufgabe',
  comments: 'Ein Kommentar',
  shares: 'Ein öffentlicher Link',
  folders: 'Ein Ordner',
  workspaces: 'Eine Einstellung des Bereichs',
  workspace_members: 'Eine Änderung an den Mitgliedern',
  page_members: 'Eine Freigabe'
};

/** One card per page as long as there are changes the server refused. Stays until someone decides. */
export function Rejects({ ctx }: { ctx: Ctx }) {
  const rows = useWatch<Reject>(REJECTS_SQL, []);
  const [busy, setBusy] = useState(false);
  const group = useMemo(() => {
    if (!rows.length) return null;
    const pageId = rows[0].page_id;
    return { pageId, rows: rows.filter((r) => r.page_id === pageId), more: new Set(rows.map((r) => r.page_id)).size - 1 };
  }, [rows]);
  if (!group) return null;

  const text = group.rows.find((r) => r.tbl === 'page_updates');
  const title = group.rows.find((r) => r.title)?.title;
  const body = (r: Reject) => {
    try {
      const d = JSON.parse(r.data ?? '{}') as { body?: string; text?: string };
      return d.body ?? d.text ?? '';
    } catch {
      return '';
    }
  };
  // Every change of the text also touches the page row, so only mention that if there is nothing else
  const others = group.rows.filter((r) => r.tbl !== 'page_updates' && !(text && r.tbl === 'pages'));

  return (
    <div className="krej" role="alert">
      <p className="krej-h">
        {text ? 'Dein Text' : 'Eine Änderung'}
        {title ? ` in „${title}“` : ''} wurde nicht gespeichert
      </p>
      <p className="krej-t">{reason(text ?? group.rows[0])}</p>
      {others.slice(0, 3).map((r) => (
        <p key={r.id} className="krej-t">
          {WHAT[r.tbl] ?? 'Eine Änderung'}
          {body(r) ? `: „${body(r).slice(0, 200)}“` : ''}
        </p>
      ))}
      <div className="krej-b">
        {group.more > 0 && <span className="krej-n">und {group.more === 1 ? 'eine weitere Seite' : `${group.more} weitere Seiten`}</span>}
        <button className="kb kparts-no" disabled={busy} onClick={() => dismiss(group.pageId)}>
          {text ? 'Verwerfen' : 'Verstanden'}
        </button>
        {text && group.pageId && (
          <button
            className="kb kparts-ok"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const p = await rescuePage(group.pageId!, ctx);
                go(href.page(p.kind, p.id));
                toast('Gesichert. Die Kopie liegt in deinem persönlichen Bereich.');
              } catch (e) {
                console.error('Sichern fehlgeschlagen', e);
                toast('Das Sichern hat nicht geklappt. Versuch es noch einmal.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Als eigene Seite sichern
          </button>
        )}
      </div>
    </div>
  );
}
