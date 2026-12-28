import { supabase } from './sync';

/**
 * Ist Migration 012 (Beteiligte und Team-Präsenz) auf dem Server ausgeführt?
 * Ohne sie arbeitet Kauz genau wie vorher: keine Beteiligten-Zeilen hochladen,
 * keine Team-Kanäle öffnen. Einmal pro Sitzung geprüft.
 */
let teamExtras: Promise<boolean> | null = null;

export function hasTeamExtras(): Promise<boolean> {
  if (teamExtras) return teamExtras;
  const p: Promise<boolean> = Promise.resolve(
    supabase.from('page_contributors').select('id', { head: true, count: 'exact' }).limit(1)
  ).then(
    ({ error }) => !error,
    () => false
  );
  teamExtras = p;
  // Nicht verfügbar (oder offline): in einer Minute erneut prüfen
  p.then((ok) => {
    if (!ok) setTimeout(() => (teamExtras = null), 60000);
  });
  return p;
}

let schema: Promise<number> | null = null;

/** Number of the last migration, reported from 014 on. 0: older, or not reachable right now. */
export function serverSchema(): Promise<number> {
  if (schema) return schema;
  const p: Promise<number> = Promise.resolve(supabase.rpc('kauz_schema')).then(
    ({ data, error }) => (error ? 0 : Number(data)),
    () => 0
  );
  schema = p;
  p.then((n) => {
    if (!n) setTimeout(() => (schema = null), 60000);
  });
  return p;
}
