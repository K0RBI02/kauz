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

  return (
    <form onSubmit={(e) => (e.preventDefault(), signIn())}>
      <h1>Kladde</h1>
      <p>
        <label>
          E-Mail<br />
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
      </p>
      <p>
        <label>
          Passwort<br />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
      </p>
      <button type="submit">Anmelden</button>{' '}
      <button type="button" onClick={signUp}>
        Konto anlegen
      </button>
      <p>{msg}</p>
    </form>
  );
}
