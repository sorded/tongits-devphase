import { useSyncExternalStore } from 'react';

/** Hash routes (#/room/ABCDE) so the server never needs to know about client paths. */
export type Route =
  | { page: 'home' }
  | { page: 'room'; code: string }
  | { page: 'leaderboard' }
  | { page: 'profile'; name: string }
  | { page: 'rules' };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case 'room':
      return parts[1] ? { page: 'room', code: parts[1].toUpperCase() } : { page: 'home' };
    case 'leaderboard':
      return { page: 'leaderboard' };
    case 'profile':
      return parts[1] ? { page: 'profile', name: parts[1] } : { page: 'home' };
    case 'rules':
      return { page: 'rules' };
    default:
      return { page: 'home' };
  }
}

export function href(r: Route): string {
  switch (r.page) {
    case 'home':
      return '#/';
    case 'room':
      return `#/room/${r.code}`;
    case 'profile':
      return `#/profile/${encodeURIComponent(r.name)}`;
    default:
      return `#/${r.page}`;
  }
}

export function navigate(r: Route, replace = false) {
  const h = href(r);
  if (location.hash === h) return;
  if (replace) history.replaceState(null, '', h);
  else history.pushState(null, '', h);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    (l) => {
      window.addEventListener('hashchange', l);
      return () => window.removeEventListener('hashchange', l);
    },
    () => location.hash,
  );
  return parseRoute(hash);
}
