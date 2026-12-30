// Eingang: Anfragen, die auf eine Entscheidung warten (Team-Einladungen, Anmelde-Codes für andere Geräte)
import { useEffect, useState } from 'react';
import { answerTeamInvite, approveRequest, issueCode, myTeamInvites, rejectRequest, type MyInvite } from '../lib/team';
import { answerConnect, useConnectRequest, type ConnectRequest } from '../lib/agent';
import { deviceName } from '../lib/sync';
import { useGroupNotices, type Notice } from './group';
import { ago, toast, ts, useWatch } from './hooks';

type AuthReq = { id: string; device: string; created_at: string; num?: number | null };

/** Drei Zahlen zum Antippen: die richtige und zwei andere, fest pro Anfrage gemischt. */
export function numChoices(id: string, num: number): number[] {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const out = new Set<number>([num]);
  let k = h;
  while (out.size < 3) {
    k = Math.imul(k ^ (k >>> 13), 1274126177) >>> 0;
    out.add(10 + (k % 90));
  }
  const arr = [...out];
  const shift = h % 3;
  return [...arr.slice(shift), ...arr.slice(0, shift)];
}

/** Anmeldung bestätigen: richtige Zahl antippen. Falsch = abgelehnt (Schutz gegen Anfragen-Flut). */
export async function pickNumber(id: string, n: number) {
  const r = await approveRequest(id, n);
  toast(
    r === 'ok'
      ? 'Bestätigt. Das andere Gerät ist jetzt angemeldet.'
      : r === 'wrong'
        ? 'Falsche Zahl. Die Anmeldung wurde sicherheitshalber abgelehnt.'
        : 'Die Anfrage gibt es nicht mehr.'
  );
}

export type Req = { key: string; type: 'team'; inv: MyInvite } | { key: string; type: 'login'; req: AuthReq } | { key: string; type: 'agent'; con: ConnectRequest } | { key: string; type: 'notice'; note: Notice; read: () => void };

const ROLE: Record<string, string> = { owner: 'verwalten', editor: 'bearbeiten', viewer: 'kommentieren' };

/** Offene Anfragen an mich. Team-Einladungen kommen vom Server (minütlich und beim Zurückkommen ins Fenster). */
export function useRequests(userId: string): { items: Req[]; reload: () => void } {
  const [invites, setInvites] = useState<MyInvite[]>([]);
  const reload = () =>
    myTeamInvites()
      .then(setInvites)
      .catch(() => undefined);
  useEffect(() => {
    reload();
    const t = setInterval(reload, 60000);
    const f = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', f);
    window.addEventListener('focus', f);
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', f), window.removeEventListener('focus', f));
  }, [userId]);

  const notices = useGroupNotices(userId);
  const con = useConnectRequest();

  const reqs = useWatch<AuthReq>(
    "SELECT id, device, created_at, num FROM auth_reqs WHERE user_id = ? AND status IN ('pending', 'shown', 'locked') ORDER BY created_at DESC",
    [userId]
  );
  // Eigene Test-Anfrage und Anfragen älter als 10 Minuten nicht anbieten
  const mine = `${deviceName()} · Test`;
  const logins = reqs.filter((r) => r.device !== mine && Date.now() - ts(r.created_at) < 10 * 60000);

  return {
    items: [
      ...(con ? [{ key: 'c' + con.id, type: 'agent' as const, con }] : []),
      ...logins.map((req) => ({ key: 'a' + req.id, type: 'login' as const, req })),
      ...invites.map((inv) => ({ key: 'i' + inv.id, type: 'team' as const, inv })),
      ...notices.items.map((note) => ({ key: 'n' + note.key, type: 'notice' as const, note, read: () => notices.read(note.key) }))
    ],
    reload
  };
}

