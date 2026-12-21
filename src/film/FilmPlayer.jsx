import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { FILM } from './film';
import './film.css';

// The full launch film, with sound and controls, in its own screen.
// Loaded only when someone taps "Watch the film"; the video file itself is
// requested only now (preload none until this player opens).
export default function FilmPlayer({ onClose }) {
  const closeRef = useRef(null);
  const videoRef = useRef(null);

  useEffect(() => {
    const back = document.activeElement;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = 'hidden';
    closeRef.current?.focus();
    videoRef.current?.play().catch(() => { /* the controls are there */ });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        const items = [closeRef.current, videoRef.current].filter(Boolean);
        const i = items.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      html.style.overflow = prev;
      if (back && back.focus) back.focus();
    };
  }, [onClose]);

  return (
    <div className="film-screen" role="dialog" aria-modal="true" aria-label="The CaseTracker film" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="film-stage">
        <div className="film-head">
          <span className="film-tag">Now showing</span>
          <span className="film-title">CaseTracker <span aria-hidden="true">·</span> {FILM.length}</span>
          <button ref={closeRef} className="film-close" onClick={onClose} aria-label="Close the film"><X size={22} /></button>
        </div>
        <video
          ref={videoRef}
          className="film-video"
          src={FILM.full}
          poster={FILM.poster}
          controls
          autoPlay
          playsInline
          preload="none"
        />
      </div>
    </div>
  );
}
