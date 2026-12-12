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

/** Ladebildschirm: Die Eule zwinkert, rückt nach links, und A, U, Z wachsen aus der Grundlinie.
 *  Gleiche Grafik und Animation (CSS) stehen in index.html. */
export const SPLASH_SVG = `<svg class="splash-ic" viewBox="-40 -110 1860 590" role="img" aria-label="Kauz lädt"><g fill="#2A3B55"><g class="kl-owl"><path transform="translate(-292 -312)" d="M292 260 L442 312 L582 312 L732 260 L732 456 L552 532 L732 608 L732 719 Q732 752 699 752 L388 752 Q292 752 292 656 Z"/><ellipse class="kl-eye" cx="120" cy="105" rx="44" ry="44"/><ellipse class="kl-eye" cx="290" cy="105" rx="44" ry="44"/></g><path class="klx kl-a" d="M704 -78 L920.6 409.8 Q934 440 901 440 L507 440 Q474 440 487.4 409.8 Z"/><path class="klx kl-u" d="M948 -52 L1332 -52 L1332 260 A192 192 0 0 1 948 260 Z"/><path class="klx kl-z1" d="M1396 -52 L1780 -52 L1396 344 Z"/><path class="klx kl-z2" d="M1780 44.1 L1780 387.2 Q1780 440 1727.2 440 L1411.4 440 Q1396 440 1406.7 428.9 Z"/></g></svg>`;
