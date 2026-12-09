import { SPLASH_SVG } from './splashSvg';

/** Ladebildschirm mit animiertem Logo (gleich wie in index.html, damit nichts springt). */
export function Splash({ children }: { children?: React.ReactNode }) {
  return (
    <div className="splash" role="status" aria-live="polite">
      <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: SPLASH_SVG }} />
      <div className="splash-msg">{children}</div>
    </div>
  );
}
