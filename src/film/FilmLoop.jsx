import { useEffect, useRef, useState } from 'react';
import { FILM, loopAllowed } from './film';

// The silent card loop behind the sign-in screen. Poster first; the video file
// is requested only after the page has loaded and gone idle, only on a good
// connection, and only while the frame is on screen and the tab is visible.
export default function FilmLoop() {
  const ref = useRef(null);
  const [src, setSrc] = useState('');

  useEffect(() => {
    if (!loopAllowed()) return undefined;
    let idle; let timer; let po; let done = false;
    const go = () => { if (!done) { done = true; setSrc(FILM.loop); } };
    const whenIdle = () => {
      if ('requestIdleCallback' in window) idle = window.requestIdleCallback(go, { timeout: 2500 });
      else timer = setTimeout(go, 1200);
    };
    // Never before the first paint with content: wait for it, then for idle time.
    const painted = () => (performance.getEntriesByName?.('first-contentful-paint') || []).length > 0;
    const afterPaint = () => {
      if (painted()) return whenIdle();
      try {
        po = new PerformanceObserver(() => { if (painted()) { po.disconnect(); whenIdle(); } });
        po.observe({ type: 'paint', buffered: true });
      } catch {
        timer = setTimeout(whenIdle, 1500); // no paint timing: wait a moment instead
      }
      return undefined;
    };
    const arm = () => afterPaint();
    if (document.readyState === 'complete') arm();
    else window.addEventListener('load', arm, { once: true });
    return () => {
      done = true;
      window.removeEventListener('load', arm);
      if (idle) window.cancelIdleCallback?.(idle);
      po?.disconnect();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (!src || !v) return undefined;
    let onScreen = true;
    const sync = () => {
      if (onScreen && document.visibilityState === 'visible') v.play().catch(() => {});
      else v.pause();
    };
    const io = 'IntersectionObserver' in window
      ? new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }, { threshold: 0.15 })
      : null;
    io?.observe(v);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', sync); v.pause(); };
  }, [src]);

  return (
    <video
      ref={ref}
      className="film-loop"
      poster={FILM.poster}
      src={src || undefined}
      muted
      loop
      playsInline
      preload="none"
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}
