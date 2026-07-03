import {
  collection, doc, getDocs, getDoc, addDoc, setDoc, deleteDoc, updateDoc,
  query, orderBy, onSnapshot, serverTimestamp, writeBatch, where, arrayUnion, arrayRemove,
} from 'firebase/firestore';
import { db } from './config';
import { seedCompetitions, seedMembers, seedTeams } from '../data/seedData';

// ── Detect whether Firebase is configured ────────────
const isFirebaseConfigured = () => {
  const key = import.meta.env.VITE_FIREBASE_API_KEY;
  return key && key !== 'your-api-key-here' && !key.startsWith('your-');
};

let runtimeFirebaseOffline = false;
const useLocalStore = () => !isFirebaseConfigured() || runtimeFirebaseOffline;
const markFirebaseOffline = (error) => {
  if (!runtimeFirebaseOffline) console.warn('Firebase unavailable — using local storage. Data will NOT be shared.', error);
  runtimeFirebaseOffline = true;
  return error;
};

// expose for a small banner in the UI
export const isOffline = () => runtimeFirebaseOffline;

// ── LocalStorage fallback store ──────────────────────
function createLocalStore(key, seed) {
  const load = () => {
    try {
      const raw = localStorage.getItem(`ct_${key}`);
      return raw ? JSON.parse(raw) : [...seed];
    } catch { return [...seed]; }
  };
  const save = (data) => localStorage.setItem(`ct_${key}`, JSON.stringify(data));
  let listeners = [];
  const notify = () => { const d = load(); listeners.forEach((cb) => cb(d)); };
  const newId = () => `${key}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  return {
    subscribe(cb) {
      listeners.push(cb);
      cb(load());
      return () => { listeners = listeners.filter((l) => l !== cb); };
    },
    getAll() { return load(); },
    getById(id) { return load().find((i) => i.id === id) || null; },
    add(item) {
      const data = load();
      const newItem = { ...item, id: item.id || newId(), createdAt: new Date().toISOString() };
      data.push(newItem);
      save(data);
      notify();
      return newItem;
    },
    addMany(items) {
      const data = load();
      const created = items.map((item) => ({ ...item, id: item.id || newId(), createdAt: new Date().toISOString() }));
      save([...data, ...created]);
      notify();
      return created;
    },
    update(id, updates) {
      const data = load();
      const idx = data.findIndex((i) => i.id === id);
      if (idx >= 0) { data[idx] = { ...data[idx], ...updates }; save(data); notify(); }
    },
    remove(id) {
      save(load().filter((i) => i.id !== id));
      notify();
    },
  };
}

const localMembers = createLocalStore('members', seedMembers);
const localCompetitions = createLocalStore('competitions', seedCompetitions);
const localTeams = createLocalStore('teams', seedTeams);

// ── Members ──────────────────────────────────────────
const membersRef = () => collection(db, 'members');

export function subscribeMembers(callback) {
  if (useLocalStore()) return localMembers.subscribe(callback);
  const q = query(membersRef(), orderBy('name', 'asc'));
  return onSnapshot(q,
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => { markFirebaseOffline(err); localMembers.subscribe(callback); });
}

export async function addMember(data) {
  if (useLocalStore()) return localMembers.add(data);
  try {
    const ref = await addDoc(membersRef(), { ...data, createdAt: serverTimestamp() });
    return { id: ref.id, ...data };
  } catch (error) { markFirebaseOffline(error); return localMembers.add(data); }
}

export async function addMembers(list) {
  if (!list.length) return [];
  if (useLocalStore()) return localMembers.addMany(list);
  try {
    const batch = writeBatch(db);
    const created = list.map((data) => {
      const ref = doc(membersRef());
      batch.set(ref, { ...data, createdAt: serverTimestamp() });
      return { id: ref.id, ...data };
    });
    await batch.commit();
    return created;
  } catch (error) { markFirebaseOffline(error); return localMembers.addMany(list); }
}

export async function updateMember(id, data) {
  if (useLocalStore()) return localMembers.update(id, data);
  try { return await setDoc(doc(db, 'members', id), data, { merge: true }); }
  catch (error) { markFirebaseOffline(error); return localMembers.update(id, data); }
}

function localRemoveMemberEverywhere(id) {
  localTeams.getAll().forEach((t) => {
    if (t.memberIds?.includes(id)) localTeams.update(t.id, { memberIds: t.memberIds.filter((m) => m !== id) });
  });
  localCompetitions.getAll().forEach((c) => {
    if (c.interestedIds?.includes(id)) localCompetitions.update(c.id, { interestedIds: c.interestedIds.filter((m) => m !== id) });
  });
}
export async function deleteMember(id) {
  if (useLocalStore()) { localRemoveMemberEverywhere(id); return localMembers.remove(id); }
  try {
    const [teamsSnap, compsSnap] = await Promise.all([getDocs(collection(db, 'teams')), getDocs(collection(db, 'competitions'))]);
    const batch = writeBatch(db);
    teamsSnap.docs.forEach((teamDoc) => {
      const t = teamDoc.data();
      if (t.memberIds?.includes(id)) batch.update(teamDoc.ref, { memberIds: t.memberIds.filter((m) => m !== id) });
    });
    compsSnap.docs.forEach((compDoc) => {
      if (compDoc.data().interestedIds?.includes(id)) batch.update(compDoc.ref, { interestedIds: arrayRemove(id) });
    });
    batch.delete(doc(db, 'members', id));
    return await batch.commit();
  } catch (error) {
    markFirebaseOffline(error);
    localRemoveMemberEverywhere(id);
    return localMembers.remove(id);
  }
}

// ── Competitions ─────────────────────────────────────
const competitionsRef = () => collection(db, 'competitions');

export function subscribeCompetitions(callback) {
  if (useLocalStore()) return localCompetitions.subscribe(callback);
  const q = query(competitionsRef(), orderBy('createdAt', 'desc'));
  return onSnapshot(q,
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => { markFirebaseOffline(err); localCompetitions.subscribe(callback); });
}

// Reconcile the live data with the seed list. Three safe jobs:
//   1. DEDUPE: earlier seeding could race (two devices/tabs first-loading at
//      once) and create the same competition twice. Group by seedKey or
//      normalized name, keep the copy with the most teams (then the oldest),
//      move teams + merge interest onto it, delete the rest.
//   2. ADD any seed competition that's missing — under a DETERMINISTIC doc id
//      (seed_<seedKey>), so racing clients converge on one doc instead of two.
//   3. BACKFILL timeline/seedKey onto seed-matched comps that lack them.
// Edits to existing fields are never overwritten.
const compKey = (c) => c.seedKey || (c.name || '').trim().toLowerCase();
const createdMs = (c) => (c.createdAt?.seconds ? c.createdAt.seconds * 1000 : new Date(c.createdAt || 0).getTime() || 0);

export async function reconcileSeedCompetitions(existing) {
  // ── 1. dedupe ──
  const groups = new Map();
  existing.forEach((c) => {
    const k = compKey(c);
    if (!k) return;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  });
  const dupGroups = [...groups.values()].filter((g) => g.length > 1);
  const deletedIds = new Set();
  if (dupGroups.length) {
    if (useLocalStore()) dedupeLocal(dupGroups, deletedIds);
    else {
      try { await dedupeFirestore(dupGroups, deletedIds); }
      catch (error) { markFirebaseOffline(error); dedupeLocal(dupGroups, deletedIds); }
    }
  }
  const alive = existing.filter((c) => !deletedIds.has(c.id));

  // ── 2 + 3. add missing / backfill ──
  const match = (s) => alive.find((c) => (s.seedKey && c.seedKey === s.seedKey) || c.name === s.name) || null;
  const missing = seedCompetitions.filter((s) => !match(s));
  const toPatch = seedCompetitions
    .map((s) => ({ s, ex: match(s) }))
    .filter(({ s, ex }) => ex && s.timeline?.length && !(ex.timeline?.length));
  if (!missing.length && !toPatch.length) return;

  const applyLocal = () => {
    missing.forEach(({ id, ...data }) => localCompetitions.add({ ...data, id: `seed_${data.seedKey}` }));
    toPatch.forEach(({ s, ex }) => localCompetitions.update(ex.id, { timeline: s.timeline, seedKey: s.seedKey }));
  };
  if (useLocalStore()) return applyLocal();

  try {
    const batch = writeBatch(db);
    missing.forEach(({ id, ...data }) =>
      batch.set(doc(db, 'competitions', `seed_${data.seedKey}`), { ...data, createdAt: serverTimestamp() }, { merge: true }));
    toPatch.forEach(({ s, ex }) => batch.set(doc(db, 'competitions', ex.id), { timeline: s.timeline, seedKey: s.seedKey }, { merge: true }));
    await batch.commit();
  } catch (error) { markFirebaseOffline(error); applyLocal(); }
}

async function dedupeFirestore(dupGroups, deletedIds) {
  const teamsSnap = await getDocs(collection(db, 'teams'));
  const teamsByComp = new Map();
  teamsSnap.docs.forEach((t) => {
    const cid = t.data().competitionId;
    if (!teamsByComp.has(cid)) teamsByComp.set(cid, []);
    teamsByComp.get(cid).push(t);
  });

  const batch = writeBatch(db);
  for (const group of dupGroups) {
    const sorted = [...group].sort((a, b) =>
      (teamsByComp.get(b.id)?.length || 0) - (teamsByComp.get(a.id)?.length || 0) || createdMs(a) - createdMs(b));
    const keeper = sorted[0];
    const losers = sorted.slice(1);
    const patch = {};

    for (const loser of losers) {
      (teamsByComp.get(loser.id) || []).forEach((t) => batch.update(t.ref, { competitionId: keeper.id }));
      if (!keeper.timeline?.length && loser.timeline?.length && !patch.timeline) patch.timeline = loser.timeline;
      if (!keeper.unstopId && loser.unstopId && !patch.unstopId) { patch.unstopId = loser.unstopId; patch.source = loser.source || 'unstop'; }
      batch.delete(doc(db, 'competitions', loser.id));
      deletedIds.add(loser.id);
    }

    const gained = [...new Set(losers.flatMap((l) => l.interestedIds || []))]
      .filter((mid) => !(keeper.interestedIds || []).includes(mid));
    if (gained.length) patch.interestedIds = arrayUnion(...gained);
    if (!keeper.seedKey) {
      const s = seedCompetitions.find((sc) => sc.name === keeper.name);
      if (s) patch.seedKey = s.seedKey;
    }
    if (Object.keys(patch).length) batch.set(doc(db, 'competitions', keeper.id), patch, { merge: true });
  }
  await batch.commit();
}

function dedupeLocal(dupGroups, deletedIds) {
  const teams = localTeams.getAll();
  const count = (id) => teams.filter((t) => t.competitionId === id).length;
  for (const group of dupGroups) {
    const sorted = [...group].sort((a, b) => count(b.id) - count(a.id) || createdMs(a) - createdMs(b));
    const keeper = sorted[0];
    for (const loser of sorted.slice(1)) {
      teams.filter((t) => t.competitionId === loser.id).forEach((t) => localTeams.update(t.id, { competitionId: keeper.id }));
      const merged = [...new Set([...(keeper.interestedIds || []), ...(loser.interestedIds || [])])];
      if (merged.length) localCompetitions.update(keeper.id, { interestedIds: merged });
      localCompetitions.remove(loser.id);
      deletedIds.add(loser.id);
    }
  }
}

export async function addCompetition(data) {
  if (useLocalStore()) return localCompetitions.add(data);
  try {
    const ref = await addDoc(competitionsRef(), { ...data, createdAt: serverTimestamp() });
    return { id: ref.id, ...data };
  } catch (error) { markFirebaseOffline(error); return localCompetitions.add(data); }
}

export async function updateCompetition(id, data) {
  if (useLocalStore()) return localCompetitions.update(id, data);
  try { return await setDoc(doc(db, 'competitions', id), data, { merge: true }); }
  catch (error) { markFirebaseOffline(error); return localCompetitions.update(id, data); }
}

export async function deleteCompetition(id) {
  if (useLocalStore()) {
    localTeams.getAll().filter((t) => t.competitionId === id).forEach((t) => localTeams.remove(t.id));
    return localCompetitions.remove(id);
  }
  try {
    const teamsSnap = await getDocs(query(collection(db, 'teams'), where('competitionId', '==', id)));
    const batch = writeBatch(db);
    teamsSnap.docs.forEach((teamDoc) => batch.delete(teamDoc.ref));
    batch.delete(doc(db, 'competitions', id));
    return await batch.commit();
  } catch (error) {
    markFirebaseOffline(error);
    localTeams.getAll().filter((t) => t.competitionId === id).forEach((t) => localTeams.remove(t.id));
    return localCompetitions.remove(id);
  }
}

export async function getCompetition(id) {
  if (useLocalStore()) return localCompetitions.getById(id);
  try {
    const snap = await getDoc(doc(db, 'competitions', id));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (error) { markFirebaseOffline(error); return localCompetitions.getById(id); }
}

// Toggle a member's interest in a competition (atomic array op → no races when
// several people flag interest at once).
const localInterest = (compId, memberId, interested) => {
  const c = localCompetitions.getById(compId);
  const set = new Set(c?.interestedIds || []);
  if (interested) set.add(memberId); else set.delete(memberId);
  localCompetitions.update(compId, { interestedIds: [...set] });
};
export async function setInterest(compId, memberId, interested) {
  if (useLocalStore()) return localInterest(compId, memberId, interested);
  try {
    return await updateDoc(doc(db, 'competitions', compId), {
      interestedIds: interested ? arrayUnion(memberId) : arrayRemove(memberId),
    });
  } catch (error) { markFirebaseOffline(error); return localInterest(compId, memberId, interested); }
}

// ── Teams ────────────────────────────────────────────
const sortByCreated = (a, b) => {
  const av = a.createdAt?.seconds ?? new Date(a.createdAt || 0).getTime() / 1000;
  const bv = b.createdAt?.seconds ?? new Date(b.createdAt || 0).getTime() / 1000;
  return av - bv;
};

export function subscribeTeams(competitionId, callback) {
  if (useLocalStore()) {
    return localTeams.subscribe((all) => callback(all.filter((t) => t.competitionId === competitionId)));
  }
  return onSnapshot(collection(db, 'teams'), (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((t) => t.competitionId === competitionId).sort(sortByCreated));
  }, (err) => { markFirebaseOffline(err); localTeams.subscribe((all) => callback(all.filter((t) => t.competitionId === competitionId))); });
}

export function subscribeAllTeams(callback) {
  if (useLocalStore()) return localTeams.subscribe(callback);
  return onSnapshot(collection(db, 'teams'), (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(sortByCreated));
  }, (err) => { markFirebaseOffline(err); localTeams.subscribe(callback); });
}

export async function addTeam(data) {
  const payload = { ...data, memberIds: data.memberIds || [] };
  if (useLocalStore()) return localTeams.add(payload);
  try {
    const ref = await addDoc(collection(db, 'teams'), { ...payload, createdAt: serverTimestamp() });
    return { id: ref.id, ...payload };
  } catch (error) { markFirebaseOffline(error); return localTeams.add(payload); }
}

export async function updateTeam(id, data) {
  if (useLocalStore()) return localTeams.update(id, data);
  try { return await setDoc(doc(db, 'teams', id), data, { merge: true }); }
  catch (error) { markFirebaseOffline(error); return localTeams.update(id, data); }
}

export async function deleteTeam(id) {
  if (useLocalStore()) return localTeams.remove(id);
  try { return await deleteDoc(doc(db, 'teams', id)); }
  catch (error) { markFirebaseOffline(error); return localTeams.remove(id); }
}

// ── Unstop add-by-link (request queue) ───────────────
// The browser can't call Unstop directly (no CORS) and the app has no server,
// so "Add by link" drops a request into `syncRequests`. The GitHub Action
// (scripts/unstop-sync.mjs) drains the queue on its next run and the new comp
// appears via the live listeners. Requires Firebase (not local-store) mode.
export async function queueUnstopRequest(url) {
  if (useLocalStore()) throw new Error('offline');
  return addDoc(collection(db, 'syncRequests'), { url, status: 'pending', requestedAt: serverTimestamp() });
}

// Move a member into a target team for a competition, pulling them out of any
// other team in the SAME competition first (one team per person per comp).
// Pass targetTeamId = null to just remove them from all teams in the comp.
export async function moveMemberToTeam(memberId, targetTeamId, compTeams) {
  const tasks = [];
  for (const t of compTeams) {
    const inTeam = t.memberIds?.includes(memberId);
    if (t.id === targetTeamId) {
      if (!inTeam) tasks.push(updateTeam(t.id, { memberIds: [...(t.memberIds || []), memberId] }));
    } else if (inTeam) {
      tasks.push(updateTeam(t.id, { memberIds: t.memberIds.filter((m) => m !== memberId) }));
    }
  }
  await Promise.all(tasks);
}
