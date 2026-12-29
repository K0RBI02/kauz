import { describe, expect, it } from 'vitest';
import { mayLink, mayManageFolders, mayMove, ownsPage, type Area } from './groups';

const mine: Area = { ws: 'p', company: null, kind: 'personal', role: 'owner' };
const team: Area = { ws: 't', company: null, kind: 'team', role: 'editor' };
const priv: Area = { ws: 'fp', company: 'f', kind: 'personal', role: 'owner' };
const member: Area = { ws: 'g1', company: 'f', kind: 'team', role: 'editor' };
const lead: Area = { ws: 'g2', company: 'f', kind: 'team', role: 'owner' };
const other: Area = { ws: 'x', company: 'x', kind: 'team', role: 'owner' };

describe('groups of a company', () => {
  it('keeps pages in the company and, without being its lead, in the group', () => {
    expect(mayMove(member, priv)).toBe(false);
    expect(mayMove(member, lead)).toBe(false);
    expect(mayMove(lead, priv)).toBe(true);
    expect(mayMove(lead, mine)).toBe(false);
    expect(mayMove(lead, other)).toBe(false);
    expect(mayMove(priv, member)).toBe(true);
    expect(mayMove(member, member)).toBe(true);
  });
  it('gives the lead the rights of the owner on every page of the group', () => {
    expect(ownsPage(lead, 'jana', 'ali')).toBe(true);
    expect(ownsPage(member, 'jana', 'ali')).toBe(false);
    expect(ownsPage(member, 'ali', 'ali')).toBe(true);
    expect(ownsPage({ ...team, role: 'owner' }, 'jana', 'ali')).toBe(false);
  });
  it('lets guests bring something and changes nothing for private accounts', () => {
    expect(mayMove(mine, member)).toBe(true);
    expect(mayMove(team, mine)).toBe(true);
    expect(mayManageFolders(team)).toBe(true);
    expect(mayLink(team, false, null)).toBe(true);
  });
  it('leaves folders and public links of a group to its lead', () => {
    expect(mayManageFolders(member)).toBe(false);
    expect(mayManageFolders(lead)).toBe(true);
    const on = { id: 'f', public_links: true };
    expect(mayLink(lead, false, on)).toBe(true);
    expect(mayLink(member, true, on)).toBe(false);
    expect(mayLink(priv, true, on)).toBe(true);
    expect(mayLink(priv, true, { id: 'f', public_links: false })).toBe(false);
    expect(mayLink(lead, true, null)).toBe(false);
  });
});
