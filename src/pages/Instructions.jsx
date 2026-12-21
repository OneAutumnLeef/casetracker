import { useEffect, useState } from 'react';
import { MousePointer2, Play } from 'lucide-react';
import { useAppData } from '../App';
import { FILM } from '../film/film';

const STEPS = [
  {
    n: '01', title: 'Sign in and pick your name',
    body: ['Sign in with your institute Google account, the one ending in @email.iimcal.ac.in. Personal Gmail accounts won’t work.', 'Press "Find my name", pick yourself on the list and confirm. If your email was on the list already, this happens by itself.', 'Not on the list? Search for other spellings first. Then press "I\'m not on the list" to add yourself.'],
  },
  {
    n: '02', title: 'Browse competitions',
    body: ['The Overview shows every case competition with its prize, rounds, team size and deadline. New ones from Unstop are added every hour.', 'Filter by status or theme, or search. Missing one? Paste its link with "Add by link".', 'Old competitions are under Completed. Press "Load older seasons" to see them.'],
  },
  {
    n: '03', title: 'Join a team, or make one',
    body: ['Open a competition and press "Ask to join" on a team with space. The team says yes or no. Teams that are open to anyone have a Join button instead.', 'No team you like? Press New team. You are the first person in it. Press "Add people" to add friends who agreed, and answer the people who ask to join.', 'You can be in one team per competition, so joining another one moves you. Press Leave team to get out.', 'Is your team complete? Lock it. Then nobody can join or leave until one of you unlocks it.'],
  },
  {
    n: '04', title: 'Show you’re interested',
    body: ['No team yet? Press "I\'m interested" so others see that you are looking.', 'Under "People without a team", interested people come first. Tap the ★ to mark a friend who asked you to.'],
  },
  {
    n: '05', title: 'Keep track',
    body: ['On your own team, mark it as Registered, set the round you are in, and write down the result.', 'The Calendar shows every deadline. Switch to "Mine" for the competitions you joined or marked interested.', 'The Overview warns you when someone wants to join your team, or when a deadline is close and you have no team or have not registered.'],
  },
  {
    n: '06', title: 'Share and export',
    body: ['Copy a team, or all teams, and paste it into WhatsApp. Send a competition’s link and it opens right there.', 'On the Calendar, press Export to put the deadlines in Google or Apple Calendar.', 'Add CaseTracker to your phone’s home screen to use it like an app.'],
  },
  {
    n: '07', title: 'For admins',
    body: ['Admins can drag anyone between teams. Everyone else can do that only with their own team.', 'Auto-balance fills open teams with a mix of interested people. Shuffle puts everyone in new teams. Locked teams stay as they are.'],
  },
];

// The steps as a route: each one a station on a line, numbered on a board tile.
export default function Instructions() {
  const { startTour, openFilm } = useAppData();
  // Which stop is being read, for the route map beside the steps.
  const [here, setHere] = useState(STEPS[0].n);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
      if (seen) setHere(seen.target.id.slice(5));
    }, { rootMargin: '-25% 0px -60% 0px' });
    document.querySelectorAll('.route-stop').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">How it works</h1>
        <p>One place for the whole batch to follow case competitions and form teams.</p>
      </div>

      <div className="help-lead">
        <button type="button" className="film-thumb" onClick={openFilm} aria-label="Watch the film, 36 seconds">
          <img src={FILM.poster} alt="" loading="lazy" decoding="async" width="1600" height="900" />
          <span className="film-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
          <span className="film-time" aria-hidden="true">0:36</span>
        </button>
        <div className="help-lead-text">
          <p className="help-lead-line">New here? Take the tour, or watch the film first</p>
          <div className="help-actions">
            <button type="button" className="btn btn-primary" onClick={startTour}><MousePointer2 size={17} /> Take the tour</button>
            <button type="button" className="btn btn-secondary" onClick={openFilm}><Play size={16} /> Watch the film</button>
          </div>
        </div>
      </div>

      <div className="route-wrap">
        <ol className="route guide-grid">
          {STEPS.map((s) => (
            <li key={s.n} id={`step-${s.n}`} className="route-stop guide-card">
              <span className="route-num guide-step" aria-hidden="true">{s.n}</span>
              <div className="route-body">
                <h2 className="route-title"><span className="sr-only">Step {Number(s.n)}: </span>{s.title}</h2>
                <ul className="guide-list">{s.body.map((b, i) => <li key={i}>{b}</li>)}</ul>
              </div>
            </li>
          ))}
        </ol>
        <nav className="route-map" aria-label="Steps">
          <p className="route-map-head">The route</p>
          <ol>
            {STEPS.map((s) => (
              <li key={s.n}><a href={`#step-${s.n}`} className={here === s.n ? 'here' : undefined} aria-current={here === s.n ? 'step' : undefined} onClick={(e) => { e.preventDefault(); document.getElementById(`step-${s.n}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }}><b>{s.n}</b> {s.title}</a></li>
            ))}
          </ol>
        </nav>
      </div>
    </div>
  );
}
