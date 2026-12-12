import { Wordmark } from '../components/Wordmark';
import type { Ctx } from './platform';
import { useAuthors } from './DocChrome';

/**
 * Kopf für Druck und PDF (am Bildschirm unsichtbar): Kauz-Schriftzug, Art und Ablageort,
 * darunter nach dem Titel eine ruhige Textzeile mit Datum, Beteiligten und Frist statt der
 * bunten Chips der Bildschirmansicht.
 */
const day = (iso: string) =>
  new Date(iso.replace(' ', 'T')).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

export function PrintHead({ kind, place }: { kind: string; place: string | null }) {
  return (
    <div className="print-only print-head" aria-hidden="true">
      <Wordmark className="wordmark print-mark" />
      <span className="print-where">
        {kind}
        {place ? ` · ${place}` : ''}
      </span>
    </div>
  );
}

export function PrintMeta({
  pageId,
  ownerId,
  ctx,
  created,
  deadline,
  extra
}: {
  pageId: string;
  ownerId: string;
  ctx: Ctx;
  created: string;
  deadline?: string | null;
  extra?: string | null;
}) {
  const authors = useAuthors(pageId, ownerId, ctx);
  const parts = [`Erstellt am ${day(created)}`];
  if (extra) parts.push(extra);
  if (authors.length) parts.push(`Beteiligt: ${authors.map((a) => a.name).join(', ')}`);
  if (deadline) parts.push(`Frist: ${day(deadline)}`);
  return (
    <p className="print-only print-meta" aria-hidden="true">
      {parts.join('  ·  ')}
    </p>
  );
}
