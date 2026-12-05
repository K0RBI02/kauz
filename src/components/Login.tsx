import { useState } from 'react';
import { supabase } from '../lib/sync';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');

  const signIn = async () => {
    setMsg('Melde an …');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setMsg(error ? `Fehler: ${error.message}` : '');
  };

  const signUp = async () => {
    setMsg('Registriere …');
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) setMsg(`Fehler: ${error.message}`);
    else if (!data.session) setMsg('Konto angelegt – bitte E-Mail bestätigen und dann anmelden.');
    else setMsg('');
  };

  const busy = msg.endsWith('…');
  return (
    <div className="login">
      <form onSubmit={(e) => (e.preventDefault(), signIn())}>
        <span className="wordmark" style={{ fontSize: 40, marginBottom: 12 }}>
          Fude
        </span>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--mute)' }}>
          E-Mail
          <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--mute)' }}>
          Passwort
          <input
            className="field"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <button className="btn dark" type="submit" disabled={busy} style={{ height: 44, justifyContent: 'center', marginTop: 8 }}>
          Anmelden
        </button>
        <button className="btn" type="button" disabled={busy} onClick={signUp} style={{ justifyContent: 'center' }}>
          Konto anlegen
        </button>
        {msg && <p className={msg.startsWith('Fehler') ? 'err' : ''} style={{ margin: 0, fontSize: 13 }}>{msg}</p>}
      </form>
    </div>
  );
}
