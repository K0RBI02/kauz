import { initial, tone } from './people';
import type { Online } from '../lib/presence';
import { useWatch } from './hooks';
import { useDocPeers } from '../editor/live';

/** IDs der Teams, in denen ich Mitglied bin (für die Präsenz-Kanäle). */
export function useTeamIds(userId: string): string[] {
  const rows = useWatch<{ id: string }>(
    "SELECT w.id AS id FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id WHERE m.user_id = ? AND w.kind = 'team'",
    [userId]
  );
  return rows.map((r) => r.id);
}

/** Kleine überlappende Kürzel-Reihe für Personen, die gerade online sind. */
export function PresenceFaces({ people, label, compact }: { people: Online[]; label: string; compact?: boolean }) {
  if (!people.length) return null;
  const top = people.slice(0, 3);
  const more = people.length - top.length;
  return (
    <span className="kpres" title={`${label}: ${people.map((p) => p.name).join(', ')}`} aria-label={`${label}: ${people.map((p) => p.name).join(', ')}`}>
      <span className="kpres-dot" aria-hidden="true" />
      <span style={{ display: 'flex' }}>
        {top.map((p, i) => {
          const t = tone(p.id);
          return (
            <span
              key={p.id}
              className="kav20"
              style={{ width: 24, height: 24, fontSize: 11, marginLeft: i ? -5 : 0, background: t.bg, color: t.fg, boxShadow: '0 0 0 2px #F2F3F1', position: 'relative', zIndex: 3 - i }}
            >
              {initial(p.name)}
            </span>
          );
        })}
        {more > 0 && (
          <span className="kav20" style={{ height: 24, fontSize: 11, marginLeft: -5, padding: '0 6px', minWidth: 24, background: '#D7D5CF', color: '#3F3C39', boxShadow: '0 0 0 2px #F2F3F1' }}>
            +{more}
          </span>
        )}
      </span>
      {!compact && label}
    </span>
  );
}


/** Wer hat dieses Dokument gerade offen (aus den Cursor-Daten der Live-Verbindung)? */
export function DocPeers({ pageId }: { pageId: string }) {
  return <PresenceFaces people={useDocPeers(pageId)} label="Gerade im Dokument" compact />;
}
