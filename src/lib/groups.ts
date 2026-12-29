// What the app offers in groups of a company. The server checks the same again.

/** A place for pages: the private one, a team or a group of a company. */
export type Area = { ws: string; company: string | null; kind: string | null; role: string | null };

/** May somebody take their own page from one place to another? Pages of a company stay there, out of a group only with its lead. */
export function mayMove(from: Area, to: Area): boolean {
  if (from.ws === to.ws || !from.company) return true;
  return from.company === to.company && (from.kind !== 'team' || from.role === 'owner');
}

/** Shares and moves a page: whoever it belongs to, in a group of a company also its lead. */
export const ownsPage = (a: Pick<Area, 'company' | 'kind' | 'role'>, ownerId: string, userId: string) =>
  ownerId === userId || (!!a.company && a.kind === 'team' && a.role === 'owner');

/** Rename, add or remove folders: in a group of a company only its lead, elsewhere everybody who may write. */
export const mayManageFolders = (a: Pick<Area, 'company' | 'kind' | 'role'>) => (a.company && a.kind === 'team' ? a.role === 'owner' : a.role !== 'viewer');

/** Public links: in a company only if the administration allows them, in a group only for its lead. */
export function mayLink(a: Area, isPageOwner: boolean, rules: { id: string; public_links: boolean } | null): boolean {
  if (!a.company) return isPageOwner || a.role === 'owner' || a.role === 'editor';
  if (rules?.id !== a.company || !rules.public_links) return false;
  return a.kind === 'team' ? a.role === 'owner' : isPageOwner;
}
