// Marke „Kauz“: Eule (Kurzform) und Schriftzug (Langform), aus reinen Grundformen.
// Masterkoordinaten im 1024er-Raster, Farben: Tinte #2A3B55, Pastellblau #BFD3E6,
// Papier #F2F3F1, Schwarz #141414.

export const INK = '#2A3B55';
export const PASTEL = '#BFD3E6';
export const PAPER = '#F2F3F1';

/** Eule mit Augen als Löchern (fill-rule evenodd). */
export const OWL_PATH = 'M292 260 L442 312 L582 312 L732 260 L732 456 L552 532 L732 608 L732 719 Q732 752 699 752 L388 752 Q292 752 292 656 Z M368 417 a44 44 0 1 0 88 0 a44 44 0 1 0 -88 0 Z M538 417 a44 44 0 1 0 88 0 a44 44 0 1 0 -88 0 Z';
/** Eule ohne Augen (für den Ladebildschirm, dort blinzeln die Augen einzeln). */
export const OWL_BODY = 'M292 260 L442 312 L582 312 L732 260 L732 456 L552 532 L732 608 L732 719 Q732 752 699 752 L388 752 Q292 752 292 656 Z';
export const OWL_EYES: [number, number, number][] = [
  [412, 417, 44],
  [582, 417, 44]
];

/** Schriftzug: Eule als K, dann A, U, Z. */
export const WORD_PATHS: string[] = ["M 0 -52 L 150 0 L 290 0 L 440 -52 L 440 144 L 260 220 L 440 296 L 440 407 Q 440 440 407 440 L 96 440 Q 0 440 0 344 Z M 76 105 a 44 44 0 1 0 88 0 a 44 44 0 1 0 -88 0 Z M 246 105 a 44 44 0 1 0 88 0 a 44 44 0 1 0 -88 0 Z", "M704.0 -78.0 L920.6 409.8 Q934.0 440.0 901.0 440.0 L507.0 440.0 Q474.0 440.0 487.4 409.8 Z", "M948 -52 L1332 -52 L1332 260.0 A192.0 192.0 0 0 1 948 260.0 Z", "M1396 -52 L1780 -52 L1396 344 Z", "M1780.0 44.1 L1780.0 387.2 Q1780.0 440.0 1727.2 440.0 L1411.4 440.0 Q1396.0 440.0 1406.7 428.9 Z"];
export const WORD_VIEWBOX = '-10 -82 1800 532';

/** Schriftzug als Inline-SVG; Farbe folgt currentColor. */
export function wordSvg(cls = '') {
  return `<svg class="${cls}" viewBox="${WORD_VIEWBOX}" role="img" aria-label="Kauz"><g fill="currentColor" fill-rule="evenodd">${WORD_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`;
}

/** App-Symbol (Tinte mit Eule in Pastell). */
export function iconSvg(cls = '') {
  return `<svg class="${cls}" viewBox="0 0 1024 1024" aria-hidden="true"><rect width="1024" height="1024" rx="225" fill="${INK}"/><path fill="${PASTEL}" fill-rule="evenodd" d="${OWL_PATH}"/></svg>`;
}

/** Ladebildschirm: Symbol, die Eule nickt leicht und blinzelt. */
export const SPLASH_SVG = `<svg class="splash-ic" viewBox="0 0 1024 1024" aria-hidden="true"><rect width="1024" height="1024" rx="225" fill="${INK}"/><g class="splash-owl"><path fill="${PASTEL}" d="${OWL_BODY}"/>${OWL_EYES.map(([x, y, r]) => `<circle class="splash-eye" cx="${x}" cy="${y}" r="${r}" fill="${INK}"/>`).join('')}</g></svg>`;
