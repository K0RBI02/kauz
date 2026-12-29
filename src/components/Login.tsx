import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Wordmark } from './Wordmark';
import { chooseAdmin, forgetJoin, hasCompanies, openJoinLink, useJoin } from '../lib/company';
import { closeReset, confirmReset, finishReset, requestedHere, requestReset, startReset } from '../lib/reset';
import { supabase } from '../lib/sync';
import { toast } from '../ui/hooks';

/** up: registering, admin: administration of a company, join: pasting an invitation, sent: waiting for the link from the email, new: choosing the new password */
type Mode = 'in' | 'up' | 'admin' | 'join' | 'mail' | 'sent' | 'new';

function explain(e: { message?: string; status?: number } | null | undefined): string {
  const m = e?.message ?? '';
  if (m === 'kein Einladungslink') return 'Das ist kein Einladungslink. Er beginnt mit kauz://join/ und muss vollständig sein.';
  if (/invalid login credentials/i.test(m)) return 'E-Mail oder Passwort stimmt nicht.';
  if (/not confirmed/i.test(m)) return 'Öffne zuerst den Link in der Bestätigungs-E-Mail.';
  if (/already registered/i.test(m)) return 'Mit dieser E-Mail gibt es schon ein Konto.';
  if (/invalid totp/i.test(m)) return 'Der Code aus der Authenticator-App stimmt nicht.';
  if (/otp_expired|expired|invalid.*(token|link)|(token|link).*invalid/i.test(m))
    return 'Der Link oder Code stimmt nicht oder ist abgelaufen. Lass dir eine neue E-Mail schicken.';
  if (/different from the old/i.test(m)) return 'Das ist dein bisheriges Passwort. Nimm ein neues.';
  if (/password/i.test(m) && /(\d+) characters/.test(m)) return `Das Passwort braucht mindestens ${/(\d+) characters/.exec(m)![1]} Zeichen.`;
  if (/weak|password should/i.test(m)) return 'Das Passwort ist zu einfach.';
  if (/email rate limit/i.test(m)) return 'Gerade gehen keine E-Mails mehr raus. Versuch es in einer Stunde noch einmal.';
  if (e?.status === 429 || /security purposes/i.test(m)) return 'Zu viele Versuche. Warte eine Minute und versuch es noch einmal.';
  if (/fetch|network|load failed/i.test(m)) return 'Keine Verbindung. Dafür braucht es Internet.';
  return `Fehler: ${m || 'unbekannt'}`;
}

function Field({ label, ...rest }: { label: string } & ComponentProps<'input'>) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--mute)' }}>
      {label}
      <input className="field" {...rest} />
    </label>
  );
}

