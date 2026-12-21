import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ShieldCheck, ShieldOff, Download, UserMinus, Plus, AlertTriangle, Ban, GitMerge, CalendarPlus, Link2, RefreshCw,
} from 'lucide-react';
import { useAppData } from '../App';
import {
  updateConfig, addAdminEmail, removeAdminEmail, setBanned, releaseProfile, mergeMembers, startNewBatch,
  fetchFailedRequests, errorText, APP_VERSION,
} from '../supabase/services';
import MemberCombobox from '../components/MemberCombobox';
import Modal from '../components/Modal';
import AdminAnnouncements from '../components/AdminAnnouncements';
import WeeklyMessage from '../components/WeeklyMessage';
import { earlierBatches, safeUrl, sectionLabel } from '../utils';

export default function AdminPage() {
  const { user, isAdmin, config, members, allMembers } = useAppData();
  const [flash, setFlash] = useState('');
  const timer = useRef(null);
  const toast = (m, ms = 3000) => { clearTimeout(timer.current); setFlash(m); timer.current = setTimeout(() => setFlash(''), ms); };
  // Every save on this page goes through here, so none can fail in silence.
  // Returns whether it worked.
  const save = async (action, doneText) => {
    try { const res = await action(); toast(typeof doneText === 'function' ? doneText(res) : doneText, 4000); return true; }
    catch (e) { toast(errorText(e), 7000); return false; }
  };

  // Order matters: config === undefined is "still loading" (showing anything
  // definitive flashes wrong states), null is "never bootstrapped" — and that
  // must render BEFORE the admin check, because isAdmin is always false
  // without a config, which would hide the bootstrap instructions from the
  // one person who needs them.
  if (config === undefined) {
    return <div className="animate-fade-up"><p className="muted">Loading…</p></div>;
  }
  if (config === null && !user?.isDemo) {
    return (
      <div className="animate-fade-up">
        <div className="empty-card">
          <AlertTriangle size={44} />
          <h3>Not set up yet</h3>
          <p>
            Either your account can’t see the batch’s data, or the app has no settings yet. To create them, run{' '}
            <code>node scripts/migrate-to-supabase.mjs --admin-email your@email</code> with
            the service-role key (see README). It also makes you an admin.
          </p>
        </div>
      </div>
    );
  }
  if (!isAdmin) {
    return (
      <div className="animate-fade-up">
        <div className="empty-card"><ShieldOff size={44} /><h3>Admins only</h3><p>Ask an existing admin to add your email on this page.</p></div>
      </div>
    );
  }

  const claimed = allMembers.filter((m) => m.uid);
  const banned = config.banned || [];

  return (
    <div className="animate-fade-up">
      <div className="page-header admin-head">
        <h1 className="hero-title">Admin</h1>
        <p>Settings for the whole batch. Changes reach everyone straight away.</p>
      </div>

      <div className="admin-grid">
        <AdminAnnouncements toast={toast} />
        <WeeklyMessage />
        <AdminsPanel config={config} user={user} toast={toast} save={save} />
        <FailedLinksPanel />
        <BatchPanel config={config} members={members} allMembers={allMembers} save={save} />
        <ClaimsPanel claimed={claimed} banned={banned} save={save} />
        <RosterToolsPanel members={members} allMembers={allMembers} config={config} save={save} />
        <AccessPanel config={config} user={user} allMembers={allMembers} save={save} />
      </div>

      {flash && <div className="toast" role="status">{flash}</div>}
    </div>
  );
}

