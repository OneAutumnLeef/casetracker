import { useEffect, useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import { useAppData } from '../App';
import { safeLink } from '../season';
import { fetchAnnouncements, dismissedAnnouncements, dismissAnnouncement } from '../supabase/season';
import '../season.css';

// The newest announcement this device has not hidden. Fetched once when the
// page opens (never live). Shows nothing while loading or if the request fails.
export default function AnnouncementBanner() {
  const { config, user } = useAppData();
  const upgraded = !!config?.upgraded;
  const [list, setList] = useState([]);
  const [hidden, setHidden] = useState(() => dismissedAnnouncements());
  useEffect(() => {
    if (!upgraded || !user) return undefined;
    let live = true;
    fetchAnnouncements().then((a) => live && setList(a), () => {});
    return () => { live = false; };
  }, [upgraded, user]);

  const a = list.find((x) => !hidden.has(x.id));
  if (!upgraded || !a) return null;
  const url = safeLink(a.link);
  const hide = () => { dismissAnnouncement(a.id); setHidden((h) => new Set([...h, a.id])); };
  return (
    <div className="ss-announce" role="status">
      <span className="ss-announce-label"><Megaphone size={16} aria-hidden="true" /> Notice</span>
      <div className="ss-announce-text">
        <p>{a.body}</p>
        {url && <a href={url} target="_blank" rel="noopener noreferrer">Open the link</a>}
      </div>
      <button className="btn-icon ss-announce-x" aria-label="Hide this announcement" title="Hide" onClick={hide}><X size={18} /></button>
    </div>
  );
}
