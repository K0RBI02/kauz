/** Farben für Personen-Avatare wie im Prototyp. Du bist immer blau, alle anderen fest nach ID. */
const ME = { bg: '#C9DDF2', fg: '#1F3B5C' };
const OTHERS = [
  { bg: '#F3DDB4', fg: '#5C3D0E' },
  { bg: '#CFE8D7', fg: '#1F4A2E' },
  { bg: '#E6D6F2', fg: '#4A2A63' },
  { bg: '#F7D5D0', fg: '#8E2B1E' },
  { bg: '#EFEDEA', fg: '#3F3C39' }
];

export function tone(id: string, meId?: string) {
  if (meId && id === meId) return ME;
  return OTHERS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % OTHERS.length];
}

export const initial = (name: string) => (name.trim().charAt(0) || '?').toUpperCase();
