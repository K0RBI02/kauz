/** Handy-Ansicht: auf Android immer, sonst bei sehr schmalem Fenster (zum Testen am PC). */
export function isMobile() {
  return /Android/i.test(navigator.userAgent) || new URLSearchParams(location.search).has('mobile');
}

export type Ctx = { userId: string; email: string; name: string; workspaceId: string; onDebug: () => void };
