import { useMemo, useState } from 'react';
import { ShieldCheck, ShieldOff, Download, UserMinus, Plus, AlertTriangle, Ban, GitMerge } from 'lucide-react';
import { useAppData } from '../App';
import {
  updateConfig, addAdminEmail, removeAdminEmail, setBanned, releaseProfile, mergeMembers, APP_VERSION,
} from '../supabase/services';
import MemberCombobox from '../components/MemberCombobox';
import { sectionLabel } from '../utils';

export default function AdminPage() {
  const { user, isAdmin, config, members } = useAppData();
  const [flash, setFlash] = useState('');
  const toast = (m) => { setFlash(m); setTimeout(() => setFlash(''), 3000); };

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
          <h3>Not bootstrapped yet</h3>
          <p>
            The shared config doesn't exist. Run <code>node scripts/migrate-to-supabase.mjs --admin-email your@email</code> with
            the service-role key (see README) — it creates the config, imports any legacy Firestore data
            and makes you admin. There is intentionally no in-app bootstrap button.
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

  const claimed = members.filter((m) => m.uid);
  const banned = config.banned || [];

  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">Admin.</h1>
        <p>Batch-wide controls: admins, access rules, claims and safety levers. Changes apply live for everyone.</p>
      </div>

      <div className="admin-grid">
        <AdminsPanel config={config} user={user} toast={toast} />
        <AccessPanel config={config} user={user} toast={toast} />
        <ClaimsPanel claimed={claimed} banned={banned} toast={toast} />
        <RosterToolsPanel members={members} config={config} toast={toast} />
      </div>

      {flash && <div className="toast">{flash}</div>}
    </div>
  );
}

function AdminsPanel({ config, user, toast }) {
  const [email, setEmail] = useState('');
  const adminEmails = config.adminEmails || [];

  const add = async () => {
    const e = email.trim().toLowerCase();
    if (!e || !e.includes('@')) return;
    await addAdminEmail(e);
    setEmail('');
    toast(`${e} is now an admin.`);
  };

  return (
    <div className="panel">
      <h3 className="panel-title"><ShieldCheck size={16} /> Admins</h3>
      <p className="muted sm">Admins can delete competitions, manage claims, ban accounts and edit this config.</p>
      <div className="admin-list">
        {adminEmails.map((e) => (
          <div key={e} className="admin-row">
            <span>{e}{e === (user.email || '').toLowerCase() ? ' (you)' : ''}</span>
            <button
              className="icon-btn danger" title="Remove admin"
              onClick={async () => {
                if (adminEmails.length <= 1) return toast('You can’t remove the last admin.');
                if (confirm(`Remove ${e} as admin?`)) { await removeAdminEmail(e); toast('Removed.'); }
              }}
            ><UserMinus size={14} /></button>
          </div>
        ))}
      </div>
      <div className="admin-add">
        <input className="form-input slim" placeholder="teammate@gmail.com" value={email}
          onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn btn-secondary" onClick={add}><Plus size={14} /> Add</button>
      </div>
    </div>
  );
}

function AccessPanel({ config, user, toast }) {
  const [pattern, setPattern] = useState(config.emailPattern || '');
  const [minVer, setMinVer] = useState(String(config.minClientVersion || APP_VERSION));

  // The database enforces this as a FULL-string Postgres regex — validate the
  // same way so a pattern that would lock everyone out never gets saved.
  const patternCheck = useMemo(() => {
    const p = pattern.trim();
    if (!p) return { ok: true, note: 'Empty — any signed-in Google account can write.' };
    try {
      const re = new RegExp(`^(?:${p})$`, 'i');
      const selfOk = re.test(user.email || '');
      return {
        ok: selfOk,
        note: selfOk
          ? `Matches your email (${user.email}) ✓ — admins bypass it anyway.`
          : `Does NOT match your email (${user.email}). Rules match the FULL address — you probably want ".*@yourdomain".`,
      };
    } catch { return { ok: false, note: 'Invalid regular expression.' }; }
  }, [pattern, user.email]);

  return (
    <div className="panel">
      <h3 className="panel-title">Access &amp; versions</h3>
      <div className="form-group">
        <label className="form-label">Write email pattern (RE2, full match)</label>
        <input className="form-input slim mono" placeholder=".*@(email[.])?iimcal[.]ac[.]in" value={pattern} onChange={(e) => setPattern(e.target.value)} />
        <p className={`sm ${patternCheck.ok ? 'muted' : 'warn-text'}`}>{patternCheck.note}</p>
        <button className="btn btn-secondary slim" onClick={async () => { await updateConfig({ emailPattern: pattern.trim() }); toast('Pattern saved.'); }}>
          Save pattern
        </button>
      </div>
      <div className="form-group">
        <label className="form-label">Minimum client version (kill switch)</label>
        <p className="muted sm">This build is v{APP_VERSION}. Raising the minimum forces stale tabs/PWAs to reload before writing.</p>
        <div className="admin-add">
          <input className="form-input slim" type="number" min="1" value={minVer} onChange={(e) => setMinVer(e.target.value)} />
          <button className="btn btn-secondary" onClick={async () => { await updateConfig({ minClientVersion: Number(minVer) || APP_VERSION }); toast('Minimum version updated.'); }}>Set</button>
        </div>
      </div>
    </div>
  );
}

