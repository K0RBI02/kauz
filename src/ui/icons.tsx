// Icons aus dem Prototyp. Alle 24er-Raster, Strichstärke wie dort.
type P = { size?: number };
const base = (size: number, sw: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: sw,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true
});

export const IcDoc = ({ size = 20 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4" />
  </svg>
);
export const IcProto = ({ size = 20 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M5 4h14v11l-5 5H5z" />
    <path d="M14 20v-5h5M8.5 9h7M8.5 12.5h4" />
  </svg>
);
export const IcCheck = ({ size = 20 }: P) => (
  <svg {...base(size, 1.7)}>
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <path d="M8.5 12.2l2.4 2.4 4.6-5" />
  </svg>
);
export const IcClock = ({ size = 20 }: P) => (
  <svg {...base(size, 1.8)}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l3 2" />
  </svg>
);
export const IcSearch = ({ size = 17 }: P) => (
  <svg {...base(size, 1.8)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);
export const IcTrash = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
  </svg>
);
export const IcPlus = ({ size = 12 }: P) => (
  <svg {...base(size, 2.4)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IcArrow = ({ size = 14 }: P) => (
  <svg {...base(size, 2)}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
export const IcDone = ({ size = 15 }: P) => (
  <svg {...base(size, 2)}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
export const IcBack = ({ size = 14 }: P) => (
  <svg {...base(size, 2)}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
export const IcChev = ({ size = 12 }: P) => (
  <svg {...base(size, 2.4)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);
export const IcOut = ({ size = 17 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
    <path d="M10 16l-4-4 4-4M6 12h10" />
  </svg>
);
export const IcFolder = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </svg>
);
export const IcInbox = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M4 13l2.5-7h11L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <path d="M4 13h4.5l1 2h5l1-2H20" />
  </svg>
);
export const IcMore = ({ size = 16 }: P) => (
  <svg {...base(size, 2.2)}>
    <path d="M6 12h.01M12 12h.01M18 12h.01" />
  </svg>
);
export const IcSync = ({ size = 13 }: P) => (
  <svg {...base(size, 2)}>
    <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
    <path d="M18 3v4h-4M6 21v-4h4" />
  </svg>
);
export const IcCloudOff = ({ size = 13 }: P) => (
  <svg {...base(size, 2)}>
    <path d="M3 3l18 18M8 7.5A5 5 0 0 1 16.6 10H17a4 4 0 0 1 2.2 7.3M17 19H7a4.5 4.5 0 0 1-1.6-8.7" />
  </svg>
);

export const IcTeam = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <circle cx="9" cy="9" r="3.2" />
    <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
    <circle cx="17" cy="8" r="2.4" />
    <path d="M15.5 13.6A4.5 4.5 0 0 1 21 18" />
  </svg>
);
export const IcBell = ({ size = 20 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </svg>
);
export const IcLink = ({ size = 16 }: P) => (
  <svg {...base(size, 1.8)}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
);
export const IcComment = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M5 5h14v10H10l-4 4v-4H5z" />
  </svg>
);
export const IcMic = ({ size = 16 }: P) => (
  <svg {...base(size, 1.8)}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
);
export const IcPrint = ({ size = 16 }: P) => (
  <svg {...base(size, 1.7)}>
    <path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
    <path d="M7 14h10v6H7z" />
  </svg>
);

export const KindIcon = ({ kind, size }: { kind: 'doc' | 'proto'; size?: number }) =>
  kind === 'proto' ? <IcProto size={size} /> : <IcDoc size={size} />;
