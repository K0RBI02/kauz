import { useEffect, useRef, useState } from 'react';
import { startDictation, stopDictation, type DictationEvents } from '../lib/dictation';
import { IcMic } from '../ui/icons';
import { toast } from '../ui/hooks';

type Status = Parameters<DictationEvents['onStatus']>[0];

/** Diktat-Knopf fürs Protokoll. `autoStart`: gleich beim Öffnen loslegen (Mikro-Knopf am Handy). */
export function Dictate({ onText, autoStart, wide, phone }: { onText: (t: string) => void; autoStart?: boolean; wide?: boolean; phone?: boolean }) {
  const [st, setSt] = useState<Status>({ state: 'idle' });
  const textRef = useRef(onText);
  textRef.current = onText;
  const ev: DictationEvents = {
    onText: (t) => textRef.current(t),
    onStatus: (s) => {
      setSt(s);
      if (s.error) toast(s.error);
    }
  };

  const start = () =>
    startDictation(ev).catch((e) => {
      setSt({ state: 'idle' });
      toast(`Diktat geht gerade nicht: ${e?.message ?? e}`);
    });

  useEffect(() => {
    if (autoStart) start();
    return () => {
      stopDictation();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const on = st.state === 'listening';
  const label =
    st.state === 'loading'
      ? `Spracherkennung wird geladen${st.progress ? ` … ${st.progress} %` : ' …'}`
      : st.state === 'processing'
        ? 'Wird aufgeschrieben …'
        : on
          ? 'Diktat stoppen'
          : 'Diktieren';
  const hint = on ? 'Sprich einfach, jeder Satz wird eine Zeile.' : st.state === 'idle' ? 'Das Gesagte landet als neue Zeilen im Protokoll.' : '';

  return (
    <div className={`dict${wide ? ' wide' : ''}`}>
      <button
        className="dict-btn"
        aria-pressed={on}
        disabled={st.state === 'loading' || st.state === 'processing'}
        onClick={() => (on ? stopDictation(ev) : start())}
      >
        {on ? <span className="dict-dot" aria-hidden="true" /> : <IcMic />}
        {label}
      </button>
      {!wide && hint && <span className="hint">{hint}</span>}
      {phone && (
        <p className="m-rechint">{on ? 'Ich höre zu. Jeder Satz wird eine neue Zeile.' : 'Einfach drauflosreden, jeder Satz wird eine neue Zeile.'}</p>
      )}
    </div>
  );
}
