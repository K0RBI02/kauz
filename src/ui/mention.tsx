import { initial, tone } from './people';
import { isGuest } from './protoPeople';

/** Eine Person, die sich mit „@“ erwähnen oder zuweisen lässt. */
export type MentionPerson = { user_id: string; name: string; email: string };

/** „@alle“ erreicht alle Beteiligten. */
export const ALL_ID = 'alle';
export const ALL_PERSON: MentionPerson = { user_id: ALL_ID, name: 'alle', email: '' };

/** Kurzname, wie er nach dem „@“ im Text steht. */
export const mentionName = (p: MentionPerson) => (p.name || p.email).split(/\s/)[0];

/** Vorschläge zu „@query“ – überall gleich (Kommentare, Dokument, Protokoll). */
export function mentionOptions(people: MentionPerson[], me: string, query: string, max = 6): MentionPerson[] {
  const q = query.toLowerCase();
  const all = [...people.filter((p) => p.user_id !== me), ALL_PERSON];
  return all.filter((p) => (p.name || p.email).toLowerCase().startsWith(q) || (!!p.email && p.email.toLowerCase().startsWith(q))).slice(0, max);
}

/** „@Name “ am Ende des bisher Getippten. */
export const TYPED_MENTION = /(?:^|\s)@([\p{L}\d._-]{2,})\s$/u;

/** Person zu einem fertig getippten „@text“ (für Eingaberegeln); „all“ zählt als „alle“. */
export function findMention(people: MentionPerson[], query: string): MentionPerson | undefined {
  const q = query.toLowerCase();
  if (q === 'alle' || q === 'all') return ALL_PERSON;
  return (
    people.find((x) => mentionName(x).toLowerCase() === q) ??
    people.find((x) => (x.name || '').toLowerCase().startsWith(q) || x.email.toLowerCase().split('@')[0].startsWith(q))
  );
}

/** Is this person mentioned in the text, or everyone? Not in SQL, because lower() there only knows A to Z. */
export function isMentioned(text: string, name: string): boolean {
  const names = [name.split(/\s/)[0], ALL_ID, 'all'].filter(Boolean).map((n) => n.normalize('NFC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\d])@(?:${names.join('|')})(?!-?[\\p{L}\\d])`, 'iu').test(text.normalize('NFC'));
}

/** Die Auswahlliste selbst – eine Optik für alle Stellen. */
export function MentionList({
  options,
  active,
  me,
  onPick,
  className = 'kment',
  style
}: {
  options: MentionPerson[];
  active: number;
  me: string;
  onPick: (p: MentionPerson) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div role="listbox" aria-label="Erwähnen" className={className} style={style}>
      {options.map((p, k) => {
        const t = p.user_id === ALL_ID ? { bg: '#E0DFDA', fg: '#3F3C39' } : tone(p.user_id, me);
        return (
          <button
            key={p.user_id}
            role="option"
            aria-selected={k === active}
            className="ki"
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(p);
            }}
            style={{ background: k === active ? '#E7E7E3' : undefined }}
          >
            <span className="kchk-av" style={{ background: t.bg, color: t.fg }}>
              {p.user_id === ALL_ID ? '@' : initial(p.name || p.email)}
            </span>
            {p.user_id === ALL_ID ? 'alle' : mentionName(p)}
            {isGuest(p.user_id) && <span style={{ marginLeft: 'auto', fontSize: 11, color: '#716D67' }}>Gast</span>}
          </button>
        );
      })}
    </div>
  );
}