function AdminsPanel({ config, user, toast, save }) {
  const [email, setEmail] = useState('');
  const adminEmails = config.adminEmails || [];

  const add = async () => {
    const e = email.trim().toLowerCase();
    if (!e) return;
    if (!/^\S+@\S+\.\S+$/.test(e)) { toast('Type a full email address.'); return; }
    if (await save(() => addAdminEmail(e), `${e} is now an admin.`)) setEmail('');
  };

  return (
    <div className="panel">
      <h3 className="panel-title"><ShieldCheck size={16} /> Admins</h3>
      <p className="muted sm">Admins can delete competitions, import people, fix who is linked to which name, and change the settings on this page.</p>
      <div className="admin-list">
        {adminEmails.map((e) => (
          <div key={e} className="admin-row">
            <span className="admin-cell"><span className="admin-main">{e}</span>{e === (user.email || '').toLowerCase() && <span className="status-pill">You</span>}</span>
            <button
              className="icon-btn danger" title="Remove admin" aria-label={`Remove ${e} as admin`}
              onClick={async () => {
                if (adminEmails.length <= 1) return toast('You can’t remove the last admin.');
                const me = e === (user.email || '').toLowerCase();
                if (confirm(me ? 'Remove yourself as admin? You will lose this page.' : `Remove ${e} as admin?`)) {
                  await save(() => removeAdminEmail(e), `${e} is no longer an admin.`);
                }
              }}
            ><UserMinus size={14} /></button>
          </div>
        ))}
      </div>
      <div className="admin-add">
        <input className="form-input slim" type="email" aria-label="Email of the new admin" placeholder="name@email.iimcal.ac.in" value={email}
          onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn btn-secondary" onClick={add}><Plus size={14} /> Add</button>
      </div>
    </div>
  );
}

