// Ladebildschirm mit dem Fude-Logo: Der Tintentropfen setzt auf, der Pinsel zieht die Zeile.
// Gleiche Grafik steht in index.html, damit schon vor dem ersten JavaScript etwas zu sehen ist.
export const SPLASH_SVG = `<svg class="splash-ic" viewBox="0 0 1024 1024" aria-hidden="true">
<rect width="1024" height="1024" rx="228" fill="#1F1E1D"/>
<g class="splash-brush"><g transform="translate(612 372) rotate(45) translate(-512 -512)">
<path d="M484 184 A28 28 0 0 1 540 184 L552 446 L472 446 Z" fill="#FAF8F5"/>
<rect x="462" y="462" width="100" height="70" rx="14" fill="#FAF8F5" opacity="0.55"/>
<path d="M456 548 L568 548 C 590 630, 586 712, 556 772 C 540 804, 520 826, 486 846 C 500 814, 494 782, 480 748 C 452 680, 440 612, 456 548 Z" fill="#FAF8F5"/>
<path d="M522 560 C 528 610, 526 650, 512 694" fill="none" stroke="#1F1E1D" stroke-width="9" stroke-linecap="round"/>
</g></g>
<circle class="splash-dot" cx="206" cy="742" r="26" fill="#D9693B"/>
<path class="splash-l1" d="M262 742 C 360 724, 460 758, 600 736" fill="none" stroke="#FAF8F5" stroke-width="22" stroke-linecap="round" pathLength="100"/>
<rect class="splash-l2" x="180" y="806" width="300" height="22" rx="11" fill="#FAF8F5"/>
</svg>`;
