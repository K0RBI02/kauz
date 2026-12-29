import { useEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { toast, useWatch } from './hooks';
import { isMail, shareByMail } from './invite';
import { initial, tone } from './people';

/**
 * Wer kann bei einem Protokoll „dabei“ sein? Alle Personen, die man in Kauz kennt (aus den
 * eigenen Arbeitsbereichen und aus geteilten Seiten), dazu Gäste ohne Konto, die einfach mit
 * Namen eingetragen werden. Gäste werden als „gast:<Name>“ gespeichert, per E-Mail Eingeladene als
 * „mail:<Adresse>“, bis ihr Konto da ist.
 */
export type Person = { user_id: string; name: string; email: string };

export const isGuest = (id: string) => id.startsWith('gast:');
export const isInvited = (id: string) => id.startsWith('mail:');

/** Puts the account in place of the address once it is known. */
export function withAccounts(ids: string[], people: Person[]): string[] {
  const account = (id: string) => (isInvited(id) && people.find((p) => p.email?.toLowerCase() === id.slice(5))?.user_id) || id;
  return [...new Set(ids.map(account))];
}

/** Who takes part, stored in the minutes themselves. */
export function useAttendees(o: {
  ydoc: Y.Doc | null;
  pageId: string;
  ownerId: string;
  meId: string;
  /** Everybody who can be found, and those who can open the page already */
  people: Person[];
  access: Person[];
  readOnly: boolean;
  mayShare: boolean;
}) {
  const { ydoc, ownerId } = o;
  const [stored, setStored] = useState<string[]>([]);
  useEffect(() => {
    if (!ydoc) return;
    const meta = ydoc.getMap<string[]>('meta');
    const read = () => setStored((meta.get('people') as string[] | undefined) ?? [ownerId]);
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [ydoc, ownerId]);
  const latest = useRef(o);
  latest.current = o;
  const save = (change: (ids: string[]) => string[]) => {
    const { ydoc, ownerId, people } = latest.current;
    const meta = ydoc?.getMap<string[]>('meta');
    meta?.set('people', withAccounts(change((meta.get('people') as string[] | undefined) ?? [ownerId]), people));
  };
  const ids = withAccounts(stored, o.people);
  const found = ids.join() !== stored.join();
  useEffect(() => {
    if (found && !o.readOnly) save((x) => x);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, o.readOnly]);

  const share = async (mail: string, label?: string) => {
    try {
      return await shareByMail(o.pageId, mail, label);
    } catch (e) {
      toast(`Einladen geht gerade nicht: ${(e as Error).message}`);
    }
  };
  return {
    ids,
    remove: (id: string) => save((x) => x.filter((y) => y !== id)),
    add: (id: string) => {
      save((x) => [...x, id]);
      const p = o.people.find((x) => x.user_id === id);
      if (!p?.email || !o.mayShare || id === o.meId || o.access.some((x) => x.user_id === id)) return;
      const name = (p.name || p.email).split(/\s/)[0];
      toast(`${name} kann das Protokoll noch nicht öffnen.`, { label: 'Freigeben', run: () => void share(p.email, name) });
    },
    invite: o.mayShare
      ? async (mail: string) => {
          const r = await share(mail);
          if (r) save((x) => [...x, r === 'self' ? o.meId : `mail:${mail.toLowerCase()}`]);
        }
      : undefined
  };
}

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
  if (isInvited(id)) return short ? id.slice(5).split('@')[0] : id.slice(5);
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
  onInvite,
  phone
}: {
  people: Person[];
  taken: string[];
  meId: string;
  onPick: (id: string) => void;
  /** Missing if the page is not mine to share */
  onInvite?: (mail: string) => void;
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
  const mail = isMail(guest) && !hits.some((h) => h.email?.toLowerCase() === guest.toLowerCase());
  const canInvite = mail && !!onInvite && !taken.includes(`mail:${guest.toLowerCase()}`);
  const canGuest = guest.length > 0 && !(mail && onInvite) && !taken.includes(guestId) && !hits.some((h) => (h.name || '').toLowerCase() === guest.toLowerCase());
  const pick = (id: string) => {
    onPick(id);
    setQ('');
  };
  const invite = () => {
    onInvite?.(guest);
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
          else if (canInvite) invite();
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
        {canInvite && (
          <button className="pp-row" role="option" aria-selected="false" onClick={invite}>
            <span className="pp-av pp-guest">@</span>
            <span className="pp-n">
              <span>{guest} einladen</span>
              <span className="pp-e">kann mitschreiben</span>
            </span>
          </button>
        )}
        {canGuest && (
          <button className="pp-row" role="option" aria-selected="false" onClick={() => pick(guestId)}>
            <span className="pp-av pp-guest">+</span>
            <span className="pp-n">
              <span>„{guest}“ hinzufügen</span>
              <span className="pp-e">als Gast ohne Konto</span>
            </span>
          </button>
        )}
        {!hits.length && !canInvite && !canGuest && <p className="pp-empty">{guest ? 'Schon dabei.' : 'Namen eintippen, um jemanden ohne Konto einzutragen.'}</p>}
      </div>
    </div>
  );
}
