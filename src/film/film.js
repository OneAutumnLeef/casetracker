// Where the launch film lives, and when the silent loop may play.
// The files sit on the main site, same origin as the app in production.
// Raise V when the film changes, so nobody is shown a saved copy of the old one.
const ORIGIN = 'https://derajyojith.dev';
const V = '?v=2';
export const FILM = {
  full: `${ORIGIN}/films/casetracker.mp4${V}`, // 14.3 MB, with sound
  loop: `${ORIGIN}/films/casetracker-card.mp4${V}`, // 2.4 MB, silent, loops
  poster: `${ORIGIN}/films/casetracker.jpg${V}`, // 227 KB
  length: '0:36',
};

// The loop plays only on a good connection (4g, no data saver), never with
// reduced motion. Browsers that don't report a connection (Safari, Firefox)
// get the loop only on a desktop-sized screen with a mouse; phones keep the poster.
export function loopAllowed() {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const c = navigator.connection;
  if (c && (typeof c.effectiveType === 'string' || c.saveData)) return !c.saveData && c.effectiveType === '4g';
  return !!window.matchMedia?.('(pointer: fine) and (min-width: 900px)').matches;
}
