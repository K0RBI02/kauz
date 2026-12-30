import { Wordmark } from '../components/Wordmark';
import { ts } from './hooks';

/** "Stand 30.12.2026, 16:03 Uhr": the last change of the page, not when it was printed. */
export function standOf(updated: string | null | undefined): string {
  const t = ts(updated);
  if (Number.isNaN(t)) return '';
  const day = new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return `Stand ${day}, ${time} Uhr`;
}

/**
 * Footer of an export. It stands in the page margin next to the logo and the page number (styles.css). WebKitGTK can't
 * print there, so on Linux logo and date follow at the end of the text.
 */
export function PrintEnd({ updated }: { updated: string | null | undefined }) {
  const stand = standOf(updated);
  return (
    <>
      {stand && <style>{`@media print { @page { @bottom-center { content: '${stand}'; font: 7.5pt 'Inter Variable', Inter, sans-serif; color: #716d67; } } }`}</style>}
      <div className="print-only print-end" aria-hidden="true">
        <Wordmark className="wordmark" />
        <span>{stand}</span>
      </div>
    </>
  );
}
