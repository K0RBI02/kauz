import { initial } from './people';
import { useState } from 'react';
import { createShare, deleteShare, expiryFor, renewShare, updateShare } from '../lib/pages';
import { getCfg, SHARE_BASE } from './cfg';
import { ago, toast, useWatch } from './hooks';
import { IcLink } from './icons';

type Share = { id: string; exp: string | null; created_at: string };
type Member = { user_id: string; name: string; email: string; role: string };

const ROLE: Record<string, string> = { owner: 'verwaltet', editor: 'bearbeitet', viewer: 'liest' };

/** Ablaufdatum für die Anzeige: Der Link gilt bis 0:00, also bis einschließlich zum Vortag. */
function lastDay(exp: string) {
  return new Date(Date.parse(exp) - 1).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function SharePanel({ pageId, userId, canEdit, onClose }: { pageId: string; userId: string; canEdit: boolean; onClose: () => void }) {
  const [share] = useWatch<Share>('SELECT id, exp, created_at FROM shares WHERE page_id = ? ORDER BY created_at DESC LIMIT 1', [pageId]);
  const members = useWatch<Member>(
    `SELECT m.user_id, m.name, m.email, m.role FROM workspace_members m
     JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = ? ORDER BY m.role, m.name`,
    [pageId]
  );
  const [busy, setBusy] = useState(false);
  const [renewArmed, setRenewArmed] = useState(false);
  const link = share ? SHARE_BASE + share.id : '';

  const mode = !share ? null : share.exp === null ? 'never' : 'date';
  const daysLeft = share?.exp ? Math.round((Date.parse(share.exp) - Date.now()) / 864e5) : null;

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="side" aria-label="Teilen">
      <div className="side-head">
        <h2 className="serif" style={{ fontSize: 24 }}>
          Teilen
        </h2>
        <button className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>

      <section>
        <h3>Wer die Seite sieht</h3>
        {members.length <= 1 ? (
          <p className="hint">Nur du. Leg die Seite in einen Teamordner, damit dein Team sie sieht.</p>
        ) : (
          members.map((m) => (
            <div key={m.user_id} className="person">
              <span className="avatar small">{initial(m.name || m.email || '?')}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                {m.name || m.email} {m.user_id === userId && <span className="hint">(du)</span>}
              </span>
              <span className="hint">{ROLE[m.role] ?? m.role}</span>
            </div>
          ))
        )}
      </section>

      <section>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h3 style={{ margin: 0 }}>Öffentlicher Link</h3>
          <button
            className="switch"
            role="switch"
            aria-checked={!!share}
            disabled={!canEdit || busy}
            aria-label="Öffentlichen Link an oder aus"
            onClick={() =>
              run(async () => {
                if (share) {
                  await deleteShare(share.id);
                  toast('Link abgeschaltet. Die alte Adresse funktioniert nicht mehr.');
                } else {
                  const d = getCfg().linkDays;
                  await createShare(pageId, userId, expiryFor(d ? { days: d } : 'never'));
                }
              })
            }
          />
        </div>
        <p className="hint">Nur lesen, ohne Konto. Kommentieren und Bearbeiten geht nur für Mitglieder in der App.</p>

        {share && (
          <>
            <div className="linkbox">
              <IcLink />
              <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link" />
              <button
                className="btn fill"
                style={{ height: 30 }}
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  toast('Link kopiert.');
                }}
              >
                Kopieren
              </button>
            </div>

            {canEdit && (
              <>
                <h3>Gültig</h3>
                <div className="pills" role="radiogroup" aria-label="Gültigkeit">
                  {([7, 30] as const).map((d) => (
                    <button
                      key={d}
                      role="radio"
                      aria-checked={false}
                      className="pill-btn"
                      onClick={() => updateShare(share.id, { exp: expiryFor({ days: d }) })}
                    >
                      {d} Tage
                    </button>
                  ))}
                  <label className="pill-btn" style={{ position: 'relative' }}>
                    Datum
                    <input
                      type="date"
                      min={new Date().toISOString().slice(0, 10)}
                      onChange={(e) => e.target.value && updateShare(share.id, { exp: expiryFor({ date: e.target.value }) })}
                      style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                      aria-label="Bis Datum"
                    />
                  </label>
                  <button role="radio" aria-checked={mode === 'never'} className="pill-btn" onClick={() => updateShare(share.id, { exp: null })}>
                    Unbegrenzt
                  </button>
                </div>
              </>
            )}
            <p className="hint" style={{ marginTop: 8 }}>
              {share.exp
                ? daysLeft !== null && daysLeft <= 0
                  ? 'Abgelaufen. Wähle eine neue Gültigkeit oder schalte den Link ab.'
                  : `Gilt bis einschließlich ${lastDay(share.exp)}.`
                : 'Gilt unbegrenzt, bis du ihn abschaltest.'}{' '}
              Erstellt {ago(share.created_at)}.
            </p>

            {canEdit && (
              <button
                className={`btn danger${renewArmed ? ' armed' : ''}`}
                style={{ marginTop: 8 }}
                disabled={busy}
                onClick={() => {
                  if (!renewArmed) {
                    setRenewArmed(true);
                    setTimeout(() => setRenewArmed(false), 4000);
                    return;
                  }
                  setRenewArmed(false);
                  run(async () => {
                    await renewShare(share.id, userId);
                    toast('Neuer Link erstellt. Der alte funktioniert nicht mehr.');
                  });
                }}
              >
                {renewArmed ? 'Alter Link hört auf zu gehen – erneuern?' : 'Link erneuern'}
              </button>
            )}
          </>
        )}
      </section>
    </aside>
  );
}
