import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { authStatus, openSession, signOut, unlock, verifyCode } from '../lib/sync';

const MSG: Record<string, string> = {
  wrong: 'Der Code stimmt nicht. Noch ein Versuch.',
  locked: 'Zweimal falsch. Lass dir einen neuen Code anzeigen.',
  expired: 'Der Code ist abgelaufen. Lass dir einen neuen anzeigen.',
  rejected: 'Diese Anmeldung wurde auf einem anderen Gerät abgelehnt. Schick eine neue Anfrage, wenn du das warst.',
  missing: 'Keine Anfrage gefunden. Melde dich bitte neu an.'
};

/** Zweiter Faktor: Code aus der Fude-App am Handy eingeben. */
export function CodeScreen({ session, onOk }: { session: Session; onOk: () => void }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const [rejected, setRejected] = useState(false);

  useEffect(() => input.current?.focus(), []);

  // Alle 3 Sekunden nachsehen, ob die Anfrage woanders abgelehnt (oder freigegeben) wurde
  useEffect(() => {
    if (rejected) return;
    let alive = true;
    const t = setInterval(async () => {
      const st = await authStatus().catch(() => null);
      if (!alive || !st) return;
      if (st === 'rejected') {
        setRejected(true);
        setMsg(MSG.rejected);
        setCode('');
      } else if (st === 'ok') {
        await unlock(session);
        onOk();
      }
    }, 3000);
    return () => ((alive = false), clearInterval(t));
  }, [rejected]);

  const resend = async () => {
    setMsg('');
    const g = await openSession(session);
    if (g === 'ok') {
      await unlock(session);
      onOk();
    } else {
      setRejected(false);
      setMsg('Neue Anfrage ist unterwegs. Lass dir auf einem angemeldeten Gerät den Code zeigen.');
      input.current?.focus();
    }
  };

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
          {rejected ? 'Anmeldung abgelehnt' : 'Code bestätigen'}
        </h1>
        <p style={{ margin: '0 0 8px', color: 'var(--mute)', fontSize: 14 }}>
          {rejected
            ? 'Auf einem deiner Geräte wurde diese Anmeldung abgelehnt. Warst du das selbst, schick einfach eine neue Anfrage.'
            : 'Öffne Fude auf einem Gerät, auf dem du schon angemeldet bist (Handy oder Rechner). Im Eingang steht diese Anmeldung; tippe auf „Code zeigen“ und gib die 6 Ziffern hier ein.'}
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
          disabled={busy || rejected}
        />
        {msg && (
          <p className="err" role="alert" style={{ margin: 0 }}>
            {msg}
          </p>
        )}
        {rejected ? (
          <button className="btn dark" type="button" onClick={resend} style={{ height: 44, justifyContent: 'center' }}>
            Neue Anfrage senden
          </button>
        ) : (
          <button className="btn dark" type="submit" disabled={busy || code.length !== 6} style={{ height: 44, justifyContent: 'center' }}>
            Anmelden
          </button>
        )}
        {!rejected && (
          <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={resend}>
            Anfrage erneut senden
          </button>
        )}
        <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={() => signOut()}>
          Abbrechen und abmelden
        </button>
      </form>
    </div>
  );
}
