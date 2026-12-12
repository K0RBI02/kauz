import { useMemo, useState } from 'react';
import { useWatch } from './hooks';
import { initial, tone } from './people';

/**
 * Wer kann bei einem Protokoll „dabei“ sein? Alle Personen, die man in Kauz kennt (aus den
 * eigenen Arbeitsbereichen und aus geteilten Seiten), dazu Gäste ohne Konto, die einfach mit
 * Namen eingetragen werden. Gäste werden als „gast:<Name>“ gespeichert.
 */
export type Person = { user_id: string; name: string; email: string };

export const isGuest = (id: string) => id.startsWith('gast:');

export function useKnownPeople(userId: string): Person[] {
  return useWatch<Person>(
    `SELECT user_id, max(name) AS name, max(email) AS email FROM (
       SELECT m.user_id, m.name, m.email FROM workspace_members m
         WHERE m.workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = ?)
       UNION ALL SELECT pm.user_id, pm.name, pm.email FROM page_members pm
     ) GROUP BY user_id`,
    [userId]
  );
}

export function personName(id: string, people: Person[], meId: string, short = true) {
  if (id === meId) return 'Du';
  if (isGuest(id)) return id.slice(5);
  const p = people.find((x) => x.user_id === id);
  const n = p?.name || p?.email || 'Jemand';
  return short ? n.split(/\s/)[0] : n;
}

/** Suchfeld mit Treffern; Enter oder „als Gast“ fügt einen frei eingegebenen Namen hinzu. */
export function PeoplePicker({
  people,
  taken,
  meId,
  onPick,
  phone
}: {
  people: Person[];
  taken: string[];
  meId: string;
  onPick: (id: string) => void;
  phone?: boolean;
}) {
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people
      .filter((p) => !taken.includes(p.user_id))
      .filter((p) => !t || (p.name || '').toLowerCase().includes(t) || (p.email || '').toLowerCase().includes(t))
      .sort((a, b) => (a.user_id === meId ? -1 : b.user_id === meId ? 1 : (a.name || a.email).localeCompare(b.name || b.email, 'de')))
      .slice(0, 8);
  }, [q, people, taken, meId]);
  const guest = q.trim();
  const guestId = `gast:${guest}`;
  const canGuest = guest.length > 0 && !taken.includes(guestId) && !hits.some((h) => (h.name || '').toLowerCase() === guest.toLowerCase());
  const pick = (id: string) => {
    onPick(id);
    setQ('');
  };
  return (
    <div className={phone ? 'pp-pick pp-phone' : 'pp-pick'}>
      <input
        className="pp-q"
        autoFocus={!phone}
        value={q}
        placeholder="Name oder E-Mail"
        aria-label="Person suchen oder Namen eingeben"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (hits[0] && guest) pick(hits[0].user_id);
          else if (canGuest) pick(guestId);
        }}
      />
      <div className="pp-list" role="listbox" aria-label="Personen">
        {hits.map((p) => {
          const t = tone(p.user_id, meId);
          return (
            <button key={p.user_id} className="pp-row" role="option" aria-selected="false" onClick={() => pick(p.user_id)}>
              <span className="pp-av" style={{ background: t.bg, color: t.fg }}>
                {initial(p.name || p.email)}
              </span>
              <span className="pp-n">
                <span>{p.user_id === meId ? `${p.name || p.email} (du)` : p.name || p.email}</span>
                {p.name && p.email && <span className="pp-e">{p.email}</span>}
              </span>
            </button>
          );
        })}
        {canGuest && (
          <button className="pp-row" role="option" aria-selected="false" onClick={() => pick(guestId)}>
            <span className="pp-av pp-guest">+</span>
            <span className="pp-n">
              <span>„{guest}“ hinzufügen</span>
              <span className="pp-e">als Gast ohne Konto</span>
            </span>
          </button>
        )}
        {!hits.length && !canGuest && <p className="pp-empty">{guest ? 'Schon dabei.' : 'Namen eintippen, um jemanden ohne Konto einzutragen.'}</p>}
      </div>
    </div>
  );
}
