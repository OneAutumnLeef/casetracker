import { lazy, useEffect } from 'react';

// Parts of the app that load when they are opened. On a bad connection, or in a
// tab left open across an update, that file can fail to arrive. Without this the
// whole app would go blank; with it, only that part says so.

// For a page: a line and a button.
export const lazyPage = (load) => lazy(() => load().catch(() => ({ default: PageFailed })));

// For something that opens over the page: a short notice, then it closes itself.
// `quiet` skips the notice when nobody asked for it (the tour starting by itself).
export const lazyOverlay = (load) => lazy(() => load().catch(() => ({ default: OverlayFailed })));

function PageFailed() {
  return (
    <div className="page-header">
      <h1 className="hero-title">Not loaded</h1>
      <p>This page didn’t arrive. Check your internet, then reload.</p>
      <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => window.location.reload()}>Reload</button>
    </div>
  );
}

function OverlayFailed({ onClose, onFail, quiet }) {
  useEffect(() => {
    const t = setTimeout(onFail || onClose, 4000);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (quiet) return null;
  return <div className="toast" role="status">That didn’t load. Check your internet, then reload the page.</div>;
}