// Links people asked to add that the hourly sync could not read.
function FailedLinksPanel() {
  const [rows, setRows] = useState(null); // null = loading
  const [error, setError] = useState('');
  const load = () => {
    setRows(null);
    setError('');
    fetchFailedRequests().then(setRows, (e) => { setRows([]); setError(errorText(e, 'Could not load this list.')); });
  };
  useEffect(load, []);
  return (
    <div className="panel">
      <h3 className="panel-title with-action">
        <span><Link2 size={16} /> Links that could not be added</span>
        <button className="icon-btn" title="Check again" aria-label="Check again" onClick={load}><RefreshCw size={14} /></button>
      </h3>
      <p className="muted sm">Someone asked to add these, but the hourly sync could not read them. Add them by hand with New competition.</p>
      <div className="admin-list scroll">
        {rows === null && <p className="muted sm">Loading…</p>}
        {error && <p className="form-error">{error}</p>}
        {rows?.map((r) => (
          <div key={r.id} className="failed-link">
            {safeUrl(r.url)
              ? <a href={safeUrl(r.url)} target="_blank" rel="noopener noreferrer">{r.url}</a>
              : <span>{r.url}</span>}
            <p>{r.error || 'No reason was given.'}</p>
            <em>{new Date(r.processed_at || r.requested_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</em>
          </div>
        ))}
        {rows?.length === 0 && !error && <p className="muted sm">No failed links to show.</p>}
      </div>
    </div>
  );
}

// Once a year a new batch arrives. The first time, this gives the present batch
// its name, so that next year's students can be kept apart. Nothing is deleted.
function BatchPanel({ config, members, allMembers, save }) {
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { currentBatch, upgraded } = config;
  const earlier = earlierBatches(allMembers, currentBatch);
  const next = name.trim();
  const taken = [currentBatch, ...earlier].some((b) => b && b.toLowerCase() === next.toLowerCase());
  const people = `${members.length} ${members.length === 1 ? 'person' : 'people'}`;

  const start = async () => {
    setBusy(true);
    const doneText = (res) => `${next} is now the current batch.${res?.archived ? ` ${res.archived} finished competitions were archived.` : ''}`;
    if (await save(() => startNewBatch(next), doneText)) { setName(''); setAsking(false); }
    setBusy(false);
  };

  return (
    <div className="panel">
      <h3 className="panel-title"><CalendarPlus size={16} /> Batches</h3>
      <p className="muted sm">
        {currentBatch
          ? <>Current batch: <strong>{currentBatch}</strong>, {people}.{earlier.length > 0 && ` Earlier: ${earlier.join(', ')}.`}</>
          : `The ${people} on the list have no batch name yet. Give them one now, so next year’s students can be kept apart.`}
      </p>
      {upgraded ? (
        <>
          <div className="admin-add">
            <input className="form-input slim" aria-label={currentBatch ? 'Name of the next batch' : 'Name of this batch'} placeholder={currentBatch ? 'Name of the next batch' : 'This batch, e.g. 2026-28'} value={name} maxLength={40}
              onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && next && !taken && setAsking(true)} />
            <button className="btn btn-secondary" disabled={!next || taken} onClick={() => setAsking(true)}>{currentBatch ? 'Start new batch' : 'Name this batch'}</button>
          </div>
          {taken && <p className="sm warn-text" style={{ marginTop: 8 }}>There is already a batch called {next}.</p>}
        </>
      ) : <p className="sm warn-text" style={{ marginTop: 10 }}>The database needs its latest update before this works.</p>}
      {asking && (
        <Modal onClose={() => !busy && setAsking(false)} title={currentBatch ? `Start ${next}?` : `Call this batch ${next}?`}>
          <div className="form-grid">
            <p>{currentBatch ? 'Do this when the new students arrive. What happens:' : 'What happens:'}</p>
            <ul className="guide-list plain">
              {currentBatch ? (
                <>
                  <li>{next} becomes the current batch. Community, team building and the counts show only {next}.</li>
                  <li>{next} starts empty. Add the new students with Bulk import in Community.</li>
                  <li>The {people} in {currentBatch} become an earlier batch. They are not deleted, they can still use the app, and you can still look them up.</li>
                </>
              ) : <li>The {people} on the list are marked as {next}. Everyone you add from now on is too.</li>}
              <li>Finished competitions move to the archive. Running ones and their teams stay.</li>
            </ul>
            <p className="warn-text sm">Everyone sees this at once, and there is no undo button.</p>
          </div>
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => setAsking(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" onClick={start} disabled={busy}>{busy ? 'Saving…' : currentBatch ? `Yes, start ${next}` : 'Yes'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function AccessPanel({ config, user, allMembers, save }) {
  const [pattern, setPattern] = useState(config.emailPattern || '');
  const [minVer, setMinVer] = useState(String(Math.min(config.minClientVersion || APP_VERSION, APP_VERSION)));

  // The database enforces this as a FULL-string Postgres regex — validate the
  // same way so a pattern that would lock everyone out never gets saved.
  const patternCheck = useMemo(() => {
    const p = pattern.trim();
    if (!p) return { ok: true, warn: true, note: 'Empty: any Google account can use the app’s data.' };
    let re;
    try { re = new RegExp(`^(?:${p})$`, 'i'); } catch { return { ok: false, note: 'This pattern is not valid, so it can’t be saved.' }; }
    if (!re.test(user.email || '')) {
      if (p === config.emailPattern) return { ok: true, note: `This is in use now. Your address (${user.email}) doesn’t match it, but admins always get in.` };
      return { ok: false, note: `This would shut out your own address (${user.email}), so it can’t be saved. It must match the whole address, for example .*@yourdomain` };
    }
    const emails = allMembers.map((m) => m.email).filter(Boolean);
    const out = emails.filter((e) => !re.test(e));
    return out.length
      ? { ok: true, warn: true, note: `Your address matches, but ${out.length} of ${emails.length} people would be shut out, like ${out[0]}.` }
      : { ok: true, note: `Your address (${user.email}) matches.` };
  }, [pattern, config.emailPattern, user.email, allMembers]);
  const changed = pattern.trim() !== (config.emailPattern || '');

  const version = Number(minVer);
  const versionOk = Number.isInteger(version) && version >= 1 && version <= APP_VERSION;

  return (
    <div className="panel">
      <h3 className="panel-title">Access &amp; versions</h3>
      <div className="form-group">
        <label className="form-label">Which email addresses may use the app (pattern)</label>
        <input className="form-input slim mono" placeholder=".*@email[.]iimcal[.]ac[.]in" value={pattern} onChange={(e) => setPattern(e.target.value)} />
        <p className={`sm ${patternCheck.ok && !patternCheck.warn ? 'muted' : 'warn-text'}`}>{patternCheck.note}</p>
        <button
          className="btn btn-secondary slim" disabled={!patternCheck.ok || !changed}
          onClick={() => (!patternCheck.warn || confirm(`${patternCheck.note} Save anyway?`)) && save(() => updateConfig({ emailPattern: pattern.trim() }), 'Pattern saved.')}
        >
          Save pattern
        </button>
      </div>
      <div className="form-group" style={{ marginTop: 18 }}>
        <label className="form-label">Oldest version that may still be used</label>
        <p className="muted sm">This is version {APP_VERSION}. People with an older one are asked to reload the page.</p>
        <div className="admin-add">
          <input className="form-input slim" type="number" aria-label="Oldest version that may still be used" min="1" max={APP_VERSION} value={minVer} onChange={(e) => setMinVer(e.target.value)} />
          <button className="btn btn-secondary" disabled={!versionOk} onClick={() => save(() => updateConfig({ minClientVersion: version }), 'Saved.')}>Set</button>
        </div>
        {!versionOk && <p className="sm warn-text" style={{ marginTop: 8 }}>Use a number from 1 to {APP_VERSION}. A higher one would lock everyone out, because no newer version exists yet.</p>}
        {config.minClientVersion > APP_VERSION && (
          <p className="sm warn-text" style={{ marginTop: 8 }}>It is set to {config.minClientVersion} right now, which locks everyone out. Press Set to fix it.</p>
        )}
      </div>
    </div>
  );
}

function ClaimsPanel({ claimed, banned, save }) {
  const [search, setSearch] = useState('');
  const orphans = banned.filter((uid) => !claimed.some((m) => m.uid === uid));
  const shown = claimed.filter((m) => !search || m.name?.toLowerCase().includes(search.toLowerCase())).slice(0, 30);
  return (
    <div className="panel">
      <h3 className="panel-title">Linked accounts</h3>
      <p className="muted sm">{claimed.length} {claimed.length === 1 ? 'person has' : 'people have'} picked their name. If someone picked the wrong one, unlink it. If someone can’t pick theirs because of a wrong email, edit that person in Community. A banned account can’t use the app.</p>
      <input className="form-input slim admin-search" type="search" aria-label="Search linked accounts" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="admin-list scroll">
        {shown.map((m) => {
          const isBanned = banned.includes(m.uid);
          return (
            <div key={m.id} className="admin-row">
              <span className="admin-cell"><span className="admin-main">{m.name}</span> <em className="admin-sub">{m.email}</em>{isBanned && <span className="status-pill warn">Banned</span>}</span>
              <span className="admin-row-actions">
                <button className="icon-btn" title="Unlink this account" aria-label={`Unlink the account from ${m.name}`}
                  onClick={() => confirm(`Unlink the account ${m.email || ''} from ${m.name}? They can pick a name again.`) && save(() => releaseProfile(m.id), `${m.name} is unlinked.`)}>
                  <UserMinus size={14} />
                </button>
                <button className={`icon-btn${isBanned ? ' on' : ' danger'}`} title={isBanned ? 'Unban' : 'Ban account'} aria-label={isBanned ? `Unban ${m.name}` : `Ban ${m.name}`}
                  onClick={() => confirm(isBanned ? `Let ${m.name} use the app again?` : `Ban ${m.name}? They can’t see or change anything any more.`)
                    && save(() => setBanned(m.uid, !isBanned), isBanned ? `${m.name} can use the app again.` : `${m.name} is banned.`)}>
                  <Ban size={14} />
                </button>
              </span>
            </div>
          );
        })}
        {shown.length === 0 && <p className="muted sm">{search ? 'Nobody matches.' : 'Nobody has picked their name yet.'}</p>}
      </div>
      {/* A banned account whose name was unlinked has no row above. */}
      {orphans.length > 0 && (
        <>
          <p className="muted sm">Banned accounts that no longer have a name: {orphans.length}</p>
          <div className="admin-list">
            {orphans.map((uid) => (
              <div key={uid} className="admin-row">
                <span className="admin-cell"><span className="admin-main">Account</span> <em className="admin-sub">{uid.slice(0, 8)}…</em></span>
                <button className="btn btn-secondary slim" onClick={() => confirm('Let this account use the app again?') && save(() => setBanned(uid, false), 'That account can use the app again.')}>
                  Unban
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function RosterToolsPanel({ members, allMembers, config, save }) {
  const exportCsv = () => {
    const rows = [['Name', 'Gender', 'Background', 'Domain', 'Section', 'Email', 'Linked', 'Batch']];
    allMembers.forEach((m) => rows.push([m.name, m.gender, m.background, m.domain || '', m.section || '', m.email || '', m.uid ? 'yes' : '', m.batch || config.currentBatch || '']));
    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    download(csv, 'text/csv', 'casetracker-roster.csv');
  };

  // Stranded v1 data: if this device ever ran the pre-auth version offline,
  // its localStorage may hold team edits that never reached the server.
  const legacyKeys = ['ct_members', 'ct_competitions', 'ct_teams'].filter((k) => localStorage.getItem(k));
  const exportLegacy = () => {
    const dump = Object.fromEntries(legacyKeys.map((k) => [k, JSON.parse(localStorage.getItem(k))]));
    download(JSON.stringify(dump, null, 2), 'application/json', 'casetracker-legacy-local.json');
  };

  const claimedCount = members.filter((m) => m.uid).length;
  return (
    <div className="panel">
      <h3 className="panel-title">The batch list</h3>
      <p className="muted sm">
        {members.length} people · {claimedCount} linked · {sectionsSummary(members)}
      </p>
      <div className="panel-actions">
        <button className="btn btn-secondary full" onClick={exportCsv}><Download size={15} /> Export the list (CSV)</button>
        {legacyKeys.length > 0 && (
          <button className="btn btn-secondary full" onClick={exportLegacy}><Download size={15} /> Export old data from this device</button>
        )}
      </div>
      <MergeTool members={allMembers} save={save} />
      <p className="muted sm" style={{ marginTop: 10 }}>
        A backup is made every 6 hours on GitHub{config.migratedAt ? `. In use since ${String(config.migratedAt).slice(0, 10)}.` : '.'}
      </p>
    </div>
  );
}

// Duplicate people (same student under two names) are inevitable at 500
// students. The merge runs as ONE database transaction: every team, lead and
// interest reference is repointed and the claim moves to the keeper.
function MergeTool({ members, save }) {
  const [loserId, setLoserId] = useState('');
  const [keeperId, setKeeperId] = useState('');
  const [busy, setBusy] = useState(false);
  // Namesakes are what gets merged here, so say the section too.
  const name = (id) => { const m = members.find((x) => x.id === id); return m ? [m.name, sectionLabel(m.section)].filter(Boolean).join(', ') : id; };

  const merge = async () => {
    if (!loserId || !keeperId || loserId === keeperId) return;
    if (!confirm(`Merge "${name(loserId)}" into "${name(keeperId)}"? Teams and interests move to "${name(keeperId)}", and "${name(loserId)}" is deleted.`)) return;
    setBusy(true);
    if (await save(() => mergeMembers(loserId, keeperId), 'Merged.')) { setLoserId(''); setKeeperId(''); }
    setBusy(false);
  };

  return (
    <div className="merge-tool">
      <span className="form-label"><GitMerge size={13} /> Same person twice? Merge them</span>
      <MemberCombobox members={members} value={loserId} onChange={setLoserId} placeholder="This one is deleted…" />
      <span className="muted sm">into</span>
      <MemberCombobox members={members} value={keeperId} onChange={setKeeperId} placeholder="This one stays…" />
      <button className="btn btn-secondary slim" disabled={busy || !loserId || !keeperId || loserId === keeperId} onClick={merge}>
        {busy ? 'Merging…' : 'Merge'}
      </button>
    </div>
  );
}

const sectionsSummary = (members) => {
  const counts = {};
  members.forEach((m) => { if (m.section) counts[m.section] = (counts[m.section] || 0) + 1; });
  const parts = Object.entries(counts).sort().map(([s, n]) => `${sectionLabel(s)}: ${n}`);
  return parts.length ? parts.join(' · ') : 'no sections tagged yet';
};

function download(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
