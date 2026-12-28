// Protokoll-Ansicht nach Prototyp: Laufzeit oben, „Dabei“-Leiste, Hinweise unten.
import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import type { Member } from '../editor/proto';
import { usePop } from './hooks';
import { initial, tone } from './people';
import { PeoplePicker, isGuest, personName, useKnownPeople } from './protoPeople';

/**
 * Pause der Besprechungsuhr. Steht im Protokoll selbst (Yjs-meta), damit sie auf allen Geräten gilt:
 * `pausedAt` = seit wann pausiert (ms), `pausedMs` = Summe der früheren Pausen.
 */
export type ProtoPause = {
  pausedAt: number | null;
  pausedMs: number;
  pause: () => void;
  resume: () => void;
  /** Counts the time since `from` as a break, for a meeting that is opened again. */
  skip: (from: number) => void;
};

export function useProtoPause(ydoc: Y.Doc | null): ProtoPause {
  const [st, setSt] = useState<{ pausedAt: number | null; pausedMs: number }>({ pausedAt: null, pausedMs: 0 });
  useEffect(() => {
    if (!ydoc) return;
    const meta = ydoc.getMap<unknown>('meta');
    const read = () => setSt({ pausedAt: (meta.get('pausedAt') as number | null | undefined) ?? null, pausedMs: (meta.get('pausedMs') as number | undefined) ?? 0 });
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [ydoc]);
  const meta = () => ydoc?.getMap<unknown>('meta');
  return {
    ...st,
    pause: () => {
      const m = meta();
      if (m && !m.get('pausedAt')) m.set('pausedAt', Date.now());
    },
    resume: () => {
      const m = meta();
      const at = m?.get('pausedAt') as number | null | undefined;
      if (!m || !at) return;
      ydoc!.transact(() => {
        m.set('pausedMs', ((m.get('pausedMs') as number | undefined) ?? 0) + Math.max(0, Date.now() - at));
        m.set('pausedAt', null);
      });
    },
    skip: (from) => {
      const m = meta();
      if (m && !m.get('pausedAt')) m.set('pausedMs', ((m.get('pausedMs') as number | undefined) ?? 0) + Math.max(0, Date.now() - from));
    }
  };
}

/** Gelaufene Zeit in Sekunden, ohne die Pausen. */
export function protoElapsed(start: string, end: string | null, now: number, pause?: { pausedAt: number | null; pausedMs: number }) {
  const stop = end ? Date.parse(end) : now;
  const open = pause?.pausedAt ? Math.max(0, stop - pause.pausedAt) : 0;
  return Math.max(0, Math.floor((stop - Date.parse(start) - (pause?.pausedMs ?? 0) - open) / 1000));
}

/**
 * Eine nicht beendete Besprechung, die länger als 12 Stunden „läuft“, wurde einfach nicht beendet:
 * statt einer Uhr mit 148:00:07 dann „offen seit 20.12.“ zeigen.
 */
export const LONG_OPEN = 12 * 3600;
export const openSince = (start: string) => {
  const d = new Date(start);
  return `offen seit ${d.getDate()}.${d.getMonth() + 1}.`;
};

/** Laufzeit als 00:18:49, läuft jede Sekunde weiter, bis die Besprechung beendet ist (steht in der Pause). */
export function Clock({ start, end, pause }: { start: string; end: string | null; pause?: ProtoPause }) {
  const [now, setNow] = useState(Date.now());
  const paused = !end && !!pause?.pausedAt;
  const s = protoElapsed(start, end, paused ? pause!.pausedAt! : now, pause);
  const stale = !end && s >= LONG_OPEN;
  useEffect(() => {
    if (end || paused) return;
    setNow(Date.now());
    // lange offen: keine Sekunden-Uhr mehr nötig
    const t = setInterval(() => setNow(Date.now()), stale ? 60000 : 1000);
    return () => clearInterval(t);
  }, [end, paused, stale]);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <span className="pr-clock2" style={{ color: end || paused ? '#716D67' : '#55524E' }} title="Laufzeit der Besprechung">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" style={{ marginRight: 4 }}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l3 2" />
      </svg>
      {end && <span style={{ marginRight: 4 }}>Beendet</span>}
      {paused && <span style={{ marginRight: 4 }}>Pause</span>}
      {stale ? (
        <span title="Die Besprechung wurde nicht beendet">{openSince(start)}</span>
      ) : (
        <span style={{ fontFamily: 'var(--mono)', fontVariantNumeric: 'tabular-nums' }}>
          {p(Math.floor(s / 3600))}:{p(Math.floor(s / 60) % 60)}:{p(s % 60)}
        </span>
      )}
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

/**
 * Wer ist dabei? Steht im Protokoll selbst (Yjs), damit es mit synchronisiert wird. Hinzufügen
 * geht auch nach dem Ende der Besprechung; auswählbar sind alle bekannten Personen und Gäste.
 */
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
  const known = useKnownPeople(meId);
  const people = [...members, ...known.filter((k) => !members.some((m) => m.user_id === k.user_id))];
  useEffect(() => {
    if (!ydoc) return;
    const meta = ydoc.getMap<string[]>('meta');
    const read = () => setIds((meta.get('people') as string[] | undefined) ?? [ownerId]);
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [ydoc, ownerId]);
  const save = (next: string[]) => ydoc?.getMap<string[]>('meta').set('people', next);
  return (
    <div className="pr-dabei">
      <span style={{ fontSize: 13, color: '#6B6863' }}>Dabei</span>
      {ids.map((id) => {
        const t = tone(id, meId);
        const n = personName(id, people, meId);
        return (
          <span key={id} className="pr-pp" title={isGuest(id) ? 'Gast ohne Konto' : personName(id, people, meId, false)}>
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
      {!readOnly && ydoc && (
        <span style={{ position: 'relative', zIndex: 9 }}>
          <button className="kb pr-pp-add" onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open} aria-label="Person hinzufügen" title="Person hinzufügen">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          {pop.open && (
            <>
              <div className="scrim" onClick={pop.close} aria-hidden="true" />
              <div className="kpop" role="dialog" aria-label="Person hinzufügen" data-closing={pop.closing} style={{ left: 0, top: 32, width: 270, padding: 6 }}>
                <PeoplePicker people={people} taken={ids} meId={meId} onPick={(id) => save([...ids, id])} />
              </div>
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** Name zu einer Zuweisung im Protokoll: Konto, Gast oder „alle“. */
export function assigneeName(id: string, people: { user_id: string; name: string; email: string }[], meId: string) {
  return id === 'alle' ? 'alle' : personName(id, people, meId);
}

/** Zusammenfassung unter dem Protokoll (Handy-Ansicht und Ausdruck überall gleich). */
export function ProtoSummary({
  lines,
  nameOf,
  className
}: {
  lines: { id: string; kind: string; text: string; assignee?: string | null }[];
  nameOf: (id: string) => string;
  className?: string;
}) {
  const tasks = lines.filter((l) => l.kind === 'task' && l.text.trim());
  const decisions = lines.filter((l) => l.kind === 'decision' && l.text.trim());
  if (!tasks.length && !decisions.length) return null;
  return (
    <div className={'pr-sum ' + (className ?? '')}>
      {tasks.length > 0 && (
        <>
          <p className="m-sumh">Aufgaben</p>
          {tasks.map((t) => (
            <p key={t.id} className="pr-sum-l">
              <span style={{ fontWeight: 600 }}>{t.assignee ? nameOf(t.assignee) : 'Ohne Person'}</span> · {t.text}
            </p>
          ))}
        </>
      )}
      {decisions.length > 0 && (
        <>
          <p className="m-sumh" style={{ margin: '14px 0 6px' }}>
            Beschlüsse
          </p>
          {decisions.map((d) => (
            <p key={d.id} className="pr-sum-l" style={{ fontWeight: 500 }}>
              {d.text}
            </p>
          ))}
        </>
      )}
    </div>
  );
}
