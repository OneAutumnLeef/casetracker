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

export default function Instructions() {
  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">How it works.</h1>
        <p>One place for the whole batch to follow case competitions and form teams.</p>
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
