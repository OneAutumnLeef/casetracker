const STEPS = [
  {
    n: '01', title: 'Sign in & claim your name',
    body: ['Sign in with Google — the workspace is shared by the whole batch, and sign-in is what keeps it to the batch.', 'Claim your roster entry ("This is me") so deadlines, teams and reminders personalize to you. If your section rep imported your email, you\'re linked automatically.', 'Not on the list? Add yourself from the same dialog — but check the spelling variants first to avoid duplicates.'],
  },
  {
    n: '02', title: 'Browse competitions',
    body: ['The Overview lists every case comp as a tile with photo, prize, rounds, team size and deadline — auto-fed from Unstop twice an hour.', 'Filter by status, theme or search; "Add by link" queues any Unstop URL for the next sync.', 'Old completed comps move to the archive (Completed tab → Load older seasons) so the app stays fast.'],
  },
  {
    n: '03', title: 'Signal interest, then build',
    body: ['Hit "I\'m interested" on any competition — interested people rise to the top of the Free-members pool with a ★.', 'You can also tap the ★ on anyone in the pool to flag a friend who asked you to (everything is attributed to your account).', 'Drag people into teams; each team shows a live mix bar (M/F, Eng/Non-eng, domain) and warns on imbalance or size issues. Filter the pool by section to find your people fast.'],
  },
  {
    n: '04', title: 'Auto-form & shuffle',
    body: ['Auto-balance fills open teams with a balanced, random mix of interested people.', 'Shuffle reshuffles everyone involved (interested + already teamed) into fresh balanced teams; locked teams are kept.', 'Both are one atomic change — no half-applied shuffles — and are available to admins and whoever added the competition.'],
  },
  {
    n: '05', title: 'Track & personalize',
    body: ['On each team, mark Registered, step through the rounds, and record the result.', 'The Overview shows a "Needs your attention" panel and a "For you" filter; the Calendar filters to just your competitions with registered / not-registered status.', 'A person\'s profile shows every competition they\'re on or interested in — and flags conflicts.'],
  },
  {
    n: '06', title: 'Share & export',
    body: ['Copy a team roster (WhatsApp-ready) or all teams, and Export CSV from the competition sidebar.', 'On the Calendar, hit Export to download an .ics and drop every deadline into Google / Apple Calendar.', 'Install it as an app (Add to Home Screen). Changes sync live for the whole batch over a realtime connection.'],
  },
];

export default function Instructions() {
  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">How it works.</h1>
        <p>A shared workspace for the whole batch — track case competitions, signal interest, and form balanced teams together.</p>
      </div>
      <div className="guide-grid">
        {STEPS.map((s) => (
          <section key={s.n} className="guide-card">
            <span className="guide-step">{s.n}</span>
            <h3 className="card-title">{s.title}</h3>
            <ul className="guide-list">{s.body.map((b, i) => <li key={i}>{b}</li>)}</ul>
          </section>
        ))}
      </div>
    </div>
  );
}
