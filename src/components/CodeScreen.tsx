import { useEffect, useRef, useState } from 'react';
import { Wordmark } from './Wordmark';
import type { Session } from '@supabase/supabase-js';
import { myRequest, openSession, redeemRecoveryCode, renewRequest, signOut, supabase, trustThisDevice, unlock, verifyCode } from '../lib/sync';

type Method = 'device' | 'app' | 'recovery';

/**
 * Zweiter Faktor beim Anmelden, wie man es von großen Anbietern kennt:
 * auf einem angemeldeten Gerät die angezeigte Zahl antippen, Code aus der Authenticator-App
 * oder Wiederherstellungscode. Optional: diesem Gerät 30 Tage vertrauen.
 */
export function CodeScreen({ session }: { session: Session }) {
  const [method, setMethod] = useState<Method>('device');
  const [factor, setFactor] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [trust, setTrust] = useState(true);
  const [req, setReq] = useState<{ status: string; num?: number | null } | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [val, setVal] = useState('');
  const [typeCode, setTypeCode] = useState(false);
  const [offline, setOffline] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  // Authenticator-App eingerichtet? Dann als erste Wahl anbieten
  useEffect(() => {
    supabase.auth.mfa
      .listFactors()
      .then(({ data }) => {
        const f = data?.totp?.find((x) => x.status === 'verified');
        if (f) setFactor(f.id);
      })
      .catch(() => undefined);
  }, []);

  const finish = async () => {
    if (done.current) return;
    done.current = true;
    // Approve the session first: after an authenticator code it isn't yet, and without that there is no trust token
    const g = await openSession(session);
    if (g !== 'ok') {
      done.current = false;
      setMsg('Freigegeben, aber der Server antwortet nicht. Versuch es gleich noch einmal.');
      return;
    }
    if (trust) await trustThisDevice(session.user.id).catch(() => undefined);
    await unlock(session);
  };

  // Stand der Anfrage alle 2,5 Sekunden (bestätigt oder abgelehnt auf einem anderen Gerät)
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const r = await myRequest().catch(() => null);
      if (!alive) return;
      setOffline(!r);
      if (!r) return;
      setReq(r);
      if (r.status === 'ok') finish();
      // There was no connection while signing in, so the server doesn't know about it yet
      else if (r.status === 'missing' && (await openSession(session)) === 'ok') finish();
    };
    poll();
    const t = setInterval(poll, 2500);
    return () => ((alive = false), clearInterval(t));
  }, []);

  useEffect(() => {
    setVal('');
    setMsg('');
    if (method !== 'device') setTimeout(() => input.current?.focus(), 30);
  }, [method]);

  const submit = async () => {
    const c = val.trim();
    if (busy || !c) return;
    setBusy(true);
    setMsg('');
    try {
      if (method === 'app' && factor) {
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor, code: c });
        if (error) {
          setMsg(/invalid|expired/i.test(error.message) ? 'Der Code stimmt nicht. Nimm den aktuellen aus der App.' : error.message);
          setVal('');
          return;
        }
        await finish();
      } else if (method === 'recovery') {
        const r = await redeemRecoveryCode(c);
        if (r === 'ok') return void (await finish());
        setMsg(
          r === 'wrong'
            ? 'Diesen Wiederherstellungscode gibt es nicht oder er wurde schon benutzt.'
            : r === 'locked'
              ? 'Zu viele Fehlversuche. Melde dich ab und neu an.'
              : 'Keine Anfrage gefunden. Melde dich bitte neu an.'
        );
      } else if (method === 'device') {
        // Alte Anfrage ohne Zahl: 6-stelliger Code vom anderen Gerät
        const r = await verifyCode(c);
        if (r === 'ok') return void (await finish());
        setMsg(r === 'wrong' ? 'Der Code stimmt nicht.' : 'Lass dir einen neuen Code anzeigen.');
        setVal('');
      }
    } catch (e) {
      setMsg(
        /could not find the function/i.test(String((e as Error).message))
          ? 'Das kann der Server noch nicht (010_two_factor.sql fehlt).'
          : 'Keine Verbindung. Für die Anmeldung braucht es Internet.'
      );
    } finally {
      setBusy(false);
    }
  };

  const renew = async () => {
    setMsg('');
    try {
      await renewRequest();
      setReq(await myRequest());
    } catch {
      // Server ohne 010: alte Variante
      const g = await openSession(session);
      if (g === 'ok') return void (await unlock(session));
      setReq(await myRequest());
    }
  };

  const rejected = req?.status === 'rejected';
  const legacy = (typeCode || (req && req.num == null && req.status !== 'missing')) && !rejected;

  const options: [Method, string, string][] = [
    ['device', 'Auf einem anderen Gerät bestätigen', 'Handy oder Rechner, auf dem du angemeldet bist'],
    ...(factor ? ([['app', 'Code aus der Authenticator-App', '6 Ziffern, ändern sich alle 30 Sekunden']] as [Method, string, string][]) : []),
    ['recovery', 'Wiederherstellungscode', 'Einer der 10 Codes, die du dir gesichert hast']
  ];

  return (
    <div className="login">
      <form
        className="tfa"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Wordmark style={{ fontSize: 34, marginBottom: 6 }} />
        <h1 className="serif" style={{ fontSize: 28 }}>
          {picking ? 'Wie möchtest du bestätigen?' : 'Bestätige, dass du es bist'}
        </h1>
        <p className="tfa-who">{session.user.email}</p>

        {picking ? (
          <div className="tfa-opts" role="list">
            {options.map(([k, l, h]) => (
              <button
                key={k}
                type="button"
                role="listitem"
                className="tfa-opt"
                aria-current={k === method}
                onClick={() => (setMethod(k), setPicking(false), setTypeCode(false))}
              >
                <span className="tfa-ol">{l}</span>
                <span className="tfa-oh">{h}</span>
              </button>
            ))}
          </div>
        ) : method === 'device' ? (
          rejected ? (
            <>
              <p className="tfa-txt">Diese Anmeldung wurde auf einem deiner Geräte abgelehnt. Warst du das selbst, schick einfach eine neue Anfrage.</p>
              <button className="btn dark tfa-main" type="button" onClick={renew}>
                Neue Anfrage senden
              </button>
            </>
          ) : legacy ? (
            <>
              <p className="tfa-txt">Öffne Kauz auf einem angemeldeten Gerät, tippe dort im Eingang auf „Code zeigen“ und gib die 6 Ziffern hier ein.</p>
              <input
                ref={input}
                className="field code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={val}
                aria-label="6-stelliger Code"
                onChange={(e) => setVal(e.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={busy}
              />
              <button className="btn dark tfa-main" type="submit" disabled={busy || val.length !== 6}>
                Weiter
              </button>
              {typeCode && req?.num != null && (
                <button type="button" className="tfa-link" style={{ alignSelf: 'center' }} onClick={() => setTypeCode(false)}>
                  Zurück zur Zahl
                </button>
              )}
            </>
          ) : (
            <>
              <p className="tfa-txt">
                Öffne Kauz auf deinem Handy oder einem anderen angemeldeten Gerät. Im Eingang steht diese Anmeldung, tippe dort diese Zahl an:
              </p>
              <p className="tfa-num" aria-live="polite">
                {req?.num ?? '··'}
              </p>
              <p className="tfa-wait">
                <span className="tfa-dot" aria-hidden="true" /> {offline ? 'Keine Verbindung. Zum Bestätigen braucht es Internet.' : 'Warte auf Bestätigung …'}
              </p>
              <button
                type="button"
                className="tfa-link"
                style={{ alignSelf: 'center' }}
                onClick={() => (setTypeCode(true), setTimeout(() => input.current?.focus(), 30))}
              >
                Dort steht „Code zeigen“? Code hier eingeben
              </button>
            </>
          )
        ) : (
          <>
            <p className="tfa-txt">
              {method === 'app'
                ? 'Öffne deine Authenticator-App (z. B. Google Authenticator, Microsoft Authenticator, 1Password) und gib den Code für Kauz ein.'
                : 'Gib einen deiner Wiederherstellungscodes ein. Jeder Code funktioniert nur einmal.'}
            </p>
            <input
              ref={input}
              className={method === 'app' ? 'field code' : 'field'}
              inputMode={method === 'app' ? 'numeric' : 'text'}
              autoComplete="one-time-code"
              maxLength={method === 'app' ? 6 : 14}
              value={val}
              placeholder={method === 'app' ? '' : 'xxxxx-xxxxx'}
              aria-label={method === 'app' ? '6-stelliger Code' : 'Wiederherstellungscode'}
              onChange={(e) => {
                const v = method === 'app' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value;
                setVal(v);
              }}
              disabled={busy}
            />
            <button className="btn dark tfa-main" type="submit" disabled={busy || (method === 'app' ? val.length !== 6 : val.trim().length < 10)}>
              Weiter
            </button>
          </>
        )}

        {msg && (
          <p className="err" role="alert" style={{ margin: 0 }}>
            {msg}
          </p>
        )}

        {!picking && (
          <label className="tfa-trust">
            <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
            <span>
              Diesem Gerät vertrauen
              <small>30 Tage lang hier nicht mehr fragen</small>
            </span>
          </label>
        )}

        <div className="tfa-links">
          <button type="button" className="tfa-link" onClick={() => setPicking(!picking)}>
            {picking ? 'Zurück' : 'Andere Möglichkeit wählen'}
          </button>
          <button type="button" className="tfa-link" onClick={() => signOut()}>
            Abbrechen und abmelden
          </button>
        </div>
      </form>
    </div>
  );
}
