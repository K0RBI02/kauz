import { AGENTS } from '../lib/agents';
import { agentIcon } from './agentIcons';

/**
 * Farben für Personen-Avatare. Jede Person hat überall dieselbe Farbe, fest aus ihrer ID –
 * auch für sich selbst (vorher war „du“ immer blau, dadurch sah jedes Konto blau aus).
 */
/** Black belongs to agents. The icon covers the initial, which stays for screen readers. */
const agentTones = new Map(
  AGENTS.map((a) => {
    const icon = agentIcon(a.icon);
    return [a.user_id, icon ? { bg: `${icon} center / 62% no-repeat #1F1E1D`, fg: 'transparent' } : { bg: '#1F1E1D', fg: '#F2F3F1' }];
  })
);
const TONES = [
  { bg: '#C9DDF2', fg: '#1F3B5C' }, // Blau
  { bg: '#F3DDB4', fg: '#5C3D0E' }, // Amber
  { bg: '#CFE8D7', fg: '#1F4A2E' }, // Grün
  { bg: '#E6D6F2', fg: '#4A2A63' }, // Lila
  { bg: '#F7D5D0', fg: '#8E2B1E' }, // Rot
  { bg: '#D3ECEC', fg: '#1D4A4A' }, // Petrol
  { bg: '#F5DCEA', fg: '#6B2449' }, // Rosa
  { bg: '#D7D6D1', fg: '#3F3C39' } // Grau
];

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function tone(id: string, _meId?: string) {
  return agentTones.get(id) ?? TONES[hash(id || '?') % TONES.length];
}

// Alle bekannten Personen (Team-Mitglieder und Freigaben), damit Kürzel eindeutig werden
let known: string[] = [];
export function setKnownNames(names: string[]) {
  known = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
}

const first = (n: string) => n.trim().split(/[\s@._-]+/)[0] || n.trim();

/**
 * Kürzel für den Avatar. Teilen sich zwei bekannte Personen den Anfangsbuchstaben,
 * kommt der nächste Buchstabe dazu, bis es eindeutig ist (Korbi/Kai → Ko/Ka).
 * Gleicher Vorname: Vorname + Nachname (Anna Berger/Anna Kurz → AB/AK).
 */
export function initial(name: string) {
  const n = (name || '').trim();
  if (!n) return '?';
  const up = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
  const me = first(n).toLowerCase();
  const others = known.filter((k) => k.toLowerCase() !== n.toLowerCase()).map((k) => first(k).toLowerCase());
  if (!others.some((o) => o.charAt(0) === me.charAt(0))) return me.charAt(0).toUpperCase() || '?';
  if (others.includes(me)) {
    const parts = n.split(/\s+/);
    if (parts.length > 1) return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
  for (let k = 2; k <= Math.min(3, me.length); k++) if (!others.some((o) => o.startsWith(me.slice(0, k)))) return up(me.slice(0, k));
  return up(me.slice(0, 2));
}
