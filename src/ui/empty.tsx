// Where there is nothing, somebody is at least there: a drawing with a short line.
const files = import.meta.glob<string>('../assets/empty/*.svg', { query: '?raw', import: 'default', eager: true });

export type Scene = 'inbox' | 'shared' | 'trash' | 'search' | 'folder' | 'gone' | 'crash';

export function Empty({ scene, title, text, small }: { scene: Scene; title: string; text?: string; small?: boolean }) {
  return (
    <div className="nix" data-small={small || undefined}>
      <span className="nix-pic" aria-hidden="true" dangerouslySetInnerHTML={{ __html: files[`../assets/empty/${scene}.svg`] ?? '' }} />
      <p className="nix-t">{title}</p>
      {text && <p className="nix-m">{text}</p>}
    </div>
  );
}
