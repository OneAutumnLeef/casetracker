import { useEffect, useState } from 'react';
import { CalendarClock, Copy, Check } from 'lucide-react';
import { useAppData } from '../App';
import { calendarFileUrl, calendarFileReady } from '../supabase/season';
import { copyText } from './WeeklyMessage';
import '../season.css';

// On the calendar page: subscribe to the deadlines of the big competitions.
// The sync keeps the file up to date; calendars check it every few hours.
export default function CalendarSubscribe() {
  const { config } = useAppData();
  const upgraded = !!config?.upgraded;
  const url = upgraded ? calendarFileUrl() : '';
  const [ready, setReady] = useState(null); // true, false (not written yet), null (unknown)
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    calendarFileReady(url).then((r) => live && setReady(r));
    return () => { live = false; };
  }, [url]);
  if (!upgraded || !url) return null;

  const webcal = url.replace(/^https?:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const copy = async () => {
    const ok = await copyText(url);
    setCopied(ok ? 'done' : 'failed');
    if (ok) setTimeout(() => setCopied(''), 2500);
  };
  return (
    <div className="ss-subscribe" data-tour="subscribe">
      <span className="ss-subscribe-mark" aria-hidden="true"><CalendarClock size={22} /></span>
      <div className="ss-subscribe-text">
        <strong>Big deadlines in your own calendar</strong>
        {ready === false
          ? <span>Being set up. It will be ready after the next update, within two hours.</span>
          : <span>Last days to register for the flagship and corporate competitions. It updates by itself. On an iPhone or in Outlook, copy the link and add it as a calendar subscription.</span>}
        {copied === 'failed' && <span className="form-error">Could not copy. The link is: {url}</span>}
      </div>
      {ready !== false && (
        <div className="ss-actions">
          <a className="btn btn-primary slim" href={google} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
          <button className="btn btn-secondary slim" onClick={copy}>{copied === 'done' ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy link</>}</button>
        </div>
      )}
    </div>
  );
}
