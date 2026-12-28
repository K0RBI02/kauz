/** Persönliche Einstellungen auf diesem Gerät. */
export type Cfg = { linkDays: 7 | 30 | 0; autoTrash: boolean; closeToTray: boolean; notify: boolean };
const KEY = 'kauz.cfg';
const DEFAULTS: Cfg = { linkDays: 7, autoTrash: true, closeToTray: false, notify: true };

export function getCfg(): Cfg {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export function setCfg(patch: Partial<Cfg>) {
  localStorage.setItem(KEY, JSON.stringify({ ...getCfg(), ...patch }));
}

/** Where public links lead, e.g. https://example.org → https://example.org/s/. Empty if there is no reading page. */
export const shareBase = (url = '') => (url.trim() ? `${url.trim().replace(/\/+$/, '')}/s/` : '');
export const SHARE_BASE = shareBase(import.meta.env.VITE_SHARE_URL as string | undefined);
