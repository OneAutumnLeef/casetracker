import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAppData } from '../App';
import { addMember, addMembers, updateMember, setMemberEmail, deleteMember, errorText } from '../supabase/services';
import { Plus, Search, Trash2, Edit3, User, Upload, Users, BadgeCheck, CheckCircle2 } from 'lucide-react';
import Modal from '../components/Modal';
import Avatar from '../components/Avatar';
import BatchPicker from '../components/BatchPicker';
import {
  AVATAR_COLORS, colorForName, parseMemberLines, planImport, composition, inBatch,
  DOMAINS, domainAbbr, sectionsIn, sectionLabel,
} from '../utils';
import { hasWord } from '../teammates';

// Every word people used, most used first: the options of the skill and theme filters.
const wordsUsed = (members, field) => {
  const count = new Map();
  members.forEach((m) => (m[field] || []).forEach((w) => {
    const k = w.toLowerCase();
    const was = count.get(k) || { word: w, n: 0 };
    count.set(k, { ...was, n: was.n + 1 });
  }));
  return [...count.values()].sort((a, b) => b.n - a.n || a.word.localeCompare(b.word));
};

const PAGE_SIZE = 96; // keep phone DOM light with a 500-person batch

export default function MembersPage() {
  const { allMembers, currentBatch, allTeams, loading, isAdmin, user, config } = useAppData();
  const [batch, setBatch] = useState(''); // '' = current batch
  const members = useMemo(() => allMembers.filter((m) => inBatch(m, batch, currentBatch)), [allMembers, batch, currentBatch]);
  const [flash, setFlash] = useState('');
  const toast = (msg) => { setFlash(msg); setTimeout(() => setFlash(''), 6000); };
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [editMember, setEditMember] = useState(null);
  const [search, setSearch] = useState('');
  const [gFilter, setGFilter] = useState('all');
  const [bFilter, setBFilter] = useState('all');
  const [sFilter, setSFilter] = useState('all');
  const [skill, setSkill] = useState('');
  const [theme, setTheme] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const navigate = useNavigate();

  const sections = useMemo(() => sectionsIn(members), [members]);
  const skillsUsed = useMemo(() => wordsUsed(members, 'skills'), [members]);
  const themesUsed = useMemo(() => wordsUsed(members, 'themes'), [members]);
  const teamCounts = useMemo(() => {
    const map = {};
    allTeams.forEach((t) => (t.memberIds || []).forEach((mid) => { map[mid] = (map[mid] || 0) + 1; }));
    return map;
  }, [allTeams]);

  const filtered = members.filter((m) => {
    if (search && !m.name?.toLowerCase().includes(search.toLowerCase())) return false;
    if (gFilter !== 'all' && m.gender !== gFilter) return false;
    if (bFilter !== 'all' && m.background !== bFilter) return false;
    if (sFilter !== 'all' && m.section !== sFilter) return false;
    if (skill && !hasWord(m.skills, skill)) return false;
    if (theme && !hasWord(m.themes, theme)) return false;
    return true;
  });
  const shown = filtered.slice(0, limit);
  const remove = async (m) => {
    if (!confirm(`Delete ${m.name}? They will be taken off every team.`)) return;
    try { await deleteMember(m.id); } catch (e) { toast(errorText(e, `${m.name} was not deleted. Please try again.`)); }
  };
  const c = composition(members);
  const claimedCount = members.filter((m) => m.uid).length;

  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">Community</h1>
        <p>Your batch, tagged by section, gender and background, so teams come out balanced.</p>
      </div>

      {members.length > 0 && (
        <div className="stat-strip compact">
          <div className="stat-cell"><div className="stat-value">{c.total}</div><div className="stat-label">People</div></div>
          <div className="stat-cell"><div className="stat-value">{c.male}/{c.female}</div><Balance a={c.male} b={c.female} /><div className="stat-label">M / F</div></div>
          <div className="stat-cell"><div className="stat-value">{c.eng}/{c.nonEng}</div><Balance a={c.eng} b={c.nonEng} /><div className="stat-label">Eng / Non-eng</div></div>
          <div className="stat-cell"><div className="stat-value">{claimedCount}</div><div className="stat-label">Signed in</div></div>
        </div>
      )}

      <div className="toolbar">
        <div className="search-bar">
          <Search size={18} />
          <input className="form-input" type="search" aria-label="Search people" placeholder="Search people" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE_SIZE); }} />
        </div>
        <BatchPicker value={batch} onChange={(b) => { setBatch(b); setSFilter('all'); setLimit(PAGE_SIZE); }} />
        <div className="toolbar-spacer" />
        {isAdmin && <button className="btn btn-secondary" onClick={() => setShowBulk(true)}><Upload size={16} /> Bulk import</button>}
        <button className="btn btn-primary" onClick={() => setShowAdd(true)}><Plus size={16} /> Add member</button>
      </div>
      <div className="chip-rail" role="group" aria-label="Filter people">
        {['all', 'male', 'female'].map((f) => (
          <button key={f} className={`filter-chip${gFilter === f ? ' active' : ''}`} onClick={() => setGFilter(f)}>
            {f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
        <span className="filter-sep" aria-hidden="true" />
        {['all', 'engineering', 'non-engineering'].map((f) => (
          <button key={f} className={`filter-chip${bFilter === f ? ' active' : ''}`} onClick={() => setBFilter(f)}>
            {f === 'all' ? 'All' : f === 'engineering' ? 'Eng' : 'Non-eng'}
          </button>
        ))}
        {sections.length > 0 && <span className="filter-sep" aria-hidden="true" />}
        {sections.map((s) => (
          <button key={s} className={`filter-chip${sFilter === s ? ' active' : ''}`} onClick={() => { setSFilter(sFilter === s ? 'all' : s); setLimit(PAGE_SIZE); }}>
            {sectionLabel(s)}
          </button>
        ))}
      </div>
      {config?.upgraded && (skillsUsed.length > 0 || themesUsed.length > 0 || skill || theme) && (
        <div className="word-filters">
          <select className="form-input slim" aria-label="Filter by skill" value={skill} onChange={(e) => { setSkill(e.target.value); setLimit(PAGE_SIZE); }}>
            <option value="">Any skill</option>
            {skill && !skillsUsed.some((w) => w.word === skill) && <option value={skill}>{skill}</option>}
            {skillsUsed.map((w) => <option key={w.word} value={w.word}>{w.word} ({w.n})</option>)}
          </select>
          <select className="form-input slim" aria-label="Filter by theme" value={theme} onChange={(e) => { setTheme(e.target.value); setLimit(PAGE_SIZE); }}>
            <option value="">Any theme</option>
            {theme && !themesUsed.some((w) => w.word === theme) && <option value={theme}>{theme}</option>}
            {themesUsed.map((w) => <option key={w.word} value={w.word}>{w.word} ({w.n})</option>)}
          </select>
        </div>
      )}

      {loading ? (
        <div className="roll" aria-busy="true">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="roll-row roll-skel">
              <span className="skeleton sk-av" /><span className="skeleton sk-name" /><span className="skeleton sk-meta" />
            </div>
          ))}
        </div>
      ) : members.length === 0 ? (
        <div className="empty-card">
          <Users size={44} />
          <h3>Nobody here yet</h3>
          {isAdmin ? (
            <>
              <p>Add your batch to start forming teams. The fastest way is bulk import.</p>
              <button className="btn btn-primary" onClick={() => setShowBulk(true)}><Upload size={16} /> Bulk import members</button>
            </>
          ) : <p>An admin has not added the batch list yet.</p>}
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-card">
          <User size={44} /><h3>No members match</h3><p>Try a different search or filter.</p>
          {(skill || theme) && <button className="btn btn-secondary" onClick={() => { setSkill(''); setTheme(''); }}>Any skill or theme</button>}
        </div>
      ) : (
        <>
          {filtered.length !== members.length && <p className="result-line roll-count">{filtered.length} of {members.length} shown</p>}
          {/* The roll call: one ruled line per person, a letter at each new initial. */}
          <div className="roll">
            <div className="roll-head" aria-hidden="true">
              <span /><span>Name</span><span>Section</span><span>M/F</span><span>Background</span><span>Track</span><span>Good at</span><span>Teams</span><span />
            </div>
            {shown.map((m, i) => {
              const letter = (m.name || '?').trim().charAt(0).toUpperCase();
              const prev = i > 0 ? (shown[i - 1].name || '?').trim().charAt(0).toUpperCase() : '';
              const teams = teamCounts[m.id] || 0;
              const canEdit = isAdmin || !m.uid || m.uid === user?.uid;
              return (
                <Fragment key={m.id}>
                  {letter !== prev && <div className="roll-letter" aria-hidden="true"><span>{letter}</span></div>}
                  <div className="roll-row member-card" onClick={() => navigate(`/member/${m.id}`)}>
                    <Avatar member={m} size={40} />
                    <div className="roll-name member-name">
                      <Link to={`/member/${m.id}`} className="member-card-link" onClick={(e) => e.stopPropagation()}>{m.name}</Link>
                      {m.uid && <><BadgeCheck size={15} className="claimed-badge" aria-hidden="true" /><span className="sr-only">, account linked</span></>}
                      {batch && currentBatch && <span className="mini-tag">{m.batch || currentBatch}</span>}
                    </div>
                    <div className="roll-meta">
                      {m.section ? <span className="rm-sec">{sectionLabel(m.section)}</span> : <span className="rm-sec rm-none" aria-hidden="true" />}
                      <span className="rm-gender" title={m.gender === 'male' ? 'Male' : 'Female'}>{m.gender === 'male' ? 'M' : 'F'}</span>
                      <span className="rm-bg">{m.background === 'engineering' ? 'Eng' : 'Non-eng'}</span>
                      <span className="rm-track">{m.domain || 'General'}</span>
                    </div>
                    <div className="roll-skills">
                      {(m.skills || []).slice(0, 3).map((w) => <span key={w} className={`mini-tag${skill && hasWord([skill], w) ? ' word-hit' : ''}`}>{w}</span>)}
                    </div>
                    <div className={`roll-teams${teams ? '' : ' none'}`}>
                      <b>{teams}</b> <span>{teams === 1 ? 'team' : 'teams'}</span>
                    </div>
                    <div className="member-actions" onClick={(e) => e.stopPropagation()}>
                      {/* A name nobody has linked is anyone's to correct; a linked one is not. */}
                      {canEdit && (
                        <button className="icon-btn" title="Edit" aria-label={`Edit ${m.name}`} onClick={() => setEditMember(m)}><Edit3 size={17} /></button>
                      )}
                      {isAdmin && (
                        <button className="icon-btn danger" title="Delete" aria-label={`Delete ${m.name}`} onClick={() => remove(m)}><Trash2 size={17} /></button>
                      )}
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </div>
          {filtered.length > limit && (
            <div className="show-more">
              <button className="btn btn-secondary" onClick={() => setLimit((l) => l + PAGE_SIZE * 2)}>
                Show more ({filtered.length - limit} left)
              </button>
            </div>
          )}
        </>
      )}

      {(showAdd || editMember) && <MemberModal member={editMember} onClose={() => { setShowAdd(false); setEditMember(null); }} />}
      {showBulk && <BulkModal existing={allMembers} currentBatch={currentBatch} onClose={() => setShowBulk(false)} />}
      {flash && <div className="toast" role="status">{flash}</div>}
    </div>
  );
}

// The split as a bar: ink for the first group, the open part for the second.
const Balance = ({ a, b }) => (
  <span className="balance" aria-hidden="true"><i style={{ width: `${a + b ? (a / (a + b)) * 100 : 50}%` }} /></span>
);

function MemberModal({ member, onClose }) {
  const { isAdmin, config } = useAppData();
  // Only the account with this address can pick the name. Admins can correct it.
  const canSetEmail = !!member && isAdmin && config?.upgraded;
  const [email, setEmail] = useState(member?.email || '');
  const [form, setForm] = useState({
    name: member?.name || '',
    gender: member?.gender || 'male',
    background: member?.background || 'engineering',
    domain: member?.domain || 'General',
    section: member?.section || '',
    color: member?.color || colorForName(member?.name || ''),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    setError('');
    const payload = { ...form, name: form.name.trim(), section: form.section.trim().toUpperCase() };
    try {
      // updateMember merges fields — never touches uid/email (claim binding).
      if (member) await updateMember(member.id, payload); else await addMember(payload);
      const address = email.trim().toLowerCase();
      if (canSetEmail && !member.uid && address !== (member.email || '')) await setMemberEmail(member.id, address);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} title={member ? 'Edit member' : 'Add member'}>
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label">Name *</label>
          <input className="form-input" placeholder="Full name" value={form.name} autoFocus onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label">Gender</label>
            <select className="form-input" value={form.gender} onChange={(e) => set('gender', e.target.value)}>
              <option value="male">Male</option><option value="female">Female</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Background</label>
            <select className="form-input" value={form.background} onChange={(e) => set('background', e.target.value)}>
              <option value="engineering">Engineering</option><option value="non-engineering">Non-Engineering</option>
            </select>
          </div>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label">Section</label>
            <input className="form-input" placeholder="A" maxLength={3} value={form.section} onChange={(e) => set('section', e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Domain / track</label>
            <select className="form-input" value={form.domain} onChange={(e) => set('domain', e.target.value)}>
              {DOMAINS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
        {canSetEmail && (
          <div className="form-group">
            <label className="form-label">Institute email</label>
            <input className="form-input" type="email" placeholder="name@email.iimcal.ac.in" value={email} disabled={!!member.uid} onChange={(e) => setEmail(e.target.value)} />
            <p className="muted sm" style={{ marginTop: 7 }}>
              {member.uid ? 'An account is linked to this name. To change the email, unlink it on the Admin page first.' : 'Only the person who signs in with this email can pick this name.'}
            </p>
          </div>
        )}
        <div className="form-group">
          <label className="form-label">Avatar colour</label>
          <div className="color-row">
            {AVATAR_COLORS.map((col) => (
              <button key={col} type="button" aria-label={`Colour ${col}`} aria-pressed={form.color === col} className={`swatch${form.color === col ? ' on' : ''}`} style={{ background: col }} onClick={() => set('color', col)} />
            ))}
          </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving || !form.name.trim()}>{saving ? 'Saving…' : member ? 'Save' : 'Add'}</button>
      </div>
    </Modal>
  );
}

function BulkModal({ existing, currentBatch, onClose }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // what happened, shown after the import
  // Only NEW people are added. Importing an updated list again never changes
  // someone who is already there (or the account linked to them).
  const { add, skipped, notes } = useMemo(
    () => planImport(parseMemberLines(text), existing, currentBatch),
    [text, existing, currentBatch],
  );

  const save = async () => {
    if (!add.length) return;
    setSaving(true);
    setError('');
    const plan = { skipped, notes };
    try { const created = await addMembers(add); setResult({ added: created.length, ...plan }); }
    catch (e) { setError(errorText(e, 'Nobody was added. Please try again.')); }
    setSaving(false);
  };

  if (result) {
    return (
      <Modal onClose={onClose} title="Bulk import members">
        <div className="form-grid">
          <p className="import-done"><CheckCircle2 size={18} /> {result.added} {result.added === 1 ? 'person' : 'people'} added{currentBatch ? ` to ${currentBatch}` : ''}.</p>
          <ImportList title="Skipped" items={result.skipped} />
          <ImportList title="Added, but worth a look" items={result.notes} />
        </div>
        <div className="modal-actions"><button className="btn btn-primary" onClick={onClose}>Done</button></div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} title="Bulk import members">
      <div className="form-grid">
        <p className="muted sm">
          One person per line. After the name you can add, in any order: gender, background, domain,
          section (<code>sec A</code>) and email. With their institute email, people are linked to their name by themselves when they sign in.<br />
          <code>Priya Sharma, female, non-eng, finance, sec B, priyas29@email.iimcal.ac.in</code>
        </p>
        <textarea
          className="form-input mono"
          style={{ minHeight: 180 }}
          placeholder={'Priya Sharma, female, non-eng, sec B, priyas29@email.iimcal.ac.in\nArjun Mehta, male, engineering, sec A\nMeena Iyer, f, sec C'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />
        {add.length > 0 && (
          <div className="bulk-preview">
            <div className="bulk-preview-head">{add.length} to add{currentBatch ? ` to ${currentBatch}` : ''}</div>
            <div className="bulk-chips">
              {add.slice(0, 30).map((m, i) => (
                <span key={i} className="bulk-chip">
                  <span className={`dot ${m.gender}`} /> {m.name} <em>{m.section ? `${m.section} · ` : ''}{m.background === 'engineering' ? 'E' : 'N'} · {domainAbbr(m.domain)}</em>
                </span>
              ))}
              {add.length > 30 && <span className="bulk-chip">+{add.length - 30} more</span>}
            </div>
          </div>
        )}
        <ImportList title="Will be skipped" items={skipped} />
        <ImportList title="Will be added, but worth a look" items={notes} />
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving || !add.length}>{saving ? 'Adding…' : `Add ${add.length} ${add.length === 1 ? 'person' : 'people'}`}</button>
      </div>
    </Modal>
  );
}

function ImportList({ title, items }) {
  if (!items.length) return null;
  return (
    <div className="bulk-preview">
      <div className="bulk-preview-head">{title}: {items.length}</div>
      <ul className="import-list">
        {items.map((s, i) => <li key={i}><strong>{s.who}</strong> {s.why}</li>)}
      </ul>
    </div>
  );
}
