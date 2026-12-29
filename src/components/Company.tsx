import { useEffect, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { adminChosen, chooseAdmin, dropCompanyWish, forgetJoin, foundCompany, inviteInfo, joinCompany, myCompany, useJoin } from '../lib/company';
import { signOut } from '../lib/sync';
import { go } from '../ui/hooks';
import { Splash } from './Splash';
import { Wordmark } from './Wordmark';

const explain = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  if (/fetch|network|load failed/i.test(m)) return 'Keine Verbindung. Dafür braucht es Internet.';
  if (/could not find the function/i.test(m)) return 'Der Server kennt Firmen noch nicht (015_companies.sql fehlt).';
  return m;
};

function Card({ title, email, children }: { title: string; email: string; children: ReactNode }) {
  return (
    <div className="login">
      <form className="tfa" onSubmit={(e) => e.preventDefault()}>
        <Wordmark style={{ fontSize: 34, marginBottom: 6 }} />
        <h1 className="serif" style={{ fontSize: 28 }}>
          {title}
        </h1>
        <p className="tfa-who">{email}</p>
        {children}
      </form>
    </div>
  );
}

/** Right after signing in: founding a company, joining one, or the way to the administration. */
export function CompanyEntry({ user, children }: { user: User; children: ReactNode }) {
  const join = useJoin();
  const [wish, setWish] = useState(() => String(user.user_metadata?.company ?? '').trim());
  useEffect(() => {
    if (adminChosen()) go('#/admin');
    chooseAdmin(false);
  }, []);
  if (wish) return <Found name={wish} email={user.email ?? ''} onDone={() => setWish('')} />;
  if (join) return <Join key={join} token={join} email={user.email ?? ''} />;
  return children;
}

function Found({ name, email, onDone }: { name: string; email: string; onDone: () => void }) {
  const [err, setErr] = useState('');
  const run = () => {
    setErr('');
    foundCompany(name).then(
      () => {
        go('#/admin');
        onDone();
      },
      (e) => setErr(explain(e))
    );
  };
  useEffect(run, []);
  if (!err) return <Splash />;
  return (
    <Card title={`„${name}“ einrichten`} email={email}>
      <p className="err" role="alert" style={{ margin: 0 }}>
        {err}
      </p>
      <button className="btn dark tfa-main" type="button" onClick={run}>
        Noch einmal versuchen
      </button>
      <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={() => dropCompanyWish().then(onDone, (e) => setErr(explain(e)))}>
        Ohne Firma weiter
      </button>
    </Card>
  );
}

function Join({ token, email }: { token: string; email: string }) {
  const [info, setInfo] = useState<{ name: string; external: boolean } | null>();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => {
    setErr('');
    inviteInfo(token).then(
      async (i) => {
        // Opened again after joining
        if (!i && (await myCompany().catch(() => null))) return forgetJoin();
        setInfo(i);
      },
      (e) => setErr(explain(e))
    );
  };
  useEffect(load, []);

  if (info === undefined && !err) return <Splash />;
  if (!info)
    return (
      <Card title="Einladung" email={email}>
        <p className="tfa-txt">
          {err || 'Diese Einladung gilt nicht (mehr), oder sie ist für eine andere E-Mail-Adresse. Bitte die Administration um einen neuen Link.'}
        </p>
        {err && (
          <button className="btn dark tfa-main" type="button" onClick={load}>
            Noch einmal versuchen
          </button>
        )}
        <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={() => signOut()}>
          Anderes Konto nehmen
        </button>
        <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={forgetJoin}>
          Ohne Einladung weiter
        </button>
      </Card>
    );
  return (
    <Card title={`${info.name} lädt dich ein`} email={email}>
      <p className="tfa-txt">
        Das wird ein Firmenkonto{info.external ? ' für Externe' : ''}. Es gehört der Firma: Auch „Privat“ wird gelöscht, wenn du die Firma verlässt.
      </p>
      {err && (
        <p className="err" role="alert" style={{ margin: 0 }}>
          {err}
        </p>
      )}
      <button
        className="btn dark tfa-main"
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setErr('');
          joinCompany(token)
            .then(forgetJoin, (e) => setErr(explain(e)))
            .finally(() => setBusy(false));
        }}
      >
        Beitreten
      </button>
      <button className="btn" type="button" style={{ justifyContent: 'center' }} onClick={forgetJoin}>
        Nicht beitreten
      </button>
    </Card>
  );
}

export function Blocked({ email }: { email: string }) {
  return (
    <Card title="Dieses Konto ist gesperrt" email={email}>
      <p className="tfa-txt">Wende dich an die Administration deiner Firma.</p>
      <button className="btn dark tfa-main" type="button" onClick={() => signOut()}>
        Abmelden
      </button>
    </Card>
  );
}
