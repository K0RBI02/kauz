// Protokoll-Ansicht nach Prototyp: Laufzeit oben, „Dabei“-Leiste, Hinweise unten.
import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import type { Member } from '../editor/proto';
import { usePop } from './hooks';
import { initial, tone } from './people';

/** Laufzeit als 00:18:49, läuft jede Sekunde weiter, bis die Besprechung beendet ist. */
export function Clock({ start, end }: { start: string; end: string | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (end) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [end]);
  const s = Math.max(0, Math.floor(((end ? Date.parse(end) : now) - Date.parse(start)) / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <span className="pr-clock2" style={{ color: end ? '#8A867F' : '#55524E' }} title="Laufzeit der Besprechung">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" style={{ marginRight: 4 }}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l3 2" />
      </svg>
      {end && <span style={{ marginRight: 4 }}>Beendet</span>}
      <span style={{ fontFamily: 'var(--mono)', fontVariantNumeric: 'tabular-nums' }}>
        {p(Math.floor(s / 3600))}:{p(Math.floor(s / 60) % 60)}:{p(s % 60)}
      </span>
    </span>
  );
}

/** „Protokoll · Samstag, 5. Dezember, seit 21:41 Uhr“ */
export function protoDateLine(created: string, ended: string | null) {
  const d = new Date(created);
  const hm = (x: Date) => `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
  const day = d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  return ended ? `${day}, ${hm(d)} bis ${hm(new Date(ended))} Uhr` : `${day}, seit ${hm(d)} Uhr`;
}

/** Wer ist dabei? Steht im Protokoll selbst (Yjs), damit es mit synchronisiert wird. */
export function Dabei({
  ydoc,
  members,
  ownerId,
  meId,
  meName,
  readOnly
}: {
  ydoc: Y.Doc | null;
  members: Member[];
  ownerId: string;
  meId: string;
  meName: string;
  readOnly: boolean;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const pop = usePop();
  useEffect(() => {
    if (!ydoc) return;
    const meta = ydoc.getMap<string[]>('meta');
    const read = () => setIds((meta.get('people') as string[] | undefined) ?? [ownerId]);
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [ydoc, ownerId]);
  const save = (next: string[]) => ydoc?.getMap<string[]>('meta').set('people', next);
  const name = (id: string) => {
    if (id === meId) return 'Du';
    const m = members.find((x) => x.user_id === id);
    return (m?.name || m?.email || 'Jemand').split(/\s/)[0];
  };
  const addable = members.filter((m) => !ids.includes(m.user_id));
  return (
    <div className="pr-dabei">
      <span style={{ fontSize: 13, color: '#6B6863' }}>Dabei</span>
      {ids.map((id) => {
        const t = tone(id, meId);
        const n = name(id);
        return (
          <span key={id} className="pr-pp">
            <span className="pr-pp-av" style={{ background: t.bg, color: t.fg }}>
              {initial(id === meId ? meName || 'Du' : n)}
            </span>
            {n}
            {!readOnly && ids.length > 1 && (
              <button className="kb pr-pp-x" onClick={() => save(ids.filter((x) => x !== id))} aria-label={`${n} entfernen`}>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </span>
        );
      })}
      {!readOnly && (
        <span style={{ position: 'relative', zIndex: 9 }}>
          <button className="kb pr-pp-add" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open} aria-label="Person hinzufügen" title="Person hinzufügen">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {pop.open && (
            <>
              <div className="scrim" onClick={pop.close} aria-hidden="true" />
              <div className="kpop" role="menu" data-closing={pop.closing} style={{ left: 0, top: 32, width: 200, padding: 6 }}>
                {addable.map((m) => {
                  const t = tone(m.user_id, meId);
                  return (
                    <button key={m.user_id} className="ki kmi" role="menuitem" onClick={() => (save([...ids, m.user_id]), pop.close())} style={{ padding: '7px 8px' }}>
                      <span className="kav24" style={{ margin: 0, boxShadow: 'none', background: t.bg, color: t.fg, fontSize: 11 }}>
                        {initial(m.name || m.email)}
                      </span>
                      {m.user_id === meId ? 'Du' : m.name || m.email}
                    </button>
                  );
                })}
                {!addable.length && <p style={{ margin: 0, padding: 8, fontSize: 13, color: '#6B6863' }}>Alle sind schon dabei.</p>}
              </div>
            </>
          )}
        </span>
      )}
    </div>
  );
}