function ClaimsPanel({ claimed, banned, toast }) {
  const [search, setSearch] = useState('');
  const shown = claimed.filter((m) => !search || m.name?.toLowerCase().includes(search.toLowerCase())).slice(0, 30);
  return (
    <div className="panel">
      <h3 className="panel-title">Claims &amp; bans</h3>
      <p className="muted sm">{claimed.length} linked account{claimed.length !== 1 ? 's' : ''}. Release a claim if someone grabbed the wrong (or someone else's) name; ban an account to block all its writes.</p>
      <input className="form-input slim" placeholder="Search claimed people…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="admin-list scroll">
        {shown.map((m) => {
          const isBanned = banned.includes(m.uid);
          return (
            <div key={m.id} className="admin-row">
              <span>{m.name} <em className="muted sm">{m.email}</em></span>
              <span className="admin-row-actions">
                <button className="icon-btn" title="Release claim"
                  onClick={async () => { if (confirm(`Unlink ${m.name}'s account?`)) { await releaseProfile(m.id); toast('Claim released.'); } }}>
                  <UserMinus size={14} />
                </button>
                <button className={`icon-btn${isBanned ? '' : ' danger'}`} title={isBanned ? 'Unban' : 'Ban account'}
                  onClick={async () => {
                    if (confirm(isBanned ? `Unban ${m.name}?` : `Ban ${m.name}? All their writes will be rejected.`)) {
                      await setBanned(m.uid, !isBanned);
                      toast(isBanned ? 'Unbanned.' : 'Banned.');
                    }
                  }}>
                  <Ban size={14} />
                </button>
              </span>
            </div>
          );
        })}
        {shown.length === 0 && <p className="muted sm">No claimed profiles{search ? ' match' : ' yet'}.</p>}
      </div>
    </div>
  );
}

function RosterToolsPanel({ members, config, toast }) {
  const exportCsv = () => {
    const rows = [['Name', 'Gender', 'Background', 'Domain', 'Section', 'Email', 'Claimed']];
    members.forEach((m) => rows.push([m.name, m.gender, m.background, m.domain || '', m.section || '', m.email || '', m.uid ? 'yes' : '']));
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
      <h3 className="panel-title">Roster tools</h3>
      <p className="muted sm">
        {members.length} people · {claimedCount} claimed · {sectionsSummary(members)}
      </p>
      <div className="panel-actions">
        <button className="btn btn-secondary full" onClick={exportCsv}><Download size={15} /> Export roster CSV</button>
        {legacyKeys.length > 0 && (
          <button className="btn btn-secondary full" onClick={exportLegacy}><Download size={15} /> Export stranded v1 local data</button>
        )}
      </div>
      <MergeTool members={members} toast={toast} />
      <p className="muted sm" style={{ marginTop: 10 }}>
        Backups run from GitHub Actions every 6 hours ({config.migratedAt ? 'bootstrapped ' + String(config.migratedAt).slice(0, 10) : 'not bootstrapped yet'}).
      </p>
    </div>
  );
}

// Duplicate people (same student under two names) are inevitable at 500
// students. The merge runs as ONE database transaction: every team, lead and
// interest reference is repointed and the claim moves to the keeper.
function MergeTool({ members, toast }) {
  const [loserId, setLoserId] = useState('');
  const [keeperId, setKeeperId] = useState('');
  const [busy, setBusy] = useState(false);
  const name = (id) => members.find((m) => m.id === id)?.name || id;

  const merge = async () => {
    if (!loserId || !keeperId || loserId === keeperId) return;
    if (!confirm(`Merge "${name(loserId)}" INTO "${name(keeperId)}"? "${name(loserId)}" is deleted; every team/interest reference moves to "${name(keeperId)}".`)) return;
    setBusy(true);
    try {
      await mergeMembers(loserId, keeperId);
      toast('Merged.');
      setLoserId(''); setKeeperId('');
    } catch (e) {
      toast(e?.message || 'Merge failed.');
    } finally { setBusy(false); }
  };

  return (
    <div className="merge-tool">
      <span className="form-label"><GitMerge size={13} /> Merge duplicates</span>
      <MemberCombobox members={members} value={loserId} onChange={setLoserId} placeholder="Duplicate (deleted)…" />
      <span className="muted sm">into</span>
      <MemberCombobox members={members} value={keeperId} onChange={setKeeperId} placeholder="Keeper…" />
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
