import { sharePage } from '../lib/team';
import { toast } from './hooks';

export const isMail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);

/** Shares a page with an address and says what happened. New people can edit at first, the share menu changes that. */
export async function shareByMail(pageId: string, mail: string, label?: string) {
  const r = await sharePage(pageId, mail, 'editor');
  const who = label || mail;
  if (r === 'added') toast(`${who} sieht die Seite jetzt.`);
  else if (r === 'invited') toast(`${mail} ist eingeladen und sieht die Seite nach der Anmeldung.`);
  else if (r === 'member') toast(`${who} ist schon im Team dieser Seite.`);
  else toast('Das bist du.');
  return r;
}
