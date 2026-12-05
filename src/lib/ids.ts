/**
 * IDs für alles, was in einer Adresse steht (Seiten, Ordner, Aufgaben, Sprungmarken):
 * 16 Zeichen a–z0–9, also 36^16 ≈ 8 · 10^24 Möglichkeiten.
 */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Zufällige 16-stellige ID, gleichverteilt (Rejection Sampling, kein Modulo-Bias). */
export function rid(): string {
  let out = '';
  while (out.length < 16) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    for (const b of bytes) {
      if (b < 252 && out.length < 16) out += ALPHABET[b % 36]; // 252 = 7 · 36
    }
  }
  return out;
}

export const isId = (s: string) => /^[a-z0-9]{16}$/.test(s);

/**
 * Neue ID, die lokal noch nicht vergeben ist. `taken` prüft eine Kandidatin;
 * der Server lehnt Dubletten ohnehin über den Primärschlüssel ab.
 */
export async function nid(taken: (id: string) => Promise<boolean>): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const id = rid();
    if (!(await taken(id))) return id;
  }
  throw new Error('Keine freie ID gefunden');
}
