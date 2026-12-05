import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { openSession, signOut, unlock, verifyCode } from '../lib/sync';

const MSG: Record<string, string> = {
  wrong: 'Der Code stimmt nicht. Noch ein Versuch.',
  locked: 'Zweimal falsch. Lass dir am Handy einen neuen Code anzeigen.',
  expired: 'Der Code ist abgelaufen. Lass dir am Handy einen neuen anzeigen.',
  rejected: 'Die Anmeldung wurde am Handy abgelehnt.',
  missing: 'Keine Anfrage gefunden. Melde dich bitte neu an.'
};

/** Zweiter Faktor: Code aus der Fude-App am Handy eingeben. */
export function CodeScreen({ session, onOk }: { session: Session; onOk: () => void }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const submit = async (c: string) => {
    if (c.length !== 6 || busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await verifyCode(c);
      if (r === 'ok') {
        await unlock(session);
        onOk();
        return;
      }
      setMsg(MSG[r] ?? 'Das hat nicht geklappt.');
      setCode('');
    } catch {
      setMsg('Keine Verbindung. Für die Anmeldung braucht es Internet.');
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  return (
    <div className="login">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(code);
        }}
      >
        <span className="wordmark" style={{ fontSize: 40, marginBottom: 4 }}>
          Fude
        </span>
        <h1 className="serif" style={{ fontSize: 28 }}>
          Code vom Handy
        </h1>
        <p style={{ margin: '0 0 8px', color: 'var(--mute)', fontSize: 14 }}>
          Öffne Fude auf deinem Handy und tippe auf die Glocke. Dort steht diese Anmeldung; tippe auf „Code zeigen“ und
          gib die 6 Ziffern hier ein.
        </p>
        <input
          ref={input}
          className="field code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          aria-label="6-stelliger Code"
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(v);
            if (v.length === 6) submit(v);
          }}
          disabled={busy}
        />
        {msg && <p className="err" role="alert" style={{ margin: 0 }}>{msg}</p>}
        <button className="btn dark" type="submit" disabled={busy || code.length !== 6} style={{ height: 44, justifyContent: 'center' }}>
          Anmelden
        </button>
        <button
          className="btn"
          type="button"
          style={{ justifyContent: 'center' }}
          onClick={async () => {
            setMsg('');
            const g = await openSession(session);
            if (g === 'ok') {
              await unlock(session);
              onOk();
            } else setMsg('Anfrage ist am Handy. Lass dir dort einen Code anzeigen.');
          }}
        >
          Anfrage erneut senden
        </button>
        <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={() => signOut()}>
          Abbrechen und abmelden
        </button>
      </form>
    </div>
  );
}
