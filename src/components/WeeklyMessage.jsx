import { useMemo, useState } from 'react';
import { MessageSquareText, Copy, Check, Send } from 'lucide-react';
import { useAppData } from '../App';
import { weeklyMessage, istToday } from '../season';
import '../season.css';

// The app's own address, as people open it (…/casetracker/).
export const appAddress = () => new URL(import.meta.env?.BASE_URL || '/', `${window.location.origin}/`).href;

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older phones */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}

// Admin page panel: "This week's message", ready to paste into WhatsApp.
export default function WeeklyMessage() {
  const { config, competitions = [], loading } = useAppData();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = useMemo(() => {
    const app = appAddress();
    return weeklyMessage(competitions, { today: istToday(), linkFor: (c) => `${app}competition/${encodeURIComponent(c.id)}`, appLink: app });
  }, [competitions]);
  if (!config?.upgraded) return null;

  const copy = async () => {
    const ok = await copyText(text);
    setFailed(!ok); setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="panel">
      <h3 className="panel-title"><MessageSquareText size={16} /> This week’s message</h3>
      <p className="muted sm">What closes in the next 7 days and what was added in the last 7, with links. Copy it into the batch group.</p>
      {loading ? <div className="skeleton" style={{ marginTop: 12, height: 220, borderRadius: 'var(--r-sm)' }} /> : (
        <textarea className="form-input ss-message" style={{ marginTop: 12 }} readOnly value={text} aria-label="This week’s message" onFocus={(e) => e.target.select()} />
      )}
      <div className="ss-actions">
        <button className="btn btn-primary ss-tap" onClick={copy} disabled={loading}>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy</>}</button>
        <a className="btn btn-secondary ss-tap" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><Send size={15} /> Open WhatsApp</a>
      </div>
      {failed && <p className="form-error" style={{ marginTop: 8 }}>Could not copy. Tap the text, select all and copy it.</p>}
    </div>
  );
}
