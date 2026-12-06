/**
 * Farben für Personen-Avatare. Jede Person hat überall dieselbe Farbe, fest aus ihrer ID –
 * auch für sich selbst (vorher war „du“ immer blau, dadurch sah jedes Konto blau aus).
 */
const TONES = [
  { bg: '#C9DDF2', fg: '#1F3B5C' }, // Blau
  { bg: '#F3DDB4', fg: '#5C3D0E' }, // Amber
  { bg: '#CFE8D7', fg: '#1F4A2E' }, // Grün
  { bg: '#E6D6F2', fg: '#4A2A63' }, // Lila
  { bg: '#F7D5D0', fg: '#8E2B1E' }, // Rot
  { bg: '#D3ECEC', fg: '#1D4A4A' }, // Petrol
  { bg: '#F5DCEA', fg: '#6B2449' }, // Rosa
  { bg: '#E4E2DF', fg: '#3F3C39' } // Grau
];

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function tone(id: string, _meId?: string) {
  return TONES[hash(id || '?') % TONES.length];
}

export const initial = (name: string) => (name.trim().charAt(0) || '?').toUpperCase();