/** `signedIn`: email of the account that is signed in, when a link for a new password was opened. */
export function Login({ resetLink, signedIn }: { resetLink: string | null; signedIn: string | null }) {
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [proof, setProof] = useState('');
  const [reset, setReset] = useState<{ email: string; factor: string | null } | null>(null);
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [bad, setBad] = useState(false);
  const [firm, setFirm] = useState(false);
  const [company, setCompany] = useState('');
  const [companies, setCompanies] = useState(false);
  const join = useJoin();
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => first.current?.focus(), [mode]);
  useEffect(() => {
    hasCompanies().then(setCompanies);
  }, []);

  const say = (text: string, error = true) => {
    setMsg(text);
    setBad(error && !!text);
  };
  const step = async (f: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    say('');
    try {
      const m = await f();
      if (m) say(m, false);
    } catch (e) {
      say(explain(e as Error));
    } finally {
      setBusy(false);
    }
  };
  const show = (next: Mode) => {
    say('');
    setPassword('');
    setProof('');
    setTotp('');
    setMode(next);
  };

  const signIn = () =>
    step(async () => {
      chooseAdmin(mode === 'admin');
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        chooseAdmin(false);
        throw error;
      }
    });

  const signUp = () =>
    step(async () => {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        ...(firm && !join && companies ? { options: { data: { company: company.trim() } } } : {})
      });
      if (error) throw error;
      if (!data.session) {
        show('in');
        return 'Konto angelegt. Öffne den Link in der E-Mail und melde dich dann an.';
      }
    });

  const readInvite = () =>
    step(async () => {
      if (!openJoinLink(proof)) throw new Error('kein Einladungslink');
      show('up');
    });

  const sendMail = () =>
    step(async () => {
      await requestReset(email.trim());
      show('sent');
    });

  const check = (input: string) =>
    step(async () => {
      if (mode === 'in') show('mail'); // where to go on if the link has expired
      const r = await startReset(input, email.trim());
      setReset(r);
      setEmail(r.email);
      show('new');
    });
  useEffect(() => {
    if (resetLink) check(resetLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetLink]);

  const saveNew = () =>
    step(async () => {
      const r = reset!;
      if (r.factor) {
        await confirmReset(r.factor, totp.trim());
        setReset({ ...r, factor: null });
      }
      await finishReset(password);
      if (r.email === signedIn || requestedHere(r.email)) {
        const { error } = await supabase.auth.signInWithPassword({ email: r.email, password });
        if (!error) return closeReset();
      }
      closeReset();
      show('in');
      if (signedIn) setTimeout(() => toast('Passwort gespeichert.'), 300);
      else return 'Passwort gespeichert. Melde dich jetzt damit an.';
    });

  const back = () => {
    closeReset();
    chooseAdmin(false);
    show('in');
  };

  const send = { in: signIn, admin: signIn, up: signUp, join: readInvite, mail: sendMail, sent: () => check(proof), new: saveNew }[mode];
  const account = mode === 'in' || mode === 'up' || mode === 'admin';
  return (
    <div className="login">
      <form onSubmit={(e) => (e.preventDefault(), send())}>
        <Wordmark style={{ fontSize: 34, marginBottom: 14 }} />
        {mode === 'admin' && <p className="login-p">Administration: Hier verwaltest du Leute, Gruppen und Regeln deiner Firma.</p>}
        {mode === 'join' && <p className="login-p">Füg den Link ein, den du von der Administration deiner Firma bekommen hast.</p>}
        {join && (mode === 'in' || mode === 'up') && (
          <p className="login-p" role="status">
            Du hast eine Einladung in eine Firma geöffnet. {mode === 'up' ? 'Leg dafür ein Konto' : 'Melde dich'} mit der E-Mail-Adresse an, an die sie ging.
          </p>
        )}
        {mode === 'up' && companies && !join && (
          <>
            <div className="set-seg login-seg" role="radiogroup" aria-label="Wofür nutzt du Kauz?">
              {([false, true] as const).map((f) => (
                <button key={String(f)} type="button" role="radio" aria-checked={firm === f} onClick={() => setFirm(f)}>
                  {f ? 'Unternehmen' : 'Privatperson'}
                </button>
              ))}
            </div>
            {firm && (
              <>
                <p className="login-p">
                  Du richtest die Firma ein und übernimmst ihre Administration. Mitarbeiter lädst du danach ein. Wurdest du selbst eingeladen, nimm den
                  Einladungslink.
                </p>
                <Field
                  label="Name der Firma"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  maxLength={100}
                  autoComplete="organization"
                  required
                />
              </>
            )}
          </>
        )}
        {mode === 'mail' && <p className="login-p">Wir schicken dir eine E-Mail mit einem Link, über den du ein neues Passwort festlegst.</p>}
        {mode === 'sent' && (
          <p className="login-p">
            Wenn es ein Konto mit <b>{email.trim()}</b> gibt, ist die E-Mail unterwegs. Öffne den Link darin auf diesem Gerät, dann geht es hier weiter. Sieh
            auch im Spam nach.
          </p>
        )}
        {mode === 'new' && (
          <p className="login-p">
            Neues Passwort für <b>{reset?.email}</b>
          </p>
        )}
        {(account || mode === 'mail') && (
          <Field label="E-Mail" ref={first} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        )}
        {account && (
          <Field
            label="Passwort"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'up' ? 'new-password' : 'current-password'}
            required
          />
        )}
        {mode === 'join' && <Field label="Einladungslink" ref={first} value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="off" required />}
        {mode === 'sent' && (
          <Field
            label="Klappt das nicht? Dann füg den Link oder Code aus der E-Mail hier ein."
            autoComplete="one-time-code"
            value={proof}
            onChange={(e) => setProof(e.target.value)}
            required
          />
        )}
        {mode === 'new' && (
          <>
            <Field
              label="Neues Passwort"
              ref={first}
              type="password"
              autoComplete="new-password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {reset?.factor && (
              <Field
                label="Code aus der Authenticator-App"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
                required
              />
            )}
          </>
        )}
        <button className="btn dark" type="submit" disabled={busy} style={{ height: 44, justifyContent: 'center', marginTop: 8 }}>
          {
            {
              in: 'Anmelden',
              admin: 'Zur Administration',
              up: 'Konto anlegen',
              join: 'Weiter',
              mail: 'E-Mail schicken',
              sent: 'Weiter',
              new: 'Passwort speichern'
            }[mode]
          }
        </button>
        {mode === 'in' && (
          <button className="btn" type="button" disabled={busy} onClick={() => show('up')} style={{ justifyContent: 'center' }}>
            Konto anlegen
          </button>
        )}
        <div className="tfa-links">
          {mode === 'in' ? (
            <button type="button" className="tfa-link" onClick={() => show('mail')}>
              Passwort vergessen?
            </button>
          ) : (
            <button type="button" className="tfa-link" onClick={back}>
              {signedIn ? 'Abbrechen' : 'Zurück zur Anmeldung'}
            </button>
          )}
          {companies && !join && (mode === 'in' || mode === 'up') && (
            <button type="button" className="tfa-link" onClick={() => show('join')}>
              Einladung einlösen
            </button>
          )}
          {join && (mode === 'in' || mode === 'up') && (
            <button type="button" className="tfa-link" onClick={forgetJoin}>
              Einladung verwerfen
            </button>
          )}
          {companies && mode === 'in' && !join && (
            <button type="button" className="tfa-link" onClick={() => show('admin')}>
              Administration
            </button>
          )}
          {mode === 'sent' && (
            <button type="button" className="tfa-link" disabled={busy} onClick={sendMail}>
              E-Mail noch einmal schicken
            </button>
          )}
        </div>
        {msg && (
          <p className={bad ? 'err' : ''} role={bad ? 'alert' : 'status'} style={{ margin: 0, fontSize: 13 }}>
            {msg}
          </p>
        )}
      </form>
    </div>
  );
}
