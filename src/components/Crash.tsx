import { Component, type ReactNode } from 'react';

/** Fängt Abstürze beim Zeichnen ab, damit nie ein weißes Fenster bleibt. */
export class Crash extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error) {
    console.error('Absturz in der Oberfläche', err);
  }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="login" style={{ flexDirection: 'column', gap: 14, textAlign: 'center' }}>
        <p style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 24, color: '#1f1e1d' }}>Da ist etwas schiefgelaufen</p>
        <p style={{ margin: 0, fontSize: 14, color: '#6b6863', maxWidth: 420 }}>Deine Daten sind sicher. Lade die Ansicht neu, dann geht es normal weiter.</p>
        <button className="kb st-sbtn dark" onClick={() => location.reload()}>
          Neu laden
        </button>
        <code style={{ fontSize: 12, color: '#a19d97', maxWidth: 520 }}>{this.state.err.message}</code>
      </div>
    );
  }
}
