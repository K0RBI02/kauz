import { WORD_PATHS, WORD_VIEWBOX } from './brand';

/** Schriftzug „Kauz“ (Eule als K, dann A, U, Z). Höhe über CSS, Farbe über color. */
export function Wordmark({ className = 'wordmark', style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <span className={className} style={style} role="img" aria-label="Kauz">
      <svg viewBox={WORD_VIEWBOX} aria-hidden="true">
        <g fill="currentColor" fillRule="evenodd">
          {WORD_PATHS.map((d) => (
            <path key={d.slice(0, 24)} d={d} />
          ))}
        </g>
      </svg>
    </span>
  );
}
