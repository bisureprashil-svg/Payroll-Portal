// Data layer: Firebase (Firestore + Auth) when configured, otherwise a
// browser-only demo store in localStorage with the same interface.
import { firebaseConfig, AUTH, DEMO_PASSWORDS } from './config.js';
import { defaultPayPeriods } from './payperiods.js';

const FB = 'https://www.gstatic.com/firebasejs/13.5.1';
export const DEMO = !firebaseConfig.apiKey;

export function defaultSettings() {
  return {
    companies: ['Euro Asia', 'KTL'],
    departments: ['Blundell Yard', 'Chassis Shop', 'Forklift Shop'],
    reasons: [
      { name: 'Vacation request', requiresSupervisor: false },
      { name: 'Sick Call Request', requiresSupervisor: false },
      { name: 'Time card issue', requiresSupervisor: true },
      { name: 'OT approval', requiresSupervisor: true },
    ],
    supervisors: [],
    payrollEmails: [],
    portalUrl: '',
    payPeriods: defaultPayPeriods(),
    updatedAt: 0,
  };
}

let fb = null; // { db, auth, m: {firestore fns}, a: {auth fns} }
const listeners = new Set();
const LS = { settings: 'ppr.settings', requests: 'ppr.requests', session: 'ppr.session' };
const readLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const writeLS = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export async function init() {
  if (DEMO) return;
  const [{ initializeApp }, m, a] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
    import(`${FB}/firebase-auth.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  fb = { db: m.getFirestore(app), auth: a.getAuth(app), m, a };
  await fb.auth.authStateReady();
}

// ── Settings ────────────────────────────────────────────────────────────────
function mergeSettings(s) {
  return { ...defaultSettings(), ...(s || {}) };
}

export async function getSettings() {
  if (DEMO) return mergeSettings(readLS(LS.settings, null));
  const snap = await fb.m.getDoc(fb.m.doc(fb.db, 'config', 'settings'));
  return mergeSettings(snap.exists() ? snap.data() : null);
}

export async function saveSettings(s) {
  const data = { ...s, updatedAt: Date.now() };
  if (DEMO) return writeLS(LS.settings, data);
  await fb.m.setDoc(fb.m.doc(fb.db, 'config', 'settings'), data);
}

// ── Requests ────────────────────────────────────────────────────────────────
export async function createRequest(req) {
  if (DEMO) {
    const all = readLS(LS.requests, []);
    const id = 'r' + Math.random().toString(36).slice(2, 10);
    all.push({ ...req, id });
    writeLS(LS.requests, all);
    listeners.forEach((cb) => cb(all));
    return id;
  }
  const ref = await fb.m.addDoc(fb.m.collection(fb.db, 'requests'), req);
  return ref.id;
}

export function subscribeRequests(cb) {
  if (DEMO) {
    listeners.add(cb);
    cb(readLS(LS.requests, []));
    const onStorage = (e) => { if (e.key === LS.requests) cb(readLS(LS.requests, [])); };
    window.addEventListener('storage', onStorage);
    return () => { listeners.delete(cb); window.removeEventListener('storage', onStorage); };
  }
  const q = fb.m.query(fb.m.collection(fb.db, 'requests'), fb.m.orderBy('createdAt', 'desc'));
  return fb.m.onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    (err) => { console.error(err); cb(null, err); });
}

export async function updateRequest(id, patch, historyEntry) {
  if (DEMO) {
    const all = readLS(LS.requests, []);
    const i = all.findIndex((r) => r.id === id);
    if (i < 0) throw new Error('Request not found');
    all[i] = { ...all[i], ...patch, history: [...(all[i].history || []), historyEntry] };
    writeLS(LS.requests, all);
    listeners.forEach((cb) => cb(all));
    return all[i];
  }
  await fb.m.updateDoc(fb.m.doc(fb.db, 'requests', id), {
    ...patch, history: fb.m.arrayUnion(historyEntry),
  });
}

export async function deleteRequest(id) {
  if (DEMO) {
    const all = readLS(LS.requests, []).filter((r) => r.id !== id);
    writeLS(LS.requests, all);
    listeners.forEach((cb) => cb(all));
    return;
  }
  await fb.m.deleteDoc(fb.m.doc(fb.db, 'requests', id));
}

// ── Sign-in ─────────────────────────────────────────────────────────────────
// kind: 'staff' (dashboard password) or 'admin' (admin password)
export async function login(kind, password) {
  if (DEMO) return password === DEMO_PASSWORDS[kind];
  const email = kind === 'admin' ? AUTH.adminEmail : AUTH.staffEmail;
  try {
    await fb.a.signInWithEmailAndPassword(fb.auth, email, password + AUTH.passwordSuffix);
    return true;
  } catch (e) {
    console.warn(e.code);
    return false;
  }
}

export function signedInKind() {
  if (DEMO) return loadSession()?.kind || null;
  const email = fb.auth.currentUser?.email;
  if (!email) return null;
  return email === AUTH.adminEmail ? 'admin' : 'staff';
}

export function saveSession(session) {
  if (session) sessionStorage.setItem(LS.session, JSON.stringify(session));
  else sessionStorage.removeItem(LS.session);
}
export function loadSession() {
  try { return JSON.parse(sessionStorage.getItem(LS.session)); } catch { return null; }
}

export async function logout() {
  saveSession(null);
  if (DEMO) return;
  await fb.a.signOut(fb.auth);
}

export function resetDemo() {
  Object.values(LS).forEach((k) => localStorage.removeItem(k));
  sessionStorage.clear();
}