/** Eine Anfrage als Zeile im Eingang (Startseite: desktop, Handy: mobile). */
export function RequestRow({ r, reload, mobile }: { r: Req; reload: () => void; mobile?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => (Date.now() > code.until ? setCode(null) : tick((n) => n + 1)), 500);
    return () => clearInterval(t);
  }, [code]);

  const run = async (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
    } catch (e) {
      const m = String((e as Error).message);
      toast(/could not find the function/i.test(m) ? 'Dafür fehlt auf dem Server noch die Datei 008_team_accept.sql.' : `Das hat nicht geklappt: ${m}`);
    } finally {
      setBusy(false);
    }
  };

  let lead: string, text: string, meta: string, acts: React.ReactNode;
  if (r.type === 'agent') {
    const { con } = r;
    lead = con.name;
    text = 'möchte sich mit deinem Kauz verbinden';
    meta = `Nur bestätigen, wenn du das gerade selbst gestartet hast · zurück zu ${con.host}`;
    acts = (
      <>
        <button className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn'} disabled={busy} onClick={() => run(() => answerConnect(con, false).then(() => toast('Abgelehnt.')))}>
          Ablehnen
        </button>
        <button
          className={mobile ? 'm-tap m-rq-b dark' : 'kb st-sbtn dark'}
          disabled={busy}
          onClick={() => run(() => answerConnect(con, true).then(() => toast(`${con.name} ist verbunden.`)))}
        >
          Verbinden
        </button>
      </>
    );
  } else if (r.type === 'notice') {
    lead = r.note.who || 'Jemand';
    text = `aus der Administration ist jetzt in „${r.note.group}“`;
    meta = ago(r.note.at);
    acts = (
      <button className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn'} onClick={r.read}>
        Gelesen
      </button>
    );
  } else if (r.type === 'team') {
    const who = r.inv.inviter.split(/[\s@]/)[0] || 'Jemand';
    lead = who;
    text = `lädt dich ins Team „${r.inv.team}“ ein`;
    meta = `Du kannst dort ${ROLE[r.inv.role] ?? 'mitarbeiten'} · ${ago(r.inv.created_at)}`;
    acts = (
      <>
        <button
          className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn'}
          disabled={busy}
          onClick={() => run(() => answerTeamInvite(r.inv.id, false).then(() => (toast('Einladung abgelehnt.'), reload())))}
        >
          Ablehnen
        </button>
        <button
          className={mobile ? 'm-tap m-rq-b dark' : 'kb st-sbtn dark'}
          disabled={busy}
          onClick={() =>
            run(() => answerTeamInvite(r.inv.id, true).then(() => (toast(`Du bist jetzt im Team „${r.inv.team}“. Es erscheint gleich links.`), reload())))
          }
        >
          Beitreten
        </button>
      </>
    );
  } else if (r.req.num != null) {
    lead = 'Anmeldung';
    text = `auf ${r.req.device || 'einem neuen Gerät'}`;
    meta = `Warst du das? Tippe die Zahl, die dort steht · ${ago(r.req.created_at)}`;
    const num = r.req.num;
    acts = (
      <>
        <button
          className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn danger'}
          disabled={busy}
          onClick={() => run(() => rejectRequest(r.req.id).then(() => toast('Abgelehnt. Das andere Gerät bleibt abgemeldet.')))}
        >
          Nein
        </button>
        {numChoices(r.req.id, num).map((n) => (
          <button key={n} className={mobile ? 'm-tap m-rq-b rq-num' : 'kb st-sbtn rq-num'} disabled={busy} onClick={() => run(() => pickNumber(r.req.id, n))}>
            {n}
          </button>
        ))}
      </>
    );
  } else if (code) {
    lead = code.code.slice(0, 3) + ' ' + code.code.slice(3);
    text = 'dort eingeben';
    meta = `${r.req.device || 'Ein Gerät'} · noch ${Math.max(0, Math.ceil((code.until - Date.now()) / 1000))} Sekunden`;
    acts = (
      <button className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn'} onClick={() => setCode(null)}>
        Fertig
      </button>
    );
  } else {
    lead = 'Anmeldung';
    text = `auf ${r.req.device || 'einem neuen Gerät'} angefragt`;
    meta = `Warst du das? · ${ago(r.req.created_at)}`;
    acts = (
      <>
        <button
          className={mobile ? 'm-tap m-rq-b' : 'kb st-sbtn'}
          disabled={busy}
          onClick={() => run(() => rejectRequest(r.req.id).then(() => toast('Abgelehnt. Es wurde kein Code erzeugt.')))}
        >
          Ablehnen
        </button>
        <button
          className={mobile ? 'm-tap m-rq-b dark' : 'kb st-sbtn dark'}
          disabled={busy}
          onClick={() => run(async () => setCode({ code: await issueCode(r.req.id), until: Date.now() + 30000 }))}
        >
          Code zeigen
        </button>
      </>
    );
  }

  const isCode = r.type === 'login' && !!code;
  if (mobile)
    return (
      <div className="m-feed m-rq">
        <span className="m-feed-tx">
          <span className="m-feed-t">
            <span className={isCode ? 'rq-otp' : undefined} style={{ fontWeight: 600 }}>
              {lead}
            </span>{' '}
            {text}
          </span>
          <span className="m-feed-m">{meta}</span>
        </span>
        <span className="m-rq-acts">{acts}</span>
      </div>
    );
  return (
    <div className="row ib-row rq-row">
      <span className="ic">
        {r.type !== 'login' ? (
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <circle cx="9" cy="8" r="3.2" />
            <path d="M3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5" />
            <path d="M16 11.5a2.8 2.8 0 1 0 0-5.6M17.5 14.2c1.6.6 2.7 2.4 3 4.8" />
          </svg>
        ) : (
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
            <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
          </svg>
        )}
      </span>
      <span className="tx ib-tx" style={{ cursor: 'default' }}>
        <span className="ib-t">
          <span className={isCode ? 'rq-otp' : undefined} style={{ fontWeight: 500 }}>
            {lead}
          </span>{' '}
          {text}
        </span>
        <span className="m">{meta}</span>
      </span>
      <span className="set-acts rq-acts">{acts}</span>
    </div>
  );
}
