import { useEffect, useRef, type RefObject } from 'react';
import { startDictation, stopDictation, useDictation } from '../lib/dictation';
import { IcMic } from '../ui/icons';
import { toast } from '../ui/hooks';
import { addSpoken, type ProtoApi } from './proto';

type Props = { pageId: string; userId: string; editorRef: RefObject<ProtoApi | null>; autoStart?: boolean; wide?: boolean; phone?: boolean; dock?: boolean };

/** Diktat-Knopf fürs Protokoll, am PC in der Leiste unten (`dock`). `autoStart`: gleich beim Öffnen loslegen (Mikro-Knopf am Handy). */
export function Dictate({ pageId, userId, editorRef, autoStart, wide, phone, dock }: Props) {
  const st = useDictation();
  const open = useRef(false);

  const start = () =>
    startDictation((text) => {
      if (open.current && editorRef.current) editorRef.current.append(text);
      else addSpoken(pageId, userId, text).catch((e) => toast(`Das Diktat ließ sich nicht speichern: ${e?.message ?? e}`));
    }, toast);

  useEffect(() => {
    open.current = true;
    if (autoStart) start();
    return () => {
      open.current = false;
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

  const press = {
    'aria-pressed': on,
    disabled: st.state === 'loading' || st.state === 'processing',
    onClick: () => (on ? stopDictation() : start())
  };
  const inside = (
    <>
      {on ? <span className="dict-dot" aria-hidden="true" /> : <IcMic />}
      {label}
    </>
  );
  if (dock)
    return (
      <button className="kb kdock-s" onMouseDown={(e) => e.preventDefault()} {...press}>
        {inside}
      </button>
    );

  return (
    <div className={`dict${wide ? ' wide' : ''}`}>
      <button className="dict-btn" {...press}>
        {inside}
      </button>
      {phone && <p className="m-rechint">{on ? 'Ich höre zu. Jeder Satz wird eine neue Zeile.' : 'Einfach drauflosreden, jeder Satz wird eine neue Zeile.'}</p>}
    </div>
  );
}
