import { findMention, mentionName, type MentionPerson } from '../ui/mention';

export type SpokenLine = { kind: 'note' | 'decision' | 'task'; assignee: string | null; text: string };

/** How a name sounds, roughly: "Corby" and "Korbi" are the same. */
const sound = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ck|c(?!h)/g, 'k')
    .replace(/ph|v/g, 'f')
    .replace(/th|dt/g, 't')
    .replace(/[yj]/g, 'i')
    .replace(/z|ß/g, 's')
    .replace(/(.)\1+/g, '$1');

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The person whose name was heard. Speech recognition does not know the names, so it only has to be close and clear. */
export function heardPerson<P extends MentionPerson>(people: P[], word: string): P | MentionPerson | undefined {
  const exact = people.find((p) => mentionName(p).toLowerCase() === word.toLowerCase());
  if (exact || /^alle?$/i.test(word)) return exact ?? findMention([], word);
  const heard = sound(word);
  const near = people
    .map((p) => ({ p, name: sound(mentionName(p)) }))
    .map(({ p, name }) => ({ p, d: distance(heard, name), max: name.length <= 3 ? 0 : name.length <= 6 ? 1 : 2 }))
    .filter((x) => x.d <= x.max)
    .sort((a, b) => a.d - b.d);
  return near.length && (near.length === 1 || near[0].d < near[1].d) ? near[0].p : undefined;
}

const DECISION = /^(?:!|(?:ausrufezeichen|beschluss)(?![\p{L}\d-])(?!\s+(?:vom|von|aus)\s))[\s:,.!–-]*/iu;
const TASK = /^(?:\[\s?\]|(?:aufgabe|to-?\s?do)(?![\p{L}\d-])(?!\s+(?:vom|von|aus)\s))[\s:,.–-]*/iu;
const AT = /^(?:@\s?|[aä]t\s+)([\p{L}\d-]+)[\s:,.]*/iu;
const FOR = /^(?:für|an)\s+@?\s?([\p{L}\d-]+)[\s:,.]*/iu;

const big = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What a spoken sentence becomes in the minutes: "Beschluss …", "Aufgabe für Anna …", "@Anna …" work like the signs when typing. */
export function readSpoken(sentence: string, people: MentionPerson[]): SpokenLine {
  let text = sentence.trim();
  if (DECISION.test(text)) return { kind: 'decision', assignee: null, text: big(text.replace(DECISION, '')) };

  const isTask = TASK.test(text);
  if (isTask) text = text.replace(TASK, '');
  const named = AT.exec(text) ?? (isTask ? FOR.exec(text) : null);
  const who = named && heardPerson(people, named[1]);
  if (named && who) return { kind: 'task', assignee: who.user_id, text: big(text.slice(named[0].length)) };
  if (isTask) return { kind: 'task', assignee: null, text: big(text) };

  for (const m of text.matchAll(/\s?@\s?([\p{L}\d-]+)/gu)) {
    const p = heardPerson(people, m[1]);
    if (!p) continue;
    return { kind: 'task', assignee: p.user_id, text: big(`${text.slice(0, m.index)} @${mentionName(p)}${text.slice(m.index + m[0].length)}`.trim()) };
  }
  return { kind: 'note', assignee: null, text: big(text) };
}
