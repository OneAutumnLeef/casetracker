import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

// A dialog: screen readers announce it by its title, Escape closes it, and
// focus goes back where it was afterwards.
export default function Modal({ onClose, title, children }) {
  const titleId = useId();
  const boxRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const before = document.activeElement;
    // Something inside may have focused itself already (autoFocus).
    if (!boxRef.current?.contains(document.activeElement)) boxRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); } };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="glass modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={boxRef}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Close" title="Close"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
