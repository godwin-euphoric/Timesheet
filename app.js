// ══════════════════════════════════════════════════════════════════════════
//  CONFIG
// ══════════════════════════════════════════════════════════════════════════

const firebaseConfig = {
  apiKey:            "AIzaSyAC_ExyTix922T7dBG1j_FAyTTzBgjKEDY",
  authDomain:        "timesheet-be682.firebaseapp.com",
  projectId:         "timesheet-be682",
  storageBucket:     "timesheet-be682.firebasestorage.app",
  messagingSenderId: "1004023329023",
  appId:             "1:1004023329023:web:a66721470a3c335a7edcca"
};

const EMAILJS_PUBLIC_KEY  = 'PASTE_YOUR_EMAILJS_PUBLIC_KEY';
const EMAILJS_SERVICE_ID  = 'PASTE_YOUR_SERVICE_ID';
const EMAILJS_TEMPLATE_ID = 'PASTE_YOUR_TEMPLATE_ID';

// ══════════════════════════════════════════════════════════════════════════
//  FIREBASE INIT
// ══════════════════════════════════════════════════════════════════════════

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db   = firebase.firestore();
emailjs.init(EMAILJS_PUBLIC_KEY);

// ══════════════════════════════════════════════════════════════════════════
//  STATE
// ══════════════════════════════════════════════════════════════════════════

const state = {
  user:             null,
  mainMonth:        currentMonth(),
  mainDate:         todayStr(),
  monthlyMonth:     currentMonth(),
  yearlyYear:       new Date().getFullYear(),
  settingsMonth:    currentMonth(),
  settingsMetadata: [],
  monthlyLeaves:       [],
  monthlyLeaveReasons: {},
  cache:            {},   // month → data
  allMonthsCache:   null,
  userDataCache:    null, // user-level doc (fmCategories, fmLog)
  lastAdjustment:   null,
  lastMonthlyEdit:  null,
  // Diet tab (Gemini key / calorie target — shared with Regimen tab)
  dietSettings:     null,
  // Regimen tab
  regDate:          todayStr(),
  regMonthCache:    {},
  regMode:          'pro+',
  regProteinSources: null,
  // Habits tab
  habitsMonth:      currentMonth(),
  habitsMonthCache: {},
  habitsCustom:     { wellness: [] },
  userRole:         null,
  // Diet tab weight log
  weightEntries:    null,
  weightCalories:   null,
  // 100 Days Challenge tab
  challenge100EntryMode: 'upload', // 'upload' (default) or 'manual' — controls whether the current-week column is editable
};

// ══════════════════════════════════════════════════════════════════════════
//  HELPERS
// ══════════════════════════════════════════════════════════════════════════

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatMonth(m) {
  const [y, mon] = m.split('-').map(Number);
  return new Date(y, mon - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

function formatMonthShort(m) {
  const [y, mon] = m.split('-').map(Number);
  return new Date(y, mon - 1, 1).toLocaleString('en-US', { month: 'short' });
}

function formatDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', weekday: 'short'
  });
}

function daysInMonth(year, mon) {
  return new Date(year, mon, 0).getDate();
}

let toastToken = 0;
function showToast(msg, ms = 2500) {
  const t = document.getElementById('toast');
  const myToken = ++toastToken;
  const sticky = ms === 0;
  t.textContent = sticky ? msg + ' (tap to dismiss)' : msg;
  t.classList.add('show');
  t.classList.toggle('sticky', sticky);
  t.onclick = () => { t.classList.remove('show', 'sticky'); };
  if (!sticky) {
    setTimeout(() => { if (myToken === toastToken) t.classList.remove('show'); }, ms);
  }
}

// ══════════════════════════════════════════════════════════════════════════
//  AUTH
// ══════════════════════════════════════════════════════════════════════════

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

// Android/desktop Chrome: the browser says when the app can be installed, and the
// Install button replays that prompt. iOS has no equivalent, see ios-ath-banner.
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!sessionStorage.getItem('install_dismissed')) document.getElementById('install-banner').classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.getElementById('install-banner').classList.add('hidden');
});

async function installApp() {
  if (!deferredInstallPrompt) return;
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null; // a prompt can only be used once
  document.getElementById('install-banner').classList.add('hidden');
  promptEvent.prompt();
  await promptEvent.userChoice;
}

// Fallback path — kept in case Google Identity Services hasn't taken over the
// button (see initGoogleIdentityServices below). Both Firebase's own popup and
// redirect helpers are unreliable across browsers: signInWithRedirect throws
// auth/missing-initial-state on iOS home-screen apps (sessionStorage doesn't
// survive the full-page navigation there), and signInWithPopup hangs on Chrome
// because it polls popup.closed, which Chrome's Cross-Origin-Opener-Policy
// enforcement silently blocks. Google Identity Services avoids both.
function signInWithGoogle() {
  if (isHomeScreenAppIOS()) { startSameWindowGoogleSignIn(); return; }
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  auth.signInWithPopup(provider).catch(e => {
    if (e.code !== 'auth/popup-closed-by-user') showToast('Sign-in failed: ' + (e.code || '?') + ' — ' + e.message, 0);
  });
}

const GOOGLE_OAUTH_CLIENT_ID = '1004023329023-9vqb3s7hsld3hodald9mghgloqfvuca2.apps.googleusercontent.com';

function handleGoogleCredential(response) {
  const credential = firebase.auth.GoogleAuthProvider.credential(response.credential);
  auth.signInWithCredential(credential).catch(e => {
    document.getElementById('pwa-signin-overlay')?.classList.add('hidden');
    showToast('Sign-in failed: ' + (e.code || '?') + ' — ' + e.message, 0);
  });
}

// iOS home-screen apps: a sign-in popup can't hand its result back to the app, so Google's
// page opens in the same window and returns the ID token in the URL fragment. The nonce is
// kept in localStorage because sessionStorage doesn't survive that navigation (see above).
// Needs GOOGLE_SIGNIN_RETURN_URL in the OAuth client's "Authorized redirect URIs".
const GOOGLE_SIGNIN_RETURN_URL = 'https://godwin-euphoric.github.io/Timesheet/';

function isHomeScreenAppIOS() {
  return window.navigator.standalone === true;
}

function startSameWindowGoogleSignIn() {
  const nonce = crypto.randomUUID();
  localStorage.setItem('google_signin_nonce', nonce);
  const params = new URLSearchParams({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    redirect_uri: GOOGLE_SIGNIN_RETURN_URL,
    response_type: 'id_token',
    scope: 'openid email profile',
    prompt: 'select_account',
    nonce,
  });
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

function completeSameWindowGoogleSignIn() {
  const params  = new URLSearchParams(location.hash.slice(1));
  const idToken = params.get('id_token');
  const error   = params.get('error');
  if (!idToken && !error) return;
  history.replaceState(null, '', location.pathname + location.search); // token out of the URL
  const nonce = localStorage.getItem('google_signin_nonce');
  localStorage.removeItem('google_signin_nonce');
  if (error) {
    if (error !== 'access_denied') showToast('Sign-in failed: ' + error, 0);
    return;
  }
  const payload = JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  if (!nonce || payload.nonce !== nonce) { showToast('Sign-in failed: please try again', 0); return; }
  document.getElementById('pwa-signin-overlay')?.classList.remove('hidden');
  handleGoogleCredential({ credential: idToken });
}
completeSameWindowGoogleSignIn();

function initGoogleIdentityServices() {
  if (isHomeScreenAppIOS()) return; // keeps the plain button, which uses the same-window flow
  if (!window.google?.accounts?.id) { setTimeout(initGoogleIdentityServices, 300); return; }
  const container = document.getElementById('gis-button-container');
  google.accounts.id.initialize({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    callback: handleGoogleCredential,
    ux_mode: 'popup',
  });
  google.accounts.id.renderButton(container, { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', width: 280 });
  // Only swap to the Google-rendered button once it actually appears — if this
  // origin isn't yet added to "Authorized JavaScript origins" in Google Cloud
  // Console, renderButton silently no-ops and the classic button stays usable.
  setTimeout(() => {
    if (container.querySelector('iframe')) {
      container.classList.remove('hidden');
      document.getElementById('btn-google').classList.add('hidden');
    }
  }, 1200);
}
initGoogleIdentityServices();


function doSignOut() {
  auth.signOut();
}

auth.onAuthStateChanged(user => {
  state.user = user;
  state.cache = {};
  state.allMonthsCache = null;
  state.userDataCache  = null;
  state.dietSettings     = null;
  state.regMonthCache    = {};
  state.regProteinSources = null;
  state.userRole         = null;
  state.weightEntries    = null;
  state.weightCalories   = null;
  state.gsheet           = null;
  state.gsPending        = [];
  state.gdrive           = null;
  state.driveFolderId    = null;
  gdSeq++;

  if (user) {
    document.getElementById('pwa-signin-overlay')?.classList.add('hidden');
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    const avatar = document.getElementById('user-avatar');
    if (user.photoURL) { avatar.src = user.photoURL; avatar.style.display = 'block'; }
    else avatar.style.display = 'none';
    const avatarM = document.getElementById('user-avatar-mobile');
    if (avatarM) { if (user.photoURL) { avatarM.src = user.photoURL; avatarM.style.display = 'block'; } }
    const nameM = document.getElementById('mobile-user-name');
    if (nameM) nameM.textContent = user.displayName || user.email || '';
    // iOS Safari (non-standalone): prompt to add to home screen after first sign-in
    if (isIOS() && !window.navigator.standalone && !sessionStorage.getItem('ios_ath_dismissed')) {
      document.getElementById('ios-ath-banner').classList.remove('hidden');
    }
    initApp();
  } else {
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
  }
});

// ══════════════════════════════════════════════════════════════════════════
//  FIRESTORE — MONTH DATA
// ══════════════════════════════════════════════════════════════════════════

function monthRef(month) {
  return db.collection('users').doc(state.user.uid).collection('months').doc(month);
}

async function getMonthData(month) {
  if (state.cache[month]) return state.cache[month];
  const doc = await monthRef(month).get();
  const data = doc.exists ? doc.data() : { categories: [], leaves: [], entries: {} };
  if (!data.entries)       data.entries       = {};
  if (!data.leaves)        data.leaves        = [];
  if (!data.categories)    data.categories    = [];
  if (!data.wastedEntries) data.wastedEntries = {};
  state.cache[month] = data;
  return data;
}

async function saveMonthData(month, data) {
  await monthRef(month).set(data);
  state.cache[month] = data;
  state.allMonthsCache = null;
}

async function getAllMonths() {
  if (state.allMonthsCache) return state.allMonthsCache;
  const snap = await db.collection('users').doc(state.user.uid).collection('months').get();
  const result = {};
  snap.forEach(doc => {
    const d = doc.data();
    if (!d.entries)       d.entries       = {};
    if (!d.leaves)        d.leaves        = [];
    if (!d.categories)    d.categories    = [];
    if (!d.wastedEntries) d.wastedEntries = {};
    result[doc.id] = d;
    state.cache[doc.id] = d;
  });
  state.allMonthsCache = result;
  return result;
}

// ══════════════════════════════════════════════════════════════════════════
//  FIRESTORE — USER DATA (FM categories + FM log)
// ══════════════════════════════════════════════════════════════════════════

function userRef() {
  return db.collection('users').doc(state.user.uid);
}

async function getUserData(fresh) {
  if (state.userDataCache && !fresh) return state.userDataCache;
  const doc = await userRef().get();
  const data = doc.exists ? doc.data() : {};
  if (!data.fmCategories) data.fmCategories = [];
  if (!data.fmLog)        data.fmLog        = [];
  if (!data.habits)       data.habits       = [];
  if (!data.habitLog)     data.habitLog     = {};
  if (!data.challenge100Participants)   data.challenge100Participants   = [];
  if (!data.challenge100Progress)       data.challenge100Progress       = {};
  if (!data.challenge100PendingReview)  data.challenge100PendingReview  = {};
  if (!data.challenge100CorrectionNotes) data.challenge100CorrectionNotes = [];
  if (!data.challenge100Frozen)          data.challenge100Frozen          = [];
  state.userDataCache = data;
  return data;
}

async function saveUserData(patch) {
  await userRef().set(patch, { merge: true });
  Object.assign(state.userDataCache || (state.userDataCache = {}), patch);
}

// ══════════════════════════════════════════════════════════════════════════
//  APP INIT & TABS
// ══════════════════════════════════════════════════════════════════════════

function initApp() {
  const month = currentMonth();
  document.getElementById('main-month').value     = month;
  document.getElementById('monthly-month').value  = month;
  document.getElementById('settings-month').value = month;
  initYearSelector();
  loadMainTab();
  checkUserAccess();
  window.addEventListener('scroll', () => {
    document.getElementById('back-to-top-btn')?.classList.toggle('visible', window.scrollY > 250);
  });
}

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    ({ main: loadMainTab, monthly: loadMonthlyTab, yearly: loadYearlyTab, habits: loadHabitsTab, challenge100: loadChallenge100Tab, excelimport: loadExcelImportTab, goals: loadGoalsTab, drive: loadDriveTab, planner: loadPlannerTab, settings: loadSettingsTab, regimen: loadRegimenTab, expenses: loadExpensesTab, admin: loadAdminTab })[btn.dataset.tab]?.();
  });
});

// ══════════════════════════════════════════════════════════════════════════
//  MAIN TAB
// ══════════════════════════════════════════════════════════════════════════

async function loadMainTab() {
  const data = await getMonthData(state.mainMonth);
  loadMainDateDropdown(data);
  loadMainCategories(data);
  loadWastedCategories();
  await loadMonthlySummary(data);
  renderWastedMonthSummary(data);  // also sets wasted chip
  await renderDayEntries();
  renderMainNotes(data);
  const ud = await getUserData();
  updateMediaFields();
  renderMediaTables(ud.mediaLog || []);
  loadFMTracker();
}

let mainNotesTimer = null;
function renderMainNotes(data) {
  const ta = document.getElementById('main-notes');
  if (!ta) return;
  ta.value = data.notes || '';
  ta.oninput = () => {
    clearTimeout(mainNotesTimer);
    const month = state.mainMonth;
    mainNotesTimer = setTimeout(async () => {
      const d = await getMonthData(month);
      const val = ta.value.trim();
      if (val) d.notes = val; else delete d.notes;
      await saveMonthData(month, d);
    }, 800);
  };
}

function loadWastedCategories() {
  const sel = document.getElementById('wasted-category');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Select --</option>' +
    WASTED_SUBS.map(w => `<option value="${w}">${w}</option>`).join('');
}

function loadMainDateDropdown(data) {
  const [year, mon] = state.mainMonth.split('-').map(Number);
  const total = daysInMonth(year, mon);
  const leavesSet = new Set(data.leaves);
  const dayNames  = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const sel = document.getElementById('main-date');
  sel.innerHTML = '';

  for (let day = 1; day <= total; day++) {
    const dt = new Date(year, mon - 1, day);
    const ds = `${state.mainMonth}-${String(day).padStart(2, '0')}`;
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const isLeave   = leavesSet.has(ds);
    const opt = document.createElement('option');
    opt.value = ds;
    let label = `${String(day).padStart(2, '0')} ${formatMonthShort(state.mainMonth)} (${dayNames[dt.getDay()]})`;
    if (isWeekend)    label += '  [Weekend]';
    else if (isLeave) label += '  [Leave]';
    opt.textContent = label;
    if (isWeekend || isLeave) opt.style.color = '#aaa';
    if (ds === state.mainDate) opt.selected = true;
    sel.appendChild(opt);
  }

  if (!state.mainDate || !Array.from(sel.options).find(o => o.selected)) {
    const today = todayStr();
    const todayOpt = Array.from(sel.options).find(o => o.value === today);
    if (todayOpt) { todayOpt.selected = true; state.mainDate = today; }
    else { state.mainDate = sel.value; }
  }
}

function loadMainCategories(data) {
  const sel = document.getElementById('main-category');
  sel.innerHTML = '<option value="">-- Select --</option>';
  data.categories.forEach(c => {
    if (c.category === FITNESS_CAT) {
      // Replace Fitness with its splits so they can be logged directly
      FITNESS_LOG_SUBS.forEach(sub => {
        const opt = document.createElement('option');
        opt.value = sub; opt.textContent = FITNESS_LABELS[sub] || sub;
        sel.appendChild(opt);
      });
      return;
    }
    const opt = document.createElement('option');
    opt.value = c.category; opt.textContent = c.category;
    sel.appendChild(opt);
  });
  // Sleep is a separate metric, but loggable here too
  const sleepOpt = document.createElement('option');
  sleepOpt.value = '__SLEEP__'; sleepOpt.textContent = '😴 Sleep';
  sel.appendChild(sleepOpt);
}

// Sleep averages: total sleep ÷ elapsed days (month start / Jun 1 → today, inclusive)
async function renderSleepAverages(mainData) {
  const todayD = new Date();
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const tStr = ymd(todayD);

  // ── Monthly average (for the Main tab month) ──
  const month = state.mainMonth;
  const [my, mm] = month.split('-').map(Number);
  const monthSleep = mainData.sleep || {};
  let mSum = 0, mDays = 0;
  const monthEnd = daysInMonth(my, mm);
  for (let d = 1; d <= monthEnd; d++) {
    const ds = `${month}-${String(d).padStart(2,'0')}`;
    if (ds > tStr) break;            // up to and including today
    mDays++;
    mSum += monthSleep[ds] || 0;
  }
  // Colour the chip background based on the average
  const sleepBg = avg => avg >= 7 ? '#166534' : avg >= 6 ? '#854d0e' : '#7f1d1d';
  function paintChip(chipId, avg, show) {
    const chip = document.getElementById(chipId);
    if (!chip) return;
    if (show) {
      chip.style.background = sleepBg(avg);
      chip.style.color = '#fff';
      chip.style.borderColor = 'transparent';
    } else {
      chip.style.background = '';
      chip.style.color = '';
      chip.style.borderColor = '';
    }
  }

  const mAvg = mDays > 0 ? Math.round((mSum / mDays) * 100) / 100 : 0;
  const mEl = document.getElementById('sleep-avg-month');
  if (mEl) mEl.textContent = mDays > 0 ? `${mAvg} hrs` : '—';
  paintChip('sleep-avg-month-chip', mAvg, mDays > 0);

  // Sleep miss count: all days this month up to today with no sleep entry
  let missCount = 0;
  for (let d = 1; d <= monthEnd; d++) {
    const ds = `${month}-${String(d).padStart(2,'0')}`;
    if (ds > tStr) break;
    if (!(monthSleep[ds] > 0)) missCount++;
  }
  const badge = document.getElementById('sleep-miss-badge');
  if (badge) {
    if (missCount > 0) {
      badge.textContent = missCount;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  // ── Yearly average (Jun 1 → today across all months, inclusive) ──
  const allData = await getAllMonths();
  let ySum = 0;
  Object.entries(allData).forEach(([, d]) => {
    Object.entries(d.sleep || {}).forEach(([date, h]) => {
      if (date >= SLEEP_AVG_START && date <= tStr) ySum += h || 0;
    });
  });
  const start = new Date(SLEEP_AVG_START + 'T00:00:00');
  const todayMid = new Date(todayD.getFullYear(), todayD.getMonth(), todayD.getDate());
  const yDays = Math.floor((todayMid - start) / 86400000) + 1;
  const yAvg = yDays > 0 ? Math.round((ySum / yDays) * 100) / 100 : 0;
  const yEl = document.getElementById('sleep-avg-year');
  if (yEl) yEl.textContent = yDays > 0 ? `${yAvg} hrs` : '—';
  paintChip('sleep-avg-year-chip', yAvg, yDays > 0);
}

// ── Hours by Type pie (categories grouped by their Settings "Type") ──────
// Validated categorical colours for the dark card surface; slices keep the
// order of the categories list so a type keeps its colour as hours change.
const TYPE_PIE_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9'];
const TYPE_PIE_OTHER  = '#5b6b85';

function renderTypePie(data) {
  const box = document.getElementById('type-pie');
  if (!box) return;

  // Sum the month's hours per type (an untyped category is its own group)
  const groups = new Map();
  (data.categories || []).forEach(c => {
    const name = (c.type || '').trim() || c.category;
    let hrs = 0;
    Object.values(data.entries || {}).forEach(dayE => { hrs += dayE[c.category] || 0; });
    const g = groups.get(name) || { name, hrs: 0, cats: [] };
    g.hrs += hrs; g.cats.push(c.category);
    groups.set(name, g);
  });
  drawDonut(box, [...groups.values()], 'Hours by type this month');
}

// Per-type split pies: hours of each category inside one Type.
// Type names match loosely (case, spaces and hyphens ignored).
const TYPE_SPLIT_PIES = [
  { type: 'PROD',        boxId: 'prod-pie' },
  { type: 'Office Prod', boxId: 'officeprod-pie' },
];
const normType = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function renderTypeSplitPies(data) {
  TYPE_SPLIT_PIES.forEach(({ type, boxId }) => {
    const box = document.getElementById(boxId);
    if (!box) return;
    const cats = (data.categories || []).filter(c => normType(c.type) === normType(type));
    if (!cats.length) {
      box.innerHTML = `<span class="empty-inline">No categories have Type "${type}" — set it in Settings.</span>`;
      return;
    }
    const groups = cats.map(c => {
      let hrs = 0;
      Object.values(data.entries || {}).forEach(dayE => { hrs += dayE[c.category] || 0; });
      return { name: c.category, hrs, cats: [c.category] };
    });
    drawDonut(box, groups, `${type} hours by category this month`, `No ${type} hours logged this month`);
  });
}

// ── Daily average bars (month so far, today included) ─────────────────────
// A bar sums every category whose name matches one of its names (normType),
// so variants like "Story" / "Story Book" land in the same bar.
// tone colours the bar: wastage red, AI yellow, everything else green.
const AVG_BARS = [
  { label: 'AI Study',       names: ['aistudy'], tone: 'ai' },
  { label: 'AI Office',      names: ['aioffice'], tone: 'ai' },
  { label: 'FM Other',       names: ['fmother'] },
  { label: 'FM SS',          names: ['fmss'] },
  { label: 'Wastage',        waste: true, tone: 'waste' },
  { label: 'Fitness & Body', names: ['fitnessbody', 'fitness'] },
  { label: 'GK',             names: ['gk'] },
  { label: 'StoryBook',      names: ['story', 'storybook', 'storybooks'] },
  { label: 'Short Film / Movies', names: ['movies', 'movie', 'shortfilm', 'shortfilms', 'sf', 'shortfilmsmovies', 'shortfilmmovies'] },
  { label: 'Books',          names: ['books', 'book', 'bookreading', 'reading'] },
];

function renderAvgBars(data) {
  const box = document.getElementById('avg-bars');
  if (!box || !data) return;
  const [y, m] = state.mainMonth.split('-').map(Number);
  const now = new Date();
  const cur = now.getFullYear() * 12 + now.getMonth(), sel = y * 12 + m - 1;
  const days = sel < cur ? daysInMonth(y, m) : sel === cur ? now.getDate() : 0;
  document.getElementById('avg-bars-days').textContent = days ? `${days} day${days > 1 ? 's' : ''}` : '';
  if (!days) { box.innerHTML = `<span class="empty-inline">This month hasn't started yet</span>`; return; }

  const today = todayStr();
  const r2 = n => Math.round(n * 100) / 100;
  const bars = AVG_BARS.map(b => {
    let hrs = 0, found = true;
    if (b.waste) {
      const dates = new Set([...Object.keys(data.wastedBreakdown || {}), ...Object.keys(data.wastedEntries || {})]);
      dates.forEach(ds => {
        if (ds <= today) { const bd = getWastedBreakdown(data, ds); WASTED_SUBS.forEach(s => { hrs += bd[s] || 0; }); }
      });
    } else {
      const cats = (data.categories || []).filter(c => b.names.includes(normType(c.category)));
      found = cats.length > 0;
      Object.entries(data.entries || {}).forEach(([ds, dayE]) => {
        if (ds <= today) cats.forEach(c => { hrs += dayE[c.category] || 0; });
      });
    }
    return { ...b, found, total: r2(hrs), avg: r2(hrs / days) };
  }).sort((a, b) => b.avg - a.avg);

  const max = Math.max(...bars.map(b => b.avg)) || 1;
  box.innerHTML = bars.map(b => {
    const tip = b.found
      ? `${b.label}: ${b.avg} hrs/day (${b.total} hrs over ${days} days)`
      : `${b.label}: no category with this name this month`;
    const h = b.avg > 0 ? `max(3px, ${(b.avg / max * 100).toFixed(1)}%)` : '0';
    return `
    <div class="avg-col" title="${escHtml(tip)}">
      <span class="avg-col-plot">
        <span class="avg-col-val">${b.found ? b.avg + ' h' : '—'}</span>
        <span class="avg-col-fill avg-tone-${b.tone || 'good'}" style="height:${h}"></span>
      </span>
      <span class="avg-col-name">${escHtml(b.label)}</span>
    </div>`;
  }).join('');
}

// ── FM - SS weekly hours line (last 12 weeks, Mon–Sun) ───────────────────
const FMSS_WEEKS = 12;

async function renderFmssWeeklyLine() {
  const box = document.getElementById('fmss-weekly-line');
  if (!box) return;
  const allMonths = await getAllMonths();

  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const thisMon = new Date(today); thisMon.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const weeks = [];
  for (let i = FMSS_WEEKS - 1; i >= 0; i--) {
    const start = new Date(thisMon); start.setDate(thisMon.getDate() - i * 7);
    const end   = new Date(start);   end.setDate(start.getDate() + 6);
    weeks.push({ start: ymd(start), end: ymd(end), startD: start, hrs: 0, current: i === 0 });
  }

  // The FM - SS category name can differ per month, so find it in each month
  Object.values(allMonths).forEach(data => {
    const ss = (data.categories || []).find(c => /fm\s*-?\s*ss/i.test(c.category));
    if (!ss) return;
    Object.entries(data.entries || {}).forEach(([ds, dayE]) => {
      const w = weeks.find(w => ds >= w.start && ds <= w.end);
      if (w) w.hrs += dayE[ss.category] || 0;
    });
  });
  weeks.forEach(w => { w.hrs = Math.round(w.hrs * 100) / 100; });

  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const lbl = d => `${d.getDate()} ${mon[d.getMonth()]}`;

  // Geometry (viewBox units); y-axis always starts at 0 with a "nice" top
  // Draw at the box's real width so text stays at its CSS size
  const W = Math.max(box.clientWidth || 720, 300), H = 220, pl = 34, pr = 28, pt = 16, pb = 28;
  const max = Math.max(...weeks.map(w => w.hrs));
  const step = [1, 2, 2.5, 5, 10, 15, 20, 25, 50].find(s => s * 4 >= max) || Math.ceil(max / 4);
  const top = step * 4;
  const x = i => pl + i * (W - pl - pr) / (weeks.length - 1);
  const y = v => pt + (1 - v / top) * (H - pt - pb);

  const grid = [0, 1, 2, 3, 4].map(k => `
    <line x1="${pl}" x2="${W - pr}" y1="${y(k * step)}" y2="${y(k * step)}" class="wl-grid"/>
    <text x="${pl - 6}" y="${y(k * step) + 4}" text-anchor="end" class="wl-axis">${k * step}</text>`).join('');
  const every = W < 520 ? 3 : 2;   // fewer date labels on narrow screens
  const xLabels = weeks.map((w, i) => (weeks.length - 1 - i) % every === 0
    ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="wl-axis">${lbl(w.startD)}</text>` : '').join('');
  const line = weeks.map((w, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(w.hrs).toFixed(1)}`).join(' ');
  const last = weeks[weeks.length - 1];
  const band = (W - pl - pr) / (weeks.length - 1);
  const hits = weeks.map((w, i) => `
    <g class="wl-pt">
      <rect x="${x(i) - band / 2}" y="${pt}" width="${band}" height="${H - pt - pb}" class="wl-hit"/>
      <line x1="${x(i)}" x2="${x(i)}" y1="${pt}" y2="${H - pb}" class="wl-cross"/>
      <circle cx="${x(i)}" cy="${y(w.hrs)}" r="4" class="wl-dot"/>
      <title>Week of ${lbl(w.startD)}${w.current ? ' (this week, so far)' : ''}: ${w.hrs} hrs</title>
    </g>`).join('');

  box.innerHTML = `
    <svg class="wl-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="FM - SS hours per week, last ${FMSS_WEEKS} weeks">
      ${grid}${xLabels}
      <path d="${line}" class="wl-line"/>
      <text x="${x(weeks.length - 1) - 8}" y="${y(last.hrs) - 10}" text-anchor="end" class="wl-val">${last.hrs} hrs this week</text>
      ${hits}
    </svg>`;
}

// Suggest labels used before, so the same work keeps the same name
async function fillFmOtherLabelSuggestions() {
  const list = document.getElementById('fm-other-label-list');
  if (!list) return;
  const all = await getAllMonths();
  const seen = new Map();
  Object.values(all).forEach(d => Object.values(d.fmOtherNotes || {}).forEach(arr =>
    arr.forEach(n => { if (n.label && !seen.has(n.label.toLowerCase())) seen.set(n.label.toLowerCase(), n.label); })));
  list.innerHTML = [...seen.values()].sort().map(l => `<option value="${escHtml(l)}">`).join('');
}

// ── FM Other labels ("what was it?") ─────────────────────────────────────
// Stored per month as fmOtherNotes[date] = [{ label, hours }]. Only labelled
// hours are stored; the rest of the day's FM Other hours are "Not mentioned".
const FM_NOT_MENTIONED = 'Not mentioned';
const isFmOtherCat = c => /fm\s*-?\s*other/i.test(c || '');
const fmR2 = n => Math.round(n * 100) / 100;

function fmOtherLabelText(notes) {
  const list = (notes || []).filter(n => n.label && n.hours > 0);
  if (list.length === 1) return list[0].label;
  return list.map(n => `${n.label} (${fmR2(n.hours)}h)`).join(', ');
}

// "Editing" → all the day's hours; "Editing (2h), Music" → 2h + the rest.
function parseFmOtherLabels(text, dayHrs) {
  const parts = (text || '').split(',').map(s => s.trim()).filter(Boolean).map(p => {
    const m = p.match(/^(.*?)\s*\(\s*(\d+(?:\.\d+)?)\s*h?\s*\)$/i);
    return m && m[1].trim() ? { label: m[1].trim(), hours: +m[2] } : { label: p, hours: null };
  });
  const fixed = parts.reduce((s, p) => s + (p.hours || 0), 0);
  const open = parts.filter(p => p.hours === null);
  const share = open.length ? Math.max(0, dayHrs - fixed) / open.length : 0;
  const merged = [];
  parts.forEach(p => {
    const hrs = fmR2(p.hours === null ? share : p.hours);
    if (hrs <= 0) return;
    const ex = merged.find(n => n.label.toLowerCase() === p.label.toLowerCase());
    if (ex) ex.hours = fmR2(ex.hours + hrs); else merged.push({ label: p.label, hours: hrs });
  });
  return merged;
}

// Monthly-table cell for the day's FM Other labels (editable when there are hours)
function fmLabelCell(date, dayHrs, notes, editable, extraCls = '') {
  const txt = fmOtherLabelText(notes);
  const cls = `fm-label-cell${extraCls ? ' ' + extraCls : ''}${txt ? ' has-label' : ''}`;
  if (!editable || dayHrs <= 0) return `<td class="${cls}">${escHtml(txt)}</td>`;
  return `<td class="${cls} fm-label-editable" data-date="${date}" data-hrs="${dayHrs}" title="${escHtml(txt || 'Click to add what this was')}">${escHtml(txt)}</td>`;
}

function addFmOtherLabel(data, date, label, hrs) {
  if (!data.fmOtherNotes) data.fmOtherNotes = {};
  const list = data.fmOtherNotes[date] || (data.fmOtherNotes[date] = []);
  const ex = list.find(n => n.label.toLowerCase() === label.toLowerCase());
  if (ex) ex.hours = fmR2(ex.hours + hrs); else list.push({ label, hours: fmR2(hrs) });
}

// FM Other pie: month's FM Other hours split by label
function renderFmOtherPie(data) {
  const box = document.getElementById('fmother-pie');
  if (!box) return;
  const cat = (data.categories || []).find(c => isFmOtherCat(c.category));
  if (!cat) { box.innerHTML = `<span class="empty-inline">No FM Other category this month</span>`; return; }
  const sums = new Map();
  let notMentioned = 0;
  Object.entries(data.entries || {}).forEach(([ds, dayE]) => {
    const total = dayE[cat.category] || 0;
    if (total <= 0) return;
    const notes = ((data.fmOtherNotes || {})[ds] || []).filter(n => n.label && n.hours > 0);
    const labelled = notes.reduce((s, n) => s + n.hours, 0);
    const scale = labelled > total ? total / labelled : 1;   // hours edited down after labelling
    notes.forEach(n => {
      const key = n.label.toLowerCase();
      const g = sums.get(key) || { name: n.label, hrs: 0 };
      g.hrs += n.hours * scale;
      sums.set(key, g);
    });
    notMentioned += Math.max(0, total - labelled);
  });
  const groups = [...sums.values()].sort((a, b) => b.hrs - a.hrs).map(g => ({ ...g, cats: [g.name] }));
  if (notMentioned > 0) groups.push({ name: FM_NOT_MENTIONED, hrs: notMentioned, cats: [FM_NOT_MENTIONED], other: true });
  drawDonut(box, groups, 'FM Other hours by work this month', 'No FM Other hours logged this month');
}

// Waste pie: month's Social + Unwanted hours split by sub-category
function renderWastePie(data) {
  const box = document.getElementById('waste-pie');
  if (!box) return;
  const bd = data.wastedBreakdown || {};
  const sums = Object.fromEntries(WASTED_SUBS.map(k => [k, 0]));
  let unspecified = 0;
  Object.entries(data.wastedEntries || {}).forEach(([date, arr]) => {
    const dayBd = bd[date];
    if (dayBd) WASTED_SUBS.forEach(k => { sums[k] += dayBd[k] || 0; });
    else arr.forEach(e => { unspecified += e.hours || 0; });   // older days stored only a total
  });
  const groups = WASTED_SUBS.map(k => ({ name: k, hrs: sums[k], cats: [k] }));
  if (unspecified > 0) groups.push({ name: 'Unspecified', hrs: unspecified, cats: ['Unspecified'] });
  drawDonut(box, groups, 'Social and unwanted hours this month', 'No waste logged this month');
}

// Donut chart + legend. groups: [{ name, hrs, cats }] in a stable order.
function drawDonut(box, groups, ariaLabel, emptyMsg = 'No hours logged this month') {
  // Colour follows the group's position, so a 0-hour group doesn't repaint the rest
  const fixed = groups.length <= TYPE_PIE_COLORS.length;
  groups.forEach((g, i) => { g.slot = i; });
  let slices = groups.filter(g => g.hrs > 0);
  const total = slices.reduce((s, g) => s + g.hrs, 0);
  if (!total) { box.innerHTML = `<span class="empty-inline">${emptyMsg}</span>`; return; }

  // At most 6 coloured slices; the smallest of the rest fold into "Other"
  if (slices.length > TYPE_PIE_COLORS.length) {
    const keep = new Set([...slices].sort((a, b) => b.hrs - a.hrs).slice(0, TYPE_PIE_COLORS.length - 1));
    const rest = slices.filter(g => !keep.has(g));
    slices = slices.filter(g => keep.has(g));
    slices.push({ name: 'Other', hrs: rest.reduce((s, g) => s + g.hrs, 0), cats: rest.map(g => g.name), other: true });
  }
  slices.forEach((g, i) => { g.color = g.other ? TYPE_PIE_OTHER : TYPE_PIE_COLORS[fixed ? g.slot : i]; });
  // Keep a grey "Not mentioned"-style slice last, after anything folded into Other
  slices.sort((a, b) => (a.other && !b.other) ? 1 : (b.other && !a.other) ? -1 : 0);

  const r2 = n => Math.round(n * 100) / 100;
  const pct = h => Math.round(h / total * 100);
  const tip = g => `${g.name}: ${r2(g.hrs)} hrs (${pct(g.hrs)}%)` +
    (g.cats.length > 1 || g.cats[0] !== g.name ? `\n${g.cats.join(', ')}` : '');

  // Donut: outer radius 90, inner 56, 2px card-colour gaps between slices
  const R = 90, r = 56, C = 100;
  const pt = (rad, a) => `${(C + rad * Math.sin(a)).toFixed(2)} ${(C - rad * Math.cos(a)).toFixed(2)}`;
  let a0 = 0;
  const paths = slices.map(g => {
    const a1 = a0 + g.hrs / total * 2 * Math.PI;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = slices.length === 1
      ? `M ${pt(R, 0)} A ${R} ${R} 0 1 1 ${pt(R, Math.PI)} A ${R} ${R} 0 1 1 ${pt(R, 0)} M ${pt(r, 0)} A ${r} ${r} 0 1 0 ${pt(r, Math.PI)} A ${r} ${r} 0 1 0 ${pt(r, 0)} Z`
      : `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
    a0 = a1;
    return `<path class="type-pie-slice" d="${d}" fill="${g.color}" fill-rule="evenodd"><title>${escHtml(tip(g))}</title></path>`;
  }).join('');

  const legend = slices.map(g => `
    <div class="type-pie-row" title="${escHtml(tip(g))}">
      <span class="type-pie-swatch" style="background:${g.color}"></span>
      <span class="type-pie-name">${escHtml(g.name)}</span>
    </div>`).join('');

  box.innerHTML = `
    <div class="type-pie-wrap">
      <svg class="type-pie-svg" viewBox="0 0 200 200" role="img" aria-label="${ariaLabel}">
        ${paths}
        <text x="100" y="98" text-anchor="middle" class="type-pie-total">${r2(total)}</text>
        <text x="100" y="118" text-anchor="middle" class="type-pie-total-lbl">hrs</text>
      </svg>
      <div class="type-pie-legend">${legend}</div>
    </div>`;
}

async function loadMonthlySummary(data) {
  if (!data) data = await getMonthData(state.mainMonth);
  const month = state.mainMonth;
  const [year, mon] = month.split('-').map(Number);
  const leavesSet = new Set(data.leaves);
  const entries   = data.entries;

  document.getElementById('entries-date-label').textContent = `Month Summary — ${formatMonth(month)}`;

  const todayDate = new Date();
  const endDay = (year === todayDate.getFullYear() && mon === todayDate.getMonth() + 1)
    ? todayDate.getDate() : daysInMonth(year, mon);
  let workingDays = 0;
  for (let d = 1; d <= endDay; d++) {
    const dt = new Date(year, mon - 1, d);
    const ds = `${month}-${String(d).padStart(2, '0')}`;
    if (dt.getDay() !== 0 && dt.getDay() !== 6 && !leavesSet.has(ds)) workingDays++;
  }
  document.getElementById('working-days-count').textContent = workingDays;

  // Sleep averages (per elapsed day, up to yesterday) — never let this block the summary
  try { await renderSleepAverages(data); } catch (e) { console.error('Sleep averages failed', e); }

  // Productive hours chip — sum only current categories (matches the table total)
  let totalProductive = 0;
  (data.categories || []).forEach(c => {
    Object.values(entries).forEach(dayE => { totalProductive += dayE[c.category] || 0; });
  });
  totalProductive = Math.round(totalProductive * 100) / 100;
  document.getElementById('productive-hours-chip').textContent = totalProductive + ' hrs';
  renderTypePie(data);
  renderTypeSplitPies(data);
  renderFmOtherPie(data);
  renderAvgBars(data);
  renderFmssWeeklyLine().catch(e => console.error('FM - SS weekly chart failed', e));

  const tbody = document.getElementById('entries-tbody');
  tbody.innerHTML = '';

  if (!data.categories.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty">No categories — add them in Settings first</td></tr>';
    return;
  }

  const adjustments  = data.adjustments || {};
  let totalCompleted = 0, totalTarget = 0, totalPending = 0;
  let fmssCompleted  = null;

  data.categories.forEach((c, ci) => {
    if ((c.daily_target || 0) === 0) return;   // no target → not shown in the summary
    let completed = 0;
    Object.values(entries).forEach(dayE => { completed += dayE[c.category] || 0; });
    completed        = Math.round(completed * 100) / 100;
    if (/fm\s*-?\s*ss/i.test(c.category)) fmssCompleted = completed;
    const target     = Math.round(c.daily_target * workingDays * 100) / 100;
    const zeroTarget = (c.daily_target || 0) === 0;
    const adjustment = zeroTarget ? 0 : Math.round((adjustments[c.category] || 0) * 100) / 100;
    const pending    = zeroTarget ? 0 : Math.round((target - completed + adjustment) * 100) / 100;
    const onTrack    = pending <= 0;
    totalCompleted  += completed;
    totalTarget     += target;
    totalPending    += pending;

    const focused = (data.focusedCategories || []).includes(c.category);
    const tr = document.createElement('tr');
    tr.className = `cat-row${focused ? ' row-focused' : ''}`;
    tr.dataset.ci = ci;
    tr.draggable = true;
    tr.ondragstart = (e) => catDragStart(e, ci);
    tr.ondragover  = (e) => catDragOver(e, ci);
    tr.ondrop      = (e) => catDrop(e, ci);
    tr.ondragend   = catDragEnd;
    tr.innerHTML = `
      <td class="cb-col"><input type="checkbox" class="row-focus-cb" ${focused ? 'checked' : ''} onchange="toggleRowFocus('${encodeURIComponent(c.category)}', this)"></td>
      <td><span class="drag-handle" title="Drag to reorder">⠿</span>${c.category}</td>
      <td class="cell-hrs">${completed}</td>
      <td>${target}</td>
      <td>${zeroTarget
        ? `<input type="number" class="inline-input sm" value="0" disabled style="width:60px;opacity:0.45">`
        : `<input type="number" class="inline-input sm adjust-input" data-cat="${c.category}" value="${adjustment || ''}" step="0.25" placeholder="0" style="width:60px">`}</td>
      <td class="${onTrack ? 'good' : 'bad'}">${pending}</td>
    `;
    tbody.appendChild(tr);
  });

  // Totals row
  totalCompleted = Math.round(totalCompleted * 100) / 100;
  totalTarget    = Math.round(totalTarget * 100) / 100;
  totalPending   = Math.round(totalPending * 100) / 100;
  const totalTr  = document.createElement('tr');
  totalTr.className = 'summary-totals';
  totalTr.innerHTML = `
    <td class="cb-col"></td>
    <td><strong>Total</strong></td>
    <td class="cell-hrs"><strong>${totalCompleted}</strong></td>
    <td><strong>${totalTarget}</strong></td>
    <td></td>
    <td class="${totalPending > 0 ? 'bad' : 'good'}"><strong>${totalPending}</strong></td>
  `;
  tbody.appendChild(totalTr);

  const fmssEl = document.getElementById('fmss-hours-chip');
  if (fmssEl) fmssEl.textContent = fmssCompleted !== null ? `${fmssCompleted} hrs` : '—';

  // AI pending chip (AI-Office + AI-Study), floored at 0

  // Stats row below table (wasted, working days, productive)
  const wastedEntries = data.wastedEntries || {};
  let wastedTotal = 0;
  Object.values(wastedEntries).forEach(arr => arr.forEach(e => { wastedTotal += e.hours || 0; }));
  wastedTotal = Math.round(wastedTotal * 100) / 100;

  const bd = data.fitnessBreakdown || {};
  const gymDays = Object.values(bd).filter(d => (d.fitGYM || 0) > 0).length;
  const mmaDays = Object.values(bd).filter(isMmaDay).length;

  const wasteNote = data.wasteNote || '';
  const statsRow = document.getElementById('main-stats-row');
  if (statsRow) {
    statsRow.innerHTML = `
      <div class="mstat mstat-green">
        <span class="mstat-label">🏋️ GYM days</span>
        <span class="mstat-val">${gymDays}</span>
      </div>
      <div class="mstat mstat-green">
        <span class="mstat-label">🥋 MMA days</span>
        <span class="mstat-val">${mmaDays}</span>
      </div>
      <div class="mstat mstat-waste-note mstat-clickable" id="waste-note-card" title="Click to edit">
        <span class="mstat-label">⏱ Waste note</span>
        <span id="waste-note-display" class="${wasteNote ? 'waste-note-text' : 'waste-note-placeholder'}">${wasteNote || 'Click to add…'}</span>
      </div>
    `;
    document.getElementById('waste-note-card').addEventListener('click', async function() {
      if (this.querySelector('input')) return;
      const display = this.querySelector('#waste-note-display');
      const prev = display.classList.contains('waste-note-placeholder') ? '' : display.textContent;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = prev;
      input.placeholder = 'What did you waste time on?';
      input.className = 'waste-note-input';
      display.replaceWith(input);
      input.focus(); input.select();
      let done = false;
      async function saveNote() {
        if (done) return; done = true;
        const val = input.value.trim();
        const d = await getMonthData(month);
        if (val) d.wasteNote = val; else delete d.wasteNote;
        await saveMonthData(month, d);
        const span = document.createElement('span');
        span.id = 'waste-note-display';
        span.className = val ? 'waste-note-text' : 'waste-note-placeholder';
        span.textContent = val || 'Click to add…';
        input.replaceWith(span);
      }
      input.addEventListener('blur', saveNote);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { done = true; input.blur(); } });
    });
  }

  tbody.querySelectorAll('.adjust-input').forEach(input => {
    input.addEventListener('change', async () => {
      const cat  = input.dataset.cat;
      const prev = adjustments[cat] || 0;
      const val  = parseFloat(input.value) || 0;
      const d = await getMonthData(month);
      if (!d.adjustments) d.adjustments = {};
      if (val === 0) delete d.adjustments[cat];
      else d.adjustments[cat] = val;
      await saveMonthData(month, d);
      state.lastAdjustment = { month, cat, prev };
      document.getElementById('main-undo-btn').classList.remove('hidden');
      await loadMonthlySummary(d);
      renderWastedMonthSummary(d);
    });
  });
}

// Drag-reorder categories in the Main summary (like the habits tab), persisted per month
let dragSrcCatIdx = null;
function catDragStart(e, index) {
  dragSrcCatIdx = index;
  e.dataTransfer.effectAllowed = 'move';
  setTimeout(() => e.currentTarget.classList.add('dragging'), 0);
}
function catDragOver(e, index) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  // Rows carry their index into data.categories (zero-target ones are skipped)
  document.querySelectorAll('#entries-tbody .cat-row').forEach(r => {
    const i = +r.dataset.ci;
    r.classList.toggle('drag-over', i === index && i !== dragSrcCatIdx);
  });
}
function catDragEnd() {
  document.querySelectorAll('#entries-tbody .cat-row').forEach(r => r.classList.remove('dragging', 'drag-over'));
  dragSrcCatIdx = null;
}
async function catDrop(e, index) {
  e.preventDefault();
  if (dragSrcCatIdx === null || dragSrcCatIdx === index) return;
  const month = state.mainMonth;
  const d = await getMonthData(month);
  const cats = d.categories || [];
  const [moved] = cats.splice(dragSrcCatIdx, 1);
  cats.splice(index, 0, moved);
  d.categories = cats;
  await saveMonthData(month, d);
  await loadMonthlySummary(d);
}

// Persist which summary rows are highlighted (per month)
async function toggleRowFocus(encCat, cb) {
  const cat = decodeURIComponent(encCat);
  cb.closest('tr').classList.toggle('row-focused', cb.checked);
  const month = state.mainMonth;
  const d = await getMonthData(month);
  let list = d.focusedCategories || [];
  if (cb.checked) { if (!list.includes(cat)) list.push(cat); }
  else { list = list.filter(c => c !== cat); }
  d.focusedCategories = list;
  await saveMonthData(month, d);
}

async function undoMainAdjustment() {
  if (!state.lastAdjustment) return;
  const { month, cat, prev } = state.lastAdjustment;
  const d = await getMonthData(month);
  if (!d.adjustments) d.adjustments = {};
  if (prev === 0) delete d.adjustments[cat];
  else d.adjustments[cat] = prev;
  await saveMonthData(month, d);
  state.lastAdjustment = null;
  document.getElementById('main-undo-btn').classList.add('hidden');
  showToast('Adjustment undone');
  await loadMonthlySummary(d);
}

async function logEntry() {
  const date     = document.getElementById('main-date').value;
  const category = document.getElementById('main-category').value;
  const hoursVal = document.getElementById('main-hours').value;
  if (!date)                                            { showToast('Select a date');     return; }
  if (!category)                                        { showToast('Select a category'); return; }
  if (!hoursVal || isNaN(+hoursVal) || +hoursVal <= 0) { showToast('Enter valid hours'); return; }

  const kind = mediaKindFor(category);
  const mediaName = kind ? document.getElementById('media-name').value.trim() : '';
  const mediaBook = kind === 'story' ? document.getElementById('media-book').value.trim() : '';
  if (kind && !mediaName)                    { showToast(`Enter the ${MEDIA_KINDS[kind].nameLabel}`); return; }
  if (kind === 'story' && !mediaBook)        { showToast('Enter the Story Book name'); return; }

  state.mainDate = date;
  const month = date.slice(0, 7);
  const data = await getMonthData(month);
  const hrs = parseFloat(hoursVal);
  const add = (prev) => Math.round(((prev || 0) + hrs) * 100) / 100;
  if (category === '__SLEEP__') {
    if (!data.sleep) data.sleep = {};
    data.sleep[date] = add(data.sleep[date]);
  } else if (FITNESS_SUBS.includes(category)) {
    if (!data.fitnessBreakdown) data.fitnessBreakdown = {};
    if (!data.fitnessBreakdown[date]) data.fitnessBreakdown[date] = {};
    data.fitnessBreakdown[date][category] = add(data.fitnessBreakdown[date][category]);
    syncFitnessTotal(data, date);
  } else {
    if (!data.entries[date]) data.entries[date] = {};
    data.entries[date][category] = add(data.entries[date][category]);
    const fmLabel = isFmOtherCat(category) ? (document.getElementById('fm-other-label')?.value || '').trim() : '';
    if (fmLabel) addFmOtherLabel(data, date, fmLabel, hrs);
  }
  await saveMonthData(month, data);
  if (kind) await addMediaEntry(kind, mediaName, mediaBook, date);

  document.getElementById('main-hours').value = '';
  updateMediaFields();
  showToast('Entry saved');
  await loadMonthlySummary(data);
  await renderDayEntries();
  refreshFMTrackerStats();
}

// ── Stories / Movies / Books (filled from Log Hours) ──────────────────────
// Category names are user-defined, so match by keyword. Story is checked
// before Book so a category like "Story Books" counts as a story.
const MEDIA_KINDS = {
  story: { title: '📖 Story Books', nameLabel: 'Story Name', namePh: 'e.g. The Gift of the Magi' },
  movie: { title: '🎬 Movies',      nameLabel: 'Movie Name', namePh: 'e.g. Inception' },
  book:  { title: '📚 Books',       nameLabel: 'Book Name',  namePh: 'e.g. Atomic Habits' },
};

function mediaKindFor(category) {
  if (/story/i.test(category || '')) return 'story';
  if (/movie/i.test(category || '')) return 'movie';
  if (/book/i.test(category || ''))  return 'book';
  return null;
}

function updateMediaFields() {
  const box  = document.getElementById('main-media-fields');
  const cat  = document.getElementById('main-category').value;
  const kind = mediaKindFor(cat);
  if (!kind && isFmOtherCat(cat)) {
    box.innerHTML = `
    <div class="field-group" style="flex:1">
      <label>What was it? <span style="text-transform:none;opacity:.7">(optional)</span></label>
      <input type="text" id="fm-other-label" placeholder="e.g. Editing, Location scouting" list="fm-other-label-list">
      <datalist id="fm-other-label-list"></datalist>
    </div>`;
    box.classList.remove('hidden');
    fillFmOtherLabelSuggestions();
    return;
  }
  if (!kind) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  const k = MEDIA_KINDS[kind];
  box.innerHTML = `
    <div class="field-group" style="flex:1">
      <label>${k.nameLabel}</label>
      <input type="text" id="media-name" placeholder="${k.namePh}">
    </div>
    ${kind === 'story' ? `
    <div class="field-group" style="flex:1">
      <label>Story Book</label>
      <input type="text" id="media-book" placeholder="e.g. O. Henry Collection">
    </div>` : ''}`;
  box.classList.remove('hidden');
}

// A story/movie/book is recorded once, on the date it was first logged —
// later hour entries for the same title don't add duplicates.
async function addMediaEntry(kind, name, book, date) {
  const ud  = await getUserData();
  const log = ud.mediaLog || [];
  const key = e => `${e.kind}|${e.name.toLowerCase()}|${(e.book || '').toLowerCase()}`;
  const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, name, date };
  if (book) entry.book = book;
  const existing = log.find(e => key(e) === key(entry));
  if (existing) {
    if (date >= existing.date) return;   // keep the earliest date
    existing.date = date;
  } else {
    log.push(entry);
  }
  await saveUserData({ mediaLog: log });
  renderMediaTables(log);
}

async function deleteMediaEntry(id) {
  if (!confirm('Delete this entry?')) return;
  const ud = await getUserData();
  const mediaLog = (ud.mediaLog || []).filter(e => e.id !== id);
  await saveUserData({ mediaLog });
  showToast('Entry deleted');
  renderMediaTables(mediaLog);
}

function renderMediaTables(mediaLog) {
  const container = document.getElementById('main-media-container');
  if (!container) return;
  container.innerHTML = Object.entries(MEDIA_KINDS).map(([kind, k]) => {
    const entries = mediaLog.filter(e => e.kind === kind).sort((a, b) => b.date.localeCompare(a.date));
    const isStory = kind === 'story';
    const cols = isStory ? 4 : 3;
    const rows = entries.length
      ? entries.map(e => `
          <tr>
            <td style="font-weight:500">${escHtml(e.name)}</td>
            ${isStory ? `<td>${escHtml(e.book || '')}</td>` : ''}
            <td style="color:var(--muted);font-size:12px;white-space:nowrap">${formatDate(e.date)}</td>
            <td><button class="btn-danger" onclick="deleteMediaEntry('${e.id}')">✕</button></td>
          </tr>`).join('')
      : `<tr><td colspan="${cols}" class="empty">No ${k.title.replace(/^\S+\s/, '')} entries yet</td></tr>`;
    return `
      <div class="card">
        <div class="card-title" style="display:flex;align-items:center;justify-content:space-between">
          <span>${k.title}</span>
          <span class="fm-count-badge">${entries.length}</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>${k.nameLabel}</th>${isStory ? '<th>Story Book</th>' : ''}<th>Date</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }).join('');
}

async function deleteEntryFromLog(date, category) {
  if (!confirm(`Delete "${category}" for ${formatDate(date)}?`)) return;
  const month = date.slice(0, 7);
  const data = await getMonthData(month);
  if (data.entries[date]?.[category] !== undefined) {
    delete data.entries[date][category];
    if (!Object.keys(data.entries[date]).length) delete data.entries[date];
    if (category === FITNESS_CAT && data.fitnessBreakdown) delete data.fitnessBreakdown[date];
    await saveMonthData(month, data);
  }
  showToast('Entry deleted');
  await loadMonthlySummary(data);
  await renderDayEntries();
  refreshFMTrackerStats();
}

// ── Wasted Time ───────────────────────────────────────────────────────────

async function logWastedTime() {
  const date  = document.getElementById('main-date').value;
  const wcat  = document.getElementById('wasted-category').value;
  const hours = parseFloat(document.getElementById('wasted-hours').value);
  if (!date)                        { showToast('Select a date');     return; }
  if (!wcat)                        { showToast('Select a category'); return; }
  if (isNaN(hours) || hours <= 0)   { showToast('Enter valid hours'); return; }

  state.mainDate = date;
  const month = date.slice(0, 7);
  const data  = await getMonthData(month);
  if (!data.wastedBreakdown) data.wastedBreakdown = {};
  if (!data.wastedBreakdown[date]) data.wastedBreakdown[date] = {};
  data.wastedBreakdown[date][wcat] = Math.round(((data.wastedBreakdown[date][wcat] || 0) + hours) * 100) / 100;
  syncWastedTotal(data, date);
  await saveMonthData(month, data);

  document.getElementById('wasted-hours').value = '';
  showToast(`${wcat} logged`);
  renderWastedMonthSummary(data);
  await renderDayEntries();
}

function renderWastedMonthSummary(data) {
  if (!data) return;
  renderWastePie(data);
  renderAvgBars(data);
  const wastedEntries = data.wastedEntries || {};
  let total = 0;
  Object.values(wastedEntries).forEach(arr => arr.forEach(e => { total += e.hours || 0; }));
  total = Math.round(total * 100) / 100;
  document.getElementById('wasted-hours-chip').textContent = total > 0 ? total + ' hrs' : '0 hrs';
  const el = document.getElementById('stat-wasted-val');
  if (el) el.textContent = total + ' hrs';
}

async function deleteWastedEntry(date, wcat) {
  const month = date.slice(0, 7);
  const data  = await getMonthData(month);
  if (data.wastedBreakdown && data.wastedBreakdown[date]) {
    delete data.wastedBreakdown[date][wcat];
    if (!Object.keys(data.wastedBreakdown[date]).length) delete data.wastedBreakdown[date];
  }
  syncWastedTotal(data, date);
  await saveMonthData(month, data);
  showToast('Entry deleted');
  renderWastedMonthSummary(data);
  await renderDayEntries();
}

document.getElementById('main-month').addEventListener('change', async function () {
  state.mainMonth = this.value; state.mainDate = null;
  state.lastAdjustment = null;
  document.getElementById('main-undo-btn').classList.add('hidden');
  await loadMainTab();
});
document.getElementById('main-date').addEventListener('change', async function () {
  state.mainDate = this.value;
  await renderDayEntries();
});

async function renderDayEntries() {
  const date  = state.mainDate;
  const label = document.getElementById('day-entries-label');
  const list  = document.getElementById('day-entries-list');
  label.textContent = date ? `Entries — ${formatDate(date)}` : "Today's Entries";

  if (!date) {
    list.innerHTML = '<span class="empty-inline">Select a date</span>';
    return;
  }

  const data       = await getMonthData(date.slice(0, 7));
  const dayEntries = (data.entries || {})[date] || {};
  const cats       = Object.keys(dayEntries);
  const wbd        = getWastedBreakdown(data, date);
  const wastedCats = WASTED_SUBS.filter(w => (wbd[w] || 0) > 0);
  const sleepHrs   = (data.sleep || {})[date] || 0;

  let html = cats.map(cat => `
    <div style="display:flex;align-items:center;justify-content:space-between;
                padding:8px 0;border-bottom:1px solid #F1F5F9">
      <span style="font-weight:500;font-size:13px">${cat}</span>
      <div style="display:flex;align-items:center;gap:12px">
        <span class="cell-hrs">${dayEntries[cat]} hrs</span>
        <button class="btn-danger" onclick="deleteEntryFromLog('${date}','${cat}')">✕</button>
      </div>
    </div>
  `).join('');

  if (wastedCats.length) {
    html += `<div style="padding:8px 0 2px;font-size:11px;font-weight:700;color:var(--red);text-transform:uppercase;letter-spacing:0.8px">Social Media &amp; Unwanted</div>`;
    html += wastedCats.map(w => `
      <div style="display:flex;align-items:center;justify-content:space-between;
                  padding:8px 0;border-bottom:1px solid #F1F5F9">
        <span style="font-size:13px;color:var(--muted)">${w}</span>
        <div style="display:flex;align-items:center;gap:12px">
          <span style="font-weight:700;color:var(--red)">${wbd[w]} hrs</span>
          <button class="btn-danger" onclick="deleteWastedEntry('${date}','${w}')">✕</button>
        </div>
      </div>
    `).join('');
  }

  if (sleepHrs > 0) {
    html += `
      <div style="display:flex;align-items:center;justify-content:space-between;
                  padding:8px 0;border-bottom:1px solid #F1F5F9">
        <span style="font-size:13px;color:#60a5fa">😴 Sleep</span>
        <div style="display:flex;align-items:center;gap:12px">
          <span style="font-weight:700;color:#60a5fa">${sleepHrs} hrs</span>
          <button class="btn-danger" onclick="deleteSleepEntry('${date}')">✕</button>
        </div>
      </div>`;
  }

  if (!cats.length && !wastedCats.length && sleepHrs <= 0) {
    list.innerHTML = '<span class="empty-inline">No entries for this date</span>';
    return;
  }

  list.innerHTML = html;
}

async function deleteSleepEntry(date) {
  const month = date.slice(0, 7);
  const data  = await getMonthData(month);
  if (data.sleep) { delete data.sleep[date]; }
  await saveMonthData(month, data);
  showToast('Sleep entry deleted');
  await loadMonthlySummary(data);
  await renderDayEntries();
}

// ══════════════════════════════════════════════════════════════════════════
//  MONTHLY TAB
// ══════════════════════════════════════════════════════════════════════════

async function loadMonthlyTab() {
  const data = await getMonthData(state.monthlyMonth);
  const fitnessMoved = migrateHiddenFitnessHours(data);
  const sleepFilled  = await fillMonthlySleepFromHabits(state.monthlyMonth, data);
  if (fitnessMoved || sleepFilled) await saveMonthData(state.monthlyMonth, data);
  state.monthlyLeaves       = [...(data.leaves || [])];
  state.monthlyLeaveReasons = { ...(data.leaveReasons || {}) };
  renderLeaveTags();
  loadLeaveDropdown(data);
  await renderMonthlyTable(data);
  initMonthlyStickyOffsets();
}

// #tab-monthly .table-scroll is (implicitly) its own vertical scroll container — see the
// CSS comment above #monthly-thead — so the sticky thead rows stick relative to IT, not the
// page. Row1 sticks at top:0 for free; row2 needs to sit right below row1, whose height
// depends on font metrics/wrapping, not anything else on the page. A ResizeObserver on the
// (stable) <thead> element keeps that offset correct across re-renders.
let monthlyStickyObserver = null;
function syncMonthlyStickyOffsets() {
  const row1 = document.querySelector('#monthly-thead tr:first-child');
  if (!row1) return;
  document.documentElement.style.setProperty('--monthly-thead2-top', `${row1.offsetHeight}px`);
}
function initMonthlyStickyOffsets() {
  syncMonthlyStickyOffsets();
  if (monthlyStickyObserver) return; // observer already attached, just re-synced above
  monthlyStickyObserver = new ResizeObserver(() => syncMonthlyStickyOffsets());
  // Observe the <thead> element itself, not the <tr> — renderMonthlyTable() replaces the
  // thead's innerHTML on every redraw, which would disconnect an observer watching a <tr>
  // directly. The thead node itself persists across redraws.
  const thead = document.getElementById('monthly-thead');
  if (thead) monthlyStickyObserver.observe(thead);
}

function loadLeaveDropdown(data) {
  const [year, mon] = state.monthlyMonth.split('-').map(Number);
  const total = daysInMonth(year, mon);
  const leavesSet = new Set(data.leaves);
  const dayNames  = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const sel = document.getElementById('leave-date-select');
  sel.innerHTML = '<option value="">-- Pick a date --</option>';
  for (let day = 1; day <= total; day++) {
    const dt = new Date(year, mon - 1, day);
    if (dt.getDay() === 0 || dt.getDay() === 6) continue;
    const ds = `${state.monthlyMonth}-${String(day).padStart(2, '0')}`;
    const opt = document.createElement('option');
    opt.value = ds;
    opt.textContent = `${String(day).padStart(2, '0')} ${formatMonthShort(state.monthlyMonth)} (${dayNames[dt.getDay()]})${leavesSet.has(ds) ? ' ✓' : ''}`;
    if (leavesSet.has(ds)) opt.style.color = '#16a34a';
    sel.appendChild(opt);
  }
}

function renderLeaveTags() {
  const container = document.getElementById('leave-tags');
  if (!state.monthlyLeaves.length) {
    container.innerHTML = '<span class="empty-inline">None</span>';
    return;
  }
  container.innerHTML = state.monthlyLeaves.map(d => {
    const reason = state.monthlyLeaveReasons[d];
    return `<div class="leave-tag">${formatDate(d)}${reason ? ' · ' + reason : ''}<button onclick="removeLeave('${d}')">✕</button></div>`;
  }).join('');
}

async function addLeave() {
  const sel    = document.getElementById('leave-date-select');
  const date   = sel.value;
  const reason = document.getElementById('leave-reason').value.trim();
  if (!date) return;
  if (!state.monthlyLeaves.includes(date)) {
    state.monthlyLeaves.push(date);
    state.monthlyLeaves.sort();
  }
  if (reason) state.monthlyLeaveReasons[date] = reason;
  else delete state.monthlyLeaveReasons[date];
  await persistLeaves();
  showToast('Leave marked');
  sel.value = '';
  document.getElementById('leave-reason').value = '';
}

async function removeLeave(date) {
  state.monthlyLeaves = state.monthlyLeaves.filter(d => d !== date);
  delete state.monthlyLeaveReasons[date];
  await persistLeaves();
  showToast('Leave removed');
}

async function persistLeaves() {
  const month = state.monthlyMonth;
  const data  = await getMonthData(month);
  data.leaves       = state.monthlyLeaves;
  data.leaveReasons = state.monthlyLeaveReasons;
  await saveMonthData(month, data);
  renderLeaveTags();
  loadLeaveDropdown(data);
  await renderMonthlyTable(data);
  if (state.mainMonth === month) {
    loadMainDateDropdown(data);
    await loadMonthlySummary(data);
  }
}

const FITNESS_CAT  = 'Fitness';
// fitMMA predates the MMA splits: kept so past hours still count, but no longer offered for logging.
const MMA_SUBS     = ['fitMMA', 'fitMMABoxing', 'fitMMAGrappling', 'fitMMAWrestling', 'fitMMAMuayThai'];
const FITNESS_SUBS = ['fitGYM', ...MMA_SUBS, 'fitWalk', 'fitCycle', 'fitCricket', 'fitSwim', 'fitOthers'];
const FITNESS_LOG_SUBS = FITNESS_SUBS.filter(s => s !== 'fitMMA');
const isMmaDay = bd => MMA_SUBS.some(s => (bd[s] || 0) > 0);
const FITNESS_LABELS = {
  fitGYM: 'GYM', fitMMA: 'MMA', fitMMABoxing: 'MMA Boxing', fitMMAGrappling: 'MMA Grappling',
  fitMMAWrestling: 'MMA Wrestling', fitMMAMuayThai: 'MMA Muay Thai', fitWalk: 'Walk', fitCycle: 'Cycle',
  fitCricket: 'Cricket', fitSwim: 'Swimming', fitOthers: 'Others',
};

// Social Media & Unwanted categories (replaces the old single "Wasted" field)
const WASTED_SUBS = ['U_Random', 'Insta', 'FB', 'Unwanted'];

// Date tracking started — used as the start point for the yearly sleep average
const SLEEP_AVG_START = '2026-06-01';

// Get a day's wasted breakdown, with legacy fallback (old single total → Unwanted)
function getWastedBreakdown(data, date) {
  const bd = (data.wastedBreakdown || {})[date] || {};
  const hasBreakdown = WASTED_SUBS.some(s => (bd[s] || 0) > 0);
  if (!hasBreakdown) {
    const legacy = ((data.wastedEntries || {})[date] || []).reduce((s, e) => s + (e.hours || 0), 0);
    if (legacy > 0) return { Unwanted: Math.round(legacy * 100) / 100 };
  }
  return bd;
}

// Sum a day's wasted breakdown
function dayWastedTotal(data, date) {
  const bd = getWastedBreakdown(data, date);
  return Math.round(WASTED_SUBS.reduce((s, k) => s + (bd[k] || 0), 0) * 100) / 100;
}

// After editing wastedBreakdown[date][cat], keep wastedEntries[date] synced as the total
function syncWastedTotal(d, date) {
  const bd = (d.wastedBreakdown || {})[date] || {};
  const total = Math.round(WASTED_SUBS.reduce((s, k) => s + (bd[k] || 0), 0) * 100) / 100;
  if (!d.wastedEntries) d.wastedEntries = {};
  if (total > 0) d.wastedEntries[date] = [{ hours: total, note: '' }];
  else delete d.wastedEntries[date];
}

// After editing fitnessBreakdown[date][sub], keep entries[date].Fitness synced as the total
function syncFitnessTotal(d, date) {
  const bd = (d.fitnessBreakdown || {})[date] || {};
  const total = Math.round(FITNESS_SUBS.reduce((s, k) => s + (bd[k] || 0), 0) * 100) / 100;
  if (!d.entries[date]) d.entries[date] = {};
  if (total > 0) d.entries[date][FITNESS_CAT] = total;
  else { delete d.entries[date][FITNESS_CAT]; if (!Object.keys(d.entries[date]).length) delete d.entries[date]; }
}

// When the month has no exact "Fitness" category but has a renamed one (e.g. "Fitness & Body"),
// workout hours logged from the Diet tab are added to / removed from that column instead.
// Applied as a delta so hours logged there by hand are kept.
function addToRenamedFitnessColumn(d, date, deltaHrs) {
  const cats = (d.categories || []).map(c => c.category);
  if (cats.includes(FITNESS_CAT)) return;
  const target = cats.find(c => /fitness/i.test(c));
  if (!target) return;
  if (!d.entries[date]) d.entries[date] = {};
  delete d.entries[date][FITNESS_CAT]; // syncFitnessTotal's key has no column this month
  const next = Math.max(0, Math.round(((d.entries[date][target] || 0) + deltaHrs) * 100) / 100);
  if (next > 0) d.entries[date][target] = next;
  else delete d.entries[date][target];
  if (!Object.keys(d.entries[date]).length) delete d.entries[date];
}

// Workouts logged before the above existed were saved under the hidden "Fitness" key.
// Move those hours into the renamed column. Returns true if anything changed.
function migrateHiddenFitnessHours(d) {
  const cats = (d.categories || []).map(c => c.category);
  if (cats.includes(FITNESS_CAT) || !cats.some(c => /fitness/i.test(c))) return false;
  let changed = false;
  Object.keys(d.entries || {}).forEach(date => {
    const hrs = d.entries[date][FITNESS_CAT] || 0;
    if (!(FITNESS_CAT in d.entries[date])) return;
    delete d.entries[date][FITNESS_CAT];
    if (hrs > 0) addToRenamedFitnessColumn(d, date, hrs);
    else if (!Object.keys(d.entries[date]).length) delete d.entries[date];
    changed = true;
  });
  return changed;
}

// ── Mobile transposed monthly table (categories as rows, dates as columns) ──
function renderMonthlyTableMobile(data) {
  const month = state.monthlyMonth;
  const [year, mon] = month.split('-').map(Number);
  const totalDays = daysInMonth(year, mon);
  const today = todayStr();
  const categories = data.categories.map(c => c.category);
  const entries = data.entries || {};
  const breakdown = data.fitnessBreakdown || {};
  const leavesSet = new Set(data.leaves || []);
  const wastedEntries = data.wastedEntries || {};
  const dn = ['Su','Mo','Tu','We','Th','Fr','Sa'];

  const dates = [];
  for (let d = 1; d <= totalDays; d++) {
    const dt = new Date(year, mon - 1, d);
    const ds = `${month}-${String(d).padStart(2,'0')}`;
    dates.push({ d, ds, dt, we: dt.getDay()===0||dt.getDay()===6, isToday: ds===today, future: ds>today, leave: leavesSet.has(ds) });
  }

  // Header: Category col + one col per date
  const headCols = dates.map(di =>
    `<th class="mob-date-th${di.isToday?' col-today':di.we?' col-weekend':''}">${String(di.d).padStart(2,'0')}<br><span class="mob-day-nm">${dn[di.dt.getDay()]}</span></th>`
  ).join('');
  document.getElementById('monthly-thead').innerHTML = `<tr><th class="mob-cat-th">Category</th>${headCols}</tr>`;

  const oldTbody = document.getElementById('monthly-tbody');
  const newTbody = oldTbody.cloneNode(false);
  newTbody.id = 'monthly-tbody';
  oldTbody.parentNode.replaceChild(newTbody, oldTbody);
  const tbody = newTbody;

  function dataCell(di, hrs, extra='', extraCls='') {
    if (di.future) return `<td class="mob-data-cell${di.we?' mob-we':''}${extraCls?' '+extraCls:''}"></td>`;
    const v = hrs > 0 ? hrs : '';
    const hrsClass = hrs > 0 ? ' cell-hrs' : '';
    return `<td class="editable-cell mob-data-cell${di.we?' mob-we':''}${hrsClass}${extraCls?' '+extraCls:''}" ${extra}>${v}</td>`;
  }

  // Category rows
  categories.forEach(cat => {
    if (cat === FITNESS_CAT) {
      const fhTr = document.createElement('tr');
      fhTr.innerHTML = `<td class="mob-cat-th fitness-group" colspan="${dates.length+1}">Fitness</td>`;
      tbody.appendChild(fhTr);
      FITNESS_SUBS.forEach(sub => {
        const tr = document.createElement('tr');
        const cells = dates.map(di => {
          if (di.future) return `<td class="mob-data-cell fitness-sub-cell${di.we?' mob-we':''}"></td>`;
          const bd = breakdown[di.ds] || {};
          const hasBreakdown = FITNESS_SUBS.some(s => (bd[s]||0) > 0);
          let hrs = bd[sub] || 0;
          if (!hasBreakdown && sub === 'fitOthers') hrs = (entries[di.ds]||{})[FITNESS_CAT] || 0;
          const v = hrs > 0 ? hrs : '';
          return `<td class="editable-cell fitness-sub-cell mob-data-cell${di.we?' mob-we':''}${hrs>0?' cell-hrs':''}" data-date="${di.ds}" data-cat="${FITNESS_CAT}" data-sub="${sub}" data-hrs="${hrs}">${v}</td>`;
        }).join('');
        tr.innerHTML = `<td class="mob-cat-th fitness-sub">${FITNESS_LABELS[sub] || sub}</td>${cells}`;
        tbody.appendChild(tr);
      });
      return;
    }
    const tr = document.createElement('tr');
    const cells = dates.map(di => {
      const hrs = (entries[di.ds]||{})[cat] || 0;
      return dataCell(di, hrs, `data-date="${di.ds}" data-cat="${cat}" data-hrs="${hrs}"`);
    }).join('');
    tr.innerHTML = `<td class="mob-cat-th">${cat}</td>${cells}`;
    tbody.appendChild(tr);
    if (isFmOtherCat(cat)) {
      const lt = document.createElement('tr');
      const lcells = dates.map(di => fmLabelCell(di.ds, (entries[di.ds]||{})[cat] || 0,
        (data.fmOtherNotes || {})[di.ds], !di.future, `mob-data-cell${di.we ? ' mob-we' : ''}`)).join('');
      lt.innerHTML = `<td class="mob-cat-th fm-label-th">FM Other – What</td>${lcells}`;
      tbody.appendChild(lt);
    }
  });

  // Total row
  const totTr = document.createElement('tr');
  totTr.className = 'row-total';
  const totCells = dates.map(di => {
    const de = entries[di.ds] || {};
    const t = Math.round((categories.reduce((s,c) => s + (de[c]||0), 0)) * 100) / 100;
    return `<td class="mob-data-cell${t>0?' cell-hrs':''}">${t>0?t:''}</td>`;
  }).join('');
  totTr.innerHTML = `<td class="mob-cat-th">Total</td>${totCells}`;
  tbody.appendChild(totTr);

  // Status row (compact)
  const stTr = document.createElement('tr');
  const stCells = dates.map(di => {
    const de = entries[di.ds] || {};
    const t = categories.reduce((s,c) => s+(de[c]||0), 0);
    let txt='', cls='';
    if (di.future)     { txt=''; cls='neutral'; }
    else if (di.leave) { txt='L'; cls='good'; }
    else if (t > 0)    { txt='✓'; cls='good'; }
    else if (di.we)    { txt=''; cls='neutral'; }
    else               { txt='!'; cls='bad'; }
    return `<td class="mob-data-cell ${cls}" style="text-align:center">${txt}</td>`;
  }).join('');
  stTr.innerHTML = `<td class="mob-cat-th" style="color:var(--muted)">Status</td>${stCells}`;
  tbody.appendChild(stTr);

  // Sleep row
  const slTr = document.createElement('tr');
  const slCells = dates.map(di => {
    if (di.future) return `<td class="mob-data-cell${di.we?' mob-we':''}"></td>`;
    const sh = (data.sleep || {})[di.ds] || 0;
    return `<td class="editable-cell sleep-cell mob-data-cell${sh>0?' cell-sleep':''}" data-date="${di.ds}" data-sleep="1" data-hrs="${sh}">${sh>0?sh:''}</td>`;
  }).join('');
  slTr.innerHTML = `<td class="mob-cat-th" style="color:#60a5fa">Sleep (Yestr)</td>${slCells}`;
  tbody.appendChild(slTr);

  // Social Media & Unwanted — group header + 4 rows
  const wgTr = document.createElement('tr');
  wgTr.innerHTML = `<td class="mob-cat-th wasted-group" colspan="${dates.length+1}">Social Media &amp; Unwanted</td>`;
  tbody.appendChild(wgTr);
  WASTED_SUBS.forEach(wcat => {
    const tr = document.createElement('tr');
    const cells = dates.map(di => {
      if (di.future) return `<td class="mob-data-cell wasted-sub-cell${di.we?' mob-we':''}"></td>`;
      const bd = getWastedBreakdown(data, di.ds);
      const hrs = bd[wcat] || 0;
      return `<td class="editable-cell wasted-sub-cell mob-data-cell${hrs>0?' cell-wasted':''}" data-date="${di.ds}" data-wcat="${wcat}" data-hrs="${hrs}">${hrs>0?hrs:''}</td>`;
    }).join('');
    tr.innerHTML = `<td class="mob-cat-th wasted-sub">${wcat}</td>${cells}`;
    tbody.appendChild(tr);
  });

  attachMonthlyEditHandler(tbody);
}

async function renderMonthlyTable(data) {
  if (!data) data = await getMonthData(state.monthlyMonth);
  if (window.innerWidth <= 768) { renderMonthlyTableMobile(data); return; }
  const month = state.monthlyMonth;
  const [year, mon] = month.split('-').map(Number);
  const today      = todayStr();
  const leavesSet  = new Set(data.leaves);
  const categories = data.categories.map(c => c.category);
  const entries    = data.entries;
  const breakdown  = data.fitnessBreakdown || {};
  const total      = daysInMonth(year, mon);
  const dayNames   = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hasFitness = categories.includes(FITNESS_CAT);

  // Two-row header: row1 has group header for Fitness (colspan=FITNESS_SUBS.length), row2 has sub-names
  const fmNotes = data.fmOtherNotes || {};
  const headerRow1 = categories.map(c =>
    c === FITNESS_CAT
      ? `<th colspan="${FITNESS_SUBS.length}" class="fitness-group">${c}</th>`
      : `<th rowspan="2">${c}</th>` + (isFmOtherCat(c) ? `<th rowspan="2" class="fm-label-th">FM Other – What</th>` : '')
  ).join('');
  const hasFmOther = categories.some(isFmOtherCat);
  const headerRow2 = hasFitness
    ? FITNESS_SUBS.map(s => `<th class="fitness-sub">${FITNESS_LABELS[s] || s}</th>`).join('')
    : '';

  const wastedGroupTh = `<th colspan="${WASTED_SUBS.length}" class="wasted-group">Social Media &amp; Unwanted</th>`;
  const wastedSubThs  = WASTED_SUBS.map(s => `<th class="wasted-sub">${s}</th>`).join('');

  document.getElementById('monthly-thead').innerHTML = `
    <tr><th rowspan="2">Date</th><th rowspan="2">Day</th>${headerRow1}<th rowspan="2">Total</th><th rowspan="2">Status</th><th rowspan="2" style="color:#60a5fa">Sleep (Yestr)</th>${wastedGroupTh}</tr>
    <tr>${headerRow2}${wastedSubThs}</tr>
  `;

  const oldTbody = document.getElementById('monthly-tbody');
  const newTbody = oldTbody.cloneNode(false);
  newTbody.id = 'monthly-tbody';
  oldTbody.parentNode.replaceChild(newTbody, oldTbody);
  const tbody = newTbody;
  const colTotals = Object.fromEntries(categories.map(c => [c, 0]));
  const subTotals = Object.fromEntries(FITNESS_SUBS.map(s => [s, 0]));
  const wastedSubTotals = Object.fromEntries(WASTED_SUBS.map(s => [s, 0]));
  let grandTotal  = 0;
  let sleepColTotal = 0;

  for (let day = 1; day <= total; day++) {
    const dt      = new Date(year, mon - 1, day);
    const dateStr = `${month}-${String(day).padStart(2, '0')}`;
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const isLeave   = leavesSet.has(dateStr);
    const isToday   = dateStr === today;
    const isFuture  = dateStr > today;
    const dayEntries = entries[dateStr] || {};
    const dayBreak   = breakdown[dateStr] || {};
    let dayTotal = 0;

    const isEditable = !isFuture;
    const catCells = categories.map(cat => {
      if (cat === FITNESS_CAT) {
        // If no breakdown exists but a legacy Fitness total does, show it in fitOthers
        const hasBreakdown = FITNESS_SUBS.some(s => (dayBreak[s] || 0) > 0);
        const legacyTotal  = (!hasBreakdown && (dayEntries[FITNESS_CAT] || 0) > 0) ? dayEntries[FITNESS_CAT] : 0;
        return FITNESS_SUBS.map(sub => {
          let hrs = dayBreak[sub] || 0;
          if (legacyTotal > 0 && sub === 'fitOthers') hrs = legacyTotal;
          subTotals[sub] = Math.round((subTotals[sub] + hrs) * 100) / 100;
          const editAttrs = isEditable
            ? ` class="editable-cell fitness-sub-cell${hrs > 0 ? ' cell-hrs' : ''}" data-date="${dateStr}" data-cat="${FITNESS_CAT}" data-sub="${sub}" data-hrs="${hrs}"`
            : `class="fitness-sub-cell${hrs > 0 ? ' cell-hrs' : ''}"`;
          return `<td ${editAttrs}>${hrs > 0 ? hrs : ''}</td>`;
        }).join('');
      }
      const hrs = dayEntries[cat] || 0;
      colTotals[cat] = Math.round((colTotals[cat] + hrs) * 100) / 100;
      dayTotal       = Math.round((dayTotal + hrs) * 100) / 100;
      const editAttrs = isEditable
        ? ` class="editable-cell${hrs > 0 ? ' cell-hrs' : ''}" data-date="${dateStr}" data-cat="${cat}" data-hrs="${hrs}"`
        : (hrs > 0 ? ' class="cell-hrs"' : '');
      return `<td${editAttrs}>${hrs > 0 ? hrs : ''}</td>` + (isFmOtherCat(cat) ? fmLabelCell(dateStr, hrs, fmNotes[dateStr], isEditable) : '');
    });

    // Add fitness total to dayTotal
    if (hasFitness) {
      const fitnessTotal = dayEntries[FITNESS_CAT] || 0;
      colTotals[FITNESS_CAT] = Math.round((colTotals[FITNESS_CAT] + fitnessTotal) * 100) / 100;
      dayTotal = Math.round((dayTotal + fitnessTotal) * 100) / 100;
    }
    grandTotal = Math.round((grandTotal + dayTotal) * 100) / 100;

    const rowClass    = isToday ? 'row-today' : isWeekend ? 'row-weekend' : isLeave ? 'row-leave' : '';
    const leaveReason = (data.leaveReasons || {})[dateStr] || '';
    const statusCell  = isFuture                   ? '<td class="neutral">—</td>'
      : isLeave                                    ? `<td class="good">Leave${leaveReason ? ' · ' + leaveReason : ''}</td>`
      : dayTotal > 0                               ? `<td class="good">${dayTotal} hrs</td>`
      : isWeekend                                  ? '<td class="neutral">Weekend</td>'
      :                                              '<td class="bad">No entry</td>';

    const sleepHrs = (data.sleep || {})[dateStr] || 0;
    sleepColTotal = Math.round((sleepColTotal + sleepHrs) * 100) / 100;
    const sleepCell = isFuture
      ? '<td></td>'
      : `<td class="editable-cell sleep-cell${sleepHrs > 0 ? ' cell-sleep' : ''}" data-date="${dateStr}" data-sleep="1" data-hrs="${sleepHrs}">${sleepHrs > 0 ? sleepHrs : ''}</td>`;

    const wbd = getWastedBreakdown(data, dateStr);
    const wastedCells = WASTED_SUBS.map(wcat => {
      const wh = wbd[wcat] || 0;
      wastedSubTotals[wcat] = Math.round((wastedSubTotals[wcat] + wh) * 100) / 100;
      return isFuture
        ? '<td class="wasted-sub-cell"></td>'
        : `<td class="editable-cell wasted-sub-cell${wh > 0 ? ' cell-wasted' : ''}" data-date="${dateStr}" data-wcat="${wcat}" data-hrs="${wh}">${wh > 0 ? wh : ''}</td>`;
    }).join('');

    const tr = document.createElement('tr');
    if (rowClass) tr.className = rowClass;
    tr.innerHTML = `
      <td>${String(day).padStart(2, '0')} ${formatMonthShort(month)}</td>
      <td>${dayNames[dt.getDay()]}</td>
      ${catCells.join('')}
      <td${dayTotal > 0 ? ' class="cell-hrs"' : ''}>${dayTotal > 0 ? dayTotal : ''}</td>
      ${statusCell}
      ${sleepCell}
      ${wastedCells}
    `;
    tbody.appendChild(tr);
  }

  const totalTr = document.createElement('tr');
  totalTr.className = 'row-total';
  const totalCells = categories.map(c =>
    c === FITNESS_CAT
      ? FITNESS_SUBS.map(s => `<td>${subTotals[s] > 0 ? subTotals[s] : ''}</td>`).join('')
      : `<td>${colTotals[c] > 0 ? colTotals[c] : ''}</td>` + (isFmOtherCat(c) ? '<td></td>' : '')
  ).join('');
  const wastedTotalCells = WASTED_SUBS.map(s => `<td${wastedSubTotals[s] > 0 ? ' style="color:var(--red)"' : ''}>${wastedSubTotals[s] > 0 ? wastedSubTotals[s] : ''}</td>`).join('');
  const sleepTotCell = `<td${sleepColTotal > 0 ? ' style="color:#60a5fa"' : ''}>${sleepColTotal > 0 ? sleepColTotal : ''}</td>`;
  totalTr.innerHTML = `<td colspan="2">Total</td>${totalCells}<td>${grandTotal}</td><td></td>${sleepTotCell}${wastedTotalCells}`;
  tbody.appendChild(totalTr);

  if (hasFitness) {
    const bd = data.fitnessBreakdown || {};
    const gymDays = Object.values(bd).filter(d => (d.fitGYM || 0) > 0).length;
    const mmaDays = Object.values(bd).filter(isMmaDay).length;
    const colSpan = 2 + (categories.length - 1) + FITNESS_SUBS.length + (hasFmOther ? 1 : 0) + 2 + 1 + WASTED_SUBS.length; // Date,Day + cats(fitness subs) + FM label + Total,Status,Sleep + wasted subs
    const fitTr = document.createElement('tr');
    fitTr.className = 'row-fitness-days';
    fitTr.innerHTML = `<td colspan="${colSpan}" style="text-align:center;padding:6px 12px;font-size:13px;color:#86efac;">
      <span style="margin-right:20px">🏋️ GYM: <strong>${gymDays}</strong> days</span>
      <span>🥋 MMA: <strong>${mmaDays}</strong> days</span>
    </td>`;
    tbody.appendChild(fitTr);
  }

  attachMonthlyEditHandler(tbody);
}

function attachMonthlyEditHandler(tbody) {
  tbody.addEventListener('click', async e => {
    const lbl = e.target.closest('td.fm-label-editable');
    if (lbl) { if (!lbl.querySelector('input')) editFmLabelCell(lbl); return; }
    const td = e.target.closest('td.editable-cell');
    if (!td || td.querySelector('input')) return;
    const dateStr  = td.dataset.date;
    const wcat     = td.dataset.wcat || null;
    const isSleep  = 'sleep' in td.dataset;
    const cat      = td.dataset.cat;
    const sub      = td.dataset.sub || null;
    const prevHrs  = parseFloat(td.dataset.hrs) || 0;

    const input = document.createElement('input');
    input.type = 'number'; input.min = '0'; input.max = '24'; input.step = '0.25';
    input.value = prevHrs || ''; input.placeholder = '0';
    input.className = 'cell-edit-input';
    td.textContent = ''; td.classList.remove('cell-hrs', 'cell-wasted', 'cell-sleep');
    td.appendChild(input);
    input.focus(); input.select();

    let committed = false;
    async function commitEdit() {
      if (committed) return;
      committed = true;
      const newHrs = parseFloat(input.value) || 0;
      const month  = dateStr.slice(0, 7);
      const d      = await getMonthData(month);
      if (newHrs !== prevHrs) {
        if (isSleep) {
          if (!d.sleep) d.sleep = {};
          if (newHrs > 0) d.sleep[dateStr] = newHrs;
          else delete d.sleep[dateStr];
          state.lastMonthlyEdit = { date: dateStr, isSleep: true, prev: prevHrs };
        } else if (wcat) {
          if (!d.wastedBreakdown) d.wastedBreakdown = {};
          if (!d.wastedBreakdown[dateStr]) d.wastedBreakdown[dateStr] = {};
          if (newHrs > 0) d.wastedBreakdown[dateStr][wcat] = newHrs;
          else delete d.wastedBreakdown[dateStr][wcat];
          if (!Object.keys(d.wastedBreakdown[dateStr]).length) delete d.wastedBreakdown[dateStr];
          syncWastedTotal(d, dateStr);
          state.lastMonthlyEdit = { date: dateStr, wcat, prev: prevHrs };
        } else if (sub) {
          if (!d.fitnessBreakdown) d.fitnessBreakdown = {};
          if (!d.fitnessBreakdown[dateStr]) d.fitnessBreakdown[dateStr] = {};
          if (newHrs > 0) d.fitnessBreakdown[dateStr][sub] = newHrs;
          else delete d.fitnessBreakdown[dateStr][sub];
          if (!Object.keys(d.fitnessBreakdown[dateStr]).length) delete d.fitnessBreakdown[dateStr];
          const subSum = FITNESS_SUBS.reduce((acc, s) => acc + ((d.fitnessBreakdown[dateStr] || {})[s] || 0), 0);
          const fitnessTotal = Math.round(subSum * 100) / 100;
          if (!d.entries[dateStr]) d.entries[dateStr] = {};
          if (fitnessTotal > 0) d.entries[dateStr][FITNESS_CAT] = fitnessTotal;
          else { delete d.entries[dateStr][FITNESS_CAT]; if (!Object.keys(d.entries[dateStr]).length) delete d.entries[dateStr]; }
          state.lastMonthlyEdit = { date: dateStr, cat: FITNESS_CAT, sub, prev: prevHrs };
        } else {
          if (newHrs > 0) {
            if (!d.entries[dateStr]) d.entries[dateStr] = {};
            d.entries[dateStr][cat] = newHrs;
          } else {
            if (d.entries[dateStr]) {
              delete d.entries[dateStr][cat];
              if (!Object.keys(d.entries[dateStr]).length) delete d.entries[dateStr];
            }
          }
          state.lastMonthlyEdit = { date: dateStr, cat, prev: prevHrs };
        }
        await saveMonthData(month, d);
        document.getElementById('monthly-undo-btn').classList.remove('hidden');
        if (state.mainMonth === month) await loadMonthlySummary(d);
      }
      await renderMonthlyTable(d);
    }
    input.addEventListener('blur', commitEdit);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  input.blur();
      if (e.key === 'Escape') { committed = true; renderMonthlyTable(); }
    });
  });
}

// Edit the FM Other labels for a day. "Editing" = all the day's hours;
// "Editing (2h), Music" = 2h editing, the rest music; empty clears them.
function editFmLabelCell(td) {
  const dateStr = td.dataset.date;
  const dayHrs  = parseFloat(td.dataset.hrs) || 0;
  const prevTxt = td.textContent;
  const input = document.createElement('input');
  input.type = 'text'; input.value = prevTxt;
  input.placeholder = 'e.g. Editing (2h), Music';
  input.className = 'cell-edit-input fm-label-input';
  td.textContent = '';
  td.appendChild(input);
  input.focus(); input.select();

  let committed = false;
  async function commit() {
    if (committed) return;
    committed = true;
    const txt = input.value.trim();
    const month = dateStr.slice(0, 7);
    const d = await getMonthData(month);
    if (txt !== prevTxt.trim()) {
      const notes = parseFmOtherLabels(txt, dayHrs);
      if (!d.fmOtherNotes) d.fmOtherNotes = {};
      if (notes.length) d.fmOtherNotes[dateStr] = notes;
      else delete d.fmOtherNotes[dateStr];
      await saveMonthData(month, d);
      if (state.mainMonth === month) renderFmOtherPie(d);
    }
    await renderMonthlyTable(d);
  }
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  input.blur();
    if (e.key === 'Escape') { committed = true; renderMonthlyTable(); }
  });
}

async function undoMonthlyEdit() {
  if (!state.lastMonthlyEdit) return;
  const { date, cat, sub, prev, wcat, isSleep } = state.lastMonthlyEdit;
  const month = date.slice(0, 7);
  const d = await getMonthData(month);
  if (isSleep) {
    if (!d.sleep) d.sleep = {};
    if (prev > 0) d.sleep[date] = prev;
    else delete d.sleep[date];
  } else if (wcat) {
    if (!d.wastedBreakdown) d.wastedBreakdown = {};
    if (!d.wastedBreakdown[date]) d.wastedBreakdown[date] = {};
    if (prev > 0) d.wastedBreakdown[date][wcat] = prev;
    else { delete d.wastedBreakdown[date][wcat]; if (!Object.keys(d.wastedBreakdown[date]).length) delete d.wastedBreakdown[date]; }
    syncWastedTotal(d, date);
  } else if (sub) {
    if (!d.fitnessBreakdown) d.fitnessBreakdown = {};
    if (!d.fitnessBreakdown[date]) d.fitnessBreakdown[date] = {};
    if (prev > 0) d.fitnessBreakdown[date][sub] = prev;
    else { delete d.fitnessBreakdown[date][sub]; if (!Object.keys(d.fitnessBreakdown[date]).length) delete d.fitnessBreakdown[date]; }
    const subSum = FITNESS_SUBS.reduce((acc, s) => acc + ((d.fitnessBreakdown[date] || {})[s] || 0), 0);
    const fitnessTotal = Math.round(subSum * 100) / 100;
    if (!d.entries[date]) d.entries[date] = {};
    if (fitnessTotal > 0) d.entries[date][FITNESS_CAT] = fitnessTotal;
    else { delete d.entries[date][FITNESS_CAT]; if (!Object.keys(d.entries[date]).length) delete d.entries[date]; }
  } else {
    if (prev > 0) {
      if (!d.entries[date]) d.entries[date] = {};
      d.entries[date][cat] = prev;
    } else {
      if (d.entries[date]) { delete d.entries[date][cat]; if (!Object.keys(d.entries[date]).length) delete d.entries[date]; }
    }
  }
  await saveMonthData(month, d);
  state.lastMonthlyEdit = null;
  document.getElementById('monthly-undo-btn').classList.add('hidden');
  showToast('Edit undone');
  if (state.mainMonth === month) await loadMonthlySummary(d);
  await renderMonthlyTable(d);
}

document.getElementById('monthly-month').addEventListener('change', async function () {
  state.monthlyMonth = this.value;
  state.lastMonthlyEdit = null;
  document.getElementById('monthly-undo-btn').classList.add('hidden');
  await loadMonthlyTab();
});

// ══════════════════════════════════════════════════════════════════════════
//  YEARLY TAB
// ══════════════════════════════════════════════════════════════════════════

function initYearSelector() {
  const sel = document.getElementById('yearly-year');
  const cur = new Date().getFullYear();
  for (let y = cur; y >= cur - 4; y--) {
    const opt = document.createElement('option');
    opt.value = y; opt.textContent = y;
    if (y === cur) opt.selected = true;
    sel.appendChild(opt);
  }
}

// ── Mobile transposed yearly table (metrics as rows, months as columns) ─────
function renderYearlyMobile(allData, months, allCats, today, thead, tbody) {
  // Pre-compute per-month stats
  const mStats = months.map(month => {
    const mData = allData[month];
    const [y, mo] = month.split('-').map(Number);
    const leavesSet = new Set(mData.leaves || []);
    const isCur = month === today.slice(0, 7);
    const endDay = isCur ? new Date().getDate() : daysInMonth(y, mo);
    let workingDays = 0;
    for (let d = 1; d <= endDay; d++) {
      const dt = new Date(y, mo - 1, d);
      const ds = `${month}-${String(d).padStart(2,'0')}`;
      if (dt.getDay() !== 0 && dt.getDay() !== 6 && !leavesSet.has(ds)) workingDays++;
    }
    const ents = mData.entries || {};
    const catDone = {};
    let mDone = 0;
    allCats.forEach(cat => {
      const ck = _yearCanon(cat);
      let done = 0; Object.values(ents).forEach(dayE => { Object.entries(dayE).forEach(([k, v]) => { if (_yearCanon(k) === ck) done += v || 0; }); }); done = Math.round(done * 100) / 100;
      catDone[cat] = done; mDone += done;
    });
    let mWasted = 0; Object.values(mData.wastedEntries || {}).forEach(arr => arr.forEach(e => { mWasted += e.hours || 0; })); mWasted = Math.round(mWasted * 100) / 100;
    const mbd = mData.fitnessBreakdown || {};
    const mGym = Object.values(mbd).filter(d => (d.fitGYM || 0) > 0).length;
    const mMma = Object.values(mbd).filter(isMmaDay).length;
    const mSleepSum = Math.round(Object.values(mData.sleep || {}).reduce((s, h) => s + (h || 0), 0) * 100) / 100;
    const mSleepAvg = endDay > 0 ? Math.round((mSleepSum / endDay) * 100) / 100 : 0;
    return { month, workingDays, catDone, mDone: Math.round(mDone * 100) / 100, mWasted, mGym, mMma, mSleepAvg, comment: mData.yearlyComment || '' };
  });

  const shortMonth = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleString('en', {month:'short'}) + " '" + String(y).slice(2); };

  // Header: Metric | month cols
  const monthCols = months.map(m => `<th class="mob-yr-month-th">${shortMonth(m)}</th>`).join('');
  thead.innerHTML = `<tr><th class="mob-yr-metric-th">Metric</th>${monthCols}</tr>`;
  tbody.innerHTML = '';

  function addRow(label, values, cls = '', style = '') {
    const cells = values.map(v => `<td class="mob-yr-cell${cls?' '+cls:''}" style="text-align:center${style?';'+style:''}">${v !== '' && v !== 0 ? v : ''}</td>`).join('');
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="mob-yr-metric-th">${label}</td>${cells}`;
    tbody.appendChild(tr);
  }

  addRow('Working Days', mStats.map(m => m.workingDays));
  allCats.forEach(cat => addRow(cat, mStats.map(m => m.catDone[cat] || '')));
  addRow('Total Done', mStats.map(m => m.mDone || ''), 'good');
  addRow('Social + Unwanted', mStats.map(m => m.mWasted || ''), 'bad');
  addRow('🏋️ GYM', mStats.map(m => m.mGym || ''));
  addRow('🥋 MMA', mStats.map(m => m.mMma || ''));
  addRow('😴 Sleep Avg', mStats.map(m => m.mSleepAvg || ''));

  // Comments row — editable
  const commentCells = mStats.map(m => {
    const v = m.comment;
    return `<td class="yearly-comment-cell editable-cell mob-yr-cell mob-yr-comment" data-month="${m.month}" style="text-align:center;min-width:52px">${v ? `<span class="yearly-comment-text" style="font-size:11px">${v}</span>` : '<span style="color:var(--muted);font-size:12px">+</span>'}</td>`;
  }).join('');
  const commentTr = document.createElement('tr');
  commentTr.innerHTML = `<td class="mob-yr-metric-th" style="color:#94a3b8">Comments</td>${commentCells}`;
  tbody.appendChild(commentTr);

  tbody.addEventListener('click', async e => {
    const td = e.target.closest('td.yearly-comment-cell');
    if (!td || td.querySelector('input')) return;
    const month = td.dataset.month;
    const prev = td.querySelector('.yearly-comment-text')?.textContent || '';
    const input = document.createElement('input');
    input.type = 'text'; input.value = prev; input.placeholder = '+';
    input.style.cssText = 'width:100%;background:transparent;border:none;border-bottom:1px solid var(--primary);color:var(--text);font-size:12px;outline:none;text-align:center';
    td.textContent = ''; td.appendChild(input); input.focus(); input.select();
    let done = false;
    async function save() {
      if (done) return; done = true;
      const val = input.value.trim();
      const d = await getMonthData(month);
      if (val) d.yearlyComment = val; else delete d.yearlyComment;
      await saveMonthData(month, d);
      td.innerHTML = val ? `<span class="yearly-comment-text" style="font-size:11px">${val}</span>` : '<span style="color:var(--muted);font-size:12px">+</span>';
    }
    input.addEventListener('blur', save);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { done = true; input.blur(); } });
  });
}

async function loadYearlyTab() {
  const allData = await getAllMonths();
  const year    = state.yearlyYear;
  const today   = todayStr();
  const thead   = document.getElementById('yearly-thead');
  const tbody   = document.getElementById('yearly-tbody');

  const months = Object.keys(allData)
    .filter(m => m.startsWith(`${year}-`) && m <= today.slice(0, 7))
    .sort();

  if (!months.length) {
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td colspan="3" class="empty">No data for this year yet.</td></tr>';
  } else {
    const allCats = yearlyCategories(allData, months);

    if (window.innerWidth <= 768) {
      renderYearlyMobile(allData, months, allCats, today, thead, tbody);
    } else {

    thead.innerHTML = `
      <tr>
        <th>Month</th><th>Working Days</th>
        ${allCats.map(c => `<th>${c}</th>`).join('')}
        <th style="color:#4ade80">Total Done</th>
        <th style="color:var(--red)">Social + Unwanted</th>
        <th style="color:#86efac">🏋️ GYM Days</th>
        <th style="color:#86efac">🥋 MMA Days</th>
        <th style="color:#60a5fa">😴 Sleep Avg</th>
        <th style="color:#94a3b8">Comments</th>
      </tr>
    `;
    tbody.innerHTML = '';

    const colTotals = Object.fromEntries(allCats.map(c => [c, { done: 0, target: 0 }]));
    let totalWD = 0, totalDone = 0, totalWasted = 0, totalGym = 0, totalMma = 0, totalSleep = 0;

    months.forEach(month => {
      const mData = allData[month];
      const [y, mon] = month.split('-').map(Number);
      const leavesSet = new Set(mData.leaves || []);
      const isCurMonth = month === today.slice(0, 7);
      const endDay = isCurMonth ? new Date().getDate() : daysInMonth(y, mon);
      let workingDays = 0;
      for (let d = 1; d <= endDay; d++) {
        const dt = new Date(y, mon - 1, d);
        const ds = `${month}-${String(d).padStart(2, '0')}`;
        if (dt.getDay() !== 0 && dt.getDay() !== 6 && !leavesSet.has(ds)) workingDays++;
      }

      const catMap = {};
      (mData.categories || []).forEach(c => { const k = _yearCanon(c.category); if (catMap[k] === undefined) catMap[k] = c.daily_target || 0; });
      const entries = mData.entries || {};
      let mDone = 0;

      const cells = allCats.map(cat => {
        const ck = _yearCanon(cat);
        const target = Math.round((catMap[ck] || 0) * workingDays * 100) / 100;
        let done = 0;
        Object.values(entries).forEach(dayE => { Object.entries(dayE).forEach(([k, v]) => { if (_yearCanon(k) === ck) done += v || 0; }); });
        done = Math.round(done * 100) / 100;
        colTotals[cat].done   += done;
        colTotals[cat].target += target;
        mDone += done;
        const cls = target > 0 ? (done >= target ? 'good' : 'bad') : '';
        return `<td class="${cls}">${done > 0 ? done : ''}</td>`;
      });

      let mWasted = 0;
      Object.values(mData.wastedEntries || {}).forEach(arr => arr.forEach(e => { mWasted += e.hours || 0; }));
      mWasted = Math.round(mWasted * 100) / 100;

      const mbd = mData.fitnessBreakdown || {};
      const mGym = Object.values(mbd).filter(d => (d.fitGYM || 0) > 0).length;
      const mMma = Object.values(mbd).filter(isMmaDay).length;
      const mSleepSum = Math.round(Object.values(mData.sleep || {}).reduce((s, h) => s + (h || 0), 0) * 100) / 100;
      const mSleepAvg = endDay > 0 ? Math.round((mSleepSum / endDay) * 100) / 100 : 0;
      const comment = mData.yearlyComment || '';

      totalWD     += workingDays;
      totalDone    = Math.round((totalDone + mDone) * 100) / 100;
      totalWasted  = Math.round((totalWasted + mWasted) * 100) / 100;
      totalGym    += mGym;
      totalMma    += mMma;
      totalSleep   = Math.round((totalSleep + mSleepSum) * 100) / 100;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${formatMonth(month)}</strong></td>
        <td>${workingDays}</td>
        ${cells.join('')}
        <td><strong>${Math.round(mDone * 100) / 100}</strong></td>
        <td${mWasted > 0 ? ' class="bad"' : ''}>${mWasted > 0 ? mWasted : ''}</td>
        <td style="color:#86efac">${mGym || ''}</td>
        <td style="color:#86efac">${mMma || ''}</td>
        <td style="color:#60a5fa">${mSleepAvg || ''}</td>
        <td class="yearly-comment-cell editable-cell" data-month="${month}" title="Click to edit">${comment ? `<span class="yearly-comment-text">${comment}</span>` : '<span class="yearly-comment-placeholder">Add comment…</span>'}</td>
      `;
      tbody.appendChild(tr);
    });

    // Year sleep average: total sleep ÷ days from tracking start → today (inclusive)
    const _sStart = new Date(SLEEP_AVG_START + 'T00:00:00');
    const _now = new Date();
    const _todayMid = new Date(_now.getFullYear(), _now.getMonth(), _now.getDate());
    const _yearDays = Math.floor((_todayMid - _sStart) / 86400000) + 1;
    const yearSleepAvg = _yearDays > 0 ? Math.round((totalSleep / _yearDays) * 100) / 100 : 0;

    const totalTr = document.createElement('tr');
    totalTr.className = 'row-total';
    totalTr.innerHTML = `
      <td>Total</td><td>${totalWD}</td>
      ${allCats.map(c => {
        const d   = colTotals[c];
        return `<td>${Math.round(d.done * 100) / 100 || ''}</td>`;
      }).join('')}
      <td class="good"><strong>${Math.round(totalDone * 100) / 100}</strong></td>
      <td${totalWasted > 0 ? ' class="bad"' : ''}>${totalWasted > 0 ? totalWasted : ''}</td>
      <td style="color:#86efac">${totalGym}</td>
      <td style="color:#86efac">${totalMma}</td>
      <td style="color:#60a5fa">${yearSleepAvg || ''}</td>
      <td></td>
    `;
    tbody.appendChild(totalTr);

    // Inline edit for comment cells
    tbody.addEventListener('click', async e => {
      const td = e.target.closest('td.yearly-comment-cell');
      if (!td || td.querySelector('input')) return;
      const month = td.dataset.month;
      const prev  = td.querySelector('.yearly-comment-text')?.textContent || '';
      const input = document.createElement('input');
      input.type = 'text'; input.value = prev; input.placeholder = 'Add comment…';
      input.style.cssText = 'width:100%;background:transparent;border:none;border-bottom:1px solid var(--primary);color:var(--text);font-size:13px;outline:none;padding:2px 0';
      td.textContent = ''; td.appendChild(input);
      input.focus(); input.select();
      let done = false;
      async function saveComment() {
        if (done) return; done = true;
        const val = input.value.trim();
        const d = await getMonthData(month);
        if (val) d.yearlyComment = val; else delete d.yearlyComment;
        await saveMonthData(month, d);
        td.innerHTML = val ? `<span class="yearly-comment-text">${val}</span>` : '<span class="yearly-comment-placeholder">Add comment…</span>';
      }
      input.addEventListener('blur', saveComment);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { done = true; input.blur(); loadYearlyTab(); } });
    });
  } // end desktop else

  } // end months.length else
}

document.getElementById('yearly-year').addEventListener('change', async function () {
  state.yearlyYear = parseInt(this.value);
  await loadYearlyTab();
});

// ══════════════════════════════════════════════════════════════════════════
//  HABITS TAB
// ══════════════════════════════════════════════════════════════════════════

// Fixed checklist items — seed data for the one-time migration into the user's editable list.
const WELLNESS_FIXED = [
  { id: 'a1',  label: 'Slept by 11:30–12:30 pm (or correct room based on sleep time)' },
  { id: 'a3',  label: 'Diet: stayed within 1800 cal, 40g+ protein' },
  { id: 'a4',  label: 'No heavy meals' },
  { id: 'a5',  label: 'Finished 3L water' },
  { id: 'a6',  label: 'Social media sessions had a stop clause (followed it)' },
  { id: 'a7',  label: 'No work done in bed' },
  { id: 'a8',  label: 'Morning exercise / gym' },
  { id: 'a9',  label: 'Spent time outside in the morning (WFH days)' },
  { id: 'a10', label: 'Limited WFH office hours to once/week' },
  { id: 'a11', label: 'Took BP tablet on time' },
  { id: 'a12', label: 'Did meditation (5–10 min)' },
  { id: 'a13', label: 'Books / YouTube / Movie — alone in rest room' },
];
// Nov 2026 list (replaces the whole habit list once — see loadHabitsTab).
// Items that match an old one reuse its id so past ticks still show.
const HABITS_V2 = [
  { id: 'a8',          label: 'MS1 : Exercise' },
  { id: 'v2_food',     label: 'MS2 : Food' },
  { id: 'a11',         label: 'MS3 : Medicine' },
  { id: 'v2_bath',     label: 'MS4,5 : Bath + RR' },
  { id: 'v2_todo',     label: 'MS6 : To do List + Reg Tracker' },
  { id: 'a3',          label: '10:30S : Diet 1800 C' },
  { id: 'a12',         label: '10:30S : Meditation' },
  { id: 'v2_goal',     label: '10:30S : Goal Tracker' },
  { id: 'a5',          label: '10:30S : 3 Litre' },
  { id: 'v2_fb',       label: 'Rules : FB once a day' },
  { id: 'v2_insta',    label: 'Rules : Insta once a day' },
  { id: 'a4',          label: 'Rules : No Heavy Meals' },
  { id: 'a7',          label: 'Rules : No works in Bed, Bed is for short naps, Family Time' },
  { id: 'v2_nap',      label: 'Rules : Bed Sleep - short nap - 20 minutes, Afternoon 30 minutes, Pending hours from last night, if night worked on productive stuffs' },
  { id: 'a9',          label: 'Rules : Morning (Only once a day in home optional as E if not much big out work is there, small outwork can be clubbed with library)' },
  { id: 'a1',          label: 'Rules : Yesterday Night : Slept by 11:30–12:30 pm (If Extended beyond it, Sleep in another room so you can get more sleep)' },
  { id: 'a10',         label: 'Rules : Limited WFH office hours to once/week as E' },
  { id: 'a13',         label: 'Rules : Rest Room : Books / YouTube (GK, Mindfind, AI) / Movie / Nothing in rest room' },
  { id: 'v2_ts',       label: 'NightS : Timesheet' },
  { id: 'v2_habit',    label: 'NightS : Habit' },
  { id: 'v2_diet',     label: 'NightS : Diet Entry' },
  { id: 'v2_wa',       label: 'NightS : WhatsApp entry' },
  { id: 'v2_planner',  label: 'NightS : Tomorrow Planner' },
];

// Habits (formerly "Daily Wellness") is fully user-editable — the whole list lives in
// state.habitsCustom[section] (seeded from WELLNESS_FIXED once, see loadHabitsTab),
// so items can be renamed/deleted/reordered freely.
function hwellItems(section) {
  return state.habitsCustom[section] || [];
}

function hwellTotal() {
  return hwellItems('wellness').length;
}

// ── Firestore (per-month doc, same pattern as the Diet/Regimen tab) ────────

function habitsMonthRef(month) {
  return db.collection('users').doc(state.user.uid).collection('habits_months').doc(month);
}

async function getHabitsMonthData(month) {
  if (state.habitsMonthCache[month]) return state.habitsMonthCache[month];
  const doc  = await habitsMonthRef(month).get();
  const data = doc.exists ? doc.data() : { days: {} };
  if (!data.days) data.days = {};
  state.habitsMonthCache[month] = data;
  return data;
}

async function saveHabitsMonthData(month, data) {
  await habitsMonthRef(month).set(data);
  state.habitsMonthCache[month] = data;
}

function habitsDayState(mData, dateStr) {
  if (!mData.days[dateStr]) mData.days[dateStr] = {};
  const d = mData.days[dateStr];
  if (!d.wellness)                    d.wellness = {};
  if (d.sleepHoursNight === undefined) d.sleepHoursNight = '';
  if (d.sleepHoursDay === undefined)   d.sleepHoursDay = '';
  return d;
}

// Only items still in the list count (marks for removed items stay stored but hidden).
function hwellAchievedCount(day) {
  const w = day?.wellness || {};
  return hwellItems('wellness').filter(i => w[i.id] === true).length;
}

// Items marked E (excused) don't count against the day.
function hwellExcusedCount(day) {
  const w = day?.wellness || {};
  return hwellItems('wellness').filter(i => w[i.id] === 'E').length;
}

// Day's achieved fraction: ticks / (items − excused); null if nothing to count.
function hwellDayFrac(day) {
  const denom = hwellTotal() - hwellExcusedCount(day);
  return denom > 0 ? hwellAchievedCount(day) / denom : null;
}

// ── Tab load ───────────────────────────────────────────────────────────────

async function loadHabitsTab() {
  if (!state.habitsMonth) state.habitsMonth = currentMonth();
  document.getElementById('habits-grid-month').value = state.habitsMonth;
  const ud = await getUserData();
  const custom = ud.habitsCustomItems || {};
  let wellness = custom.wellness || [];
  // One-time migration: fold the old hardcoded WELLNESS_FIXED list into the user's own editable
  // list, so existing users don't lose their items when they become editable/deletable.
  let migrated = false;
  if (!ud.habitsWellnessMigrated) {
    const existingIds = new Set(wellness.map(i => i.id));
    const toPrepend = WELLNESS_FIXED.filter(item => !existingIds.has(item.id)).map(item => ({ ...item }));
    wellness = [...toPrepend, ...wellness];
    migrated = true;
  }
  // One-time cleanup: "Got 6.5 hrs sleep" (id 'a2') is replaced by the dedicated Sleep Hours
  // (Night/Day) number rows below — drop it from the checklist if a previous migration added it.
  if (!ud.habitsSleepFieldMigrated) {
    wellness = wellness.filter(item => item.id !== 'a2');
    migrated = true;
  }
  // One-time switch to the Nov 2026 list (HABITS_V2), replacing the old items.
  const v2 = !ud.habitsListV2;
  if (v2) wellness = HABITS_V2.map(i => ({ ...i }));
  if (migrated || v2) {
    await saveUserData({ habitsWellnessMigrated: true, habitsSleepFieldMigrated: true, habitsListV2: true, habitsCustomItems: { wellness } });
  }
  state.habitsCustom = { wellness };
  await renderHwellGrid(state.habitsMonth);
  await renderHwellMonthAvg(state.habitsMonth);
}

async function onHabitsMonthChange(month) {
  state.habitsMonth = month;
  await renderHwellGrid(month);
  await renderHwellMonthAvg(month);
}

// Builds one row (row label + one toggle cell per date of the month) for a single item.
// Every Habits/Wellness row is user-manageable: a drag handle to reorder, a click-to-rename
// label, and a × remove button.
function hwellBuildRow(item, section, days, mData, today) {
  const cells = days.map(d => {
    const day  = mData.days[d] || {};
    const val  = (day[section] || {})[item.id]; // true | 'wrong' | 'E' | undefined
    const cls  = val === true ? 'done' : val === 'wrong' ? 'wrong' : val === 'E' ? 'excused' : '';
    const mark = val === true ? '✓' : val === 'wrong' ? '✗' : val === 'E' ? 'E' : '';
    const dt   = new Date(d + 'T00:00:00');
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    return `<td class="hwell-cell${d === today ? ' cell-today' : ''}${isWeekend ? ' cell-weekend' : ''}">
      <button type="button" class="hwell-grid-toggle ${cls}"
        onclick="toggleHwellItem('${section}','${item.id}','${d}')">${mark}</button>
    </td>`;
  }).join('');
  const dragHandle = `<span class="hwell-row-drag" draggable="true" title="Drag to reorder"
      ondragstart="hwellRowDragStart(event,'${section}','${item.id}')">⠿</span>`;
  const removeBtn = `<button type="button" class="hwell-row-remove" title="Remove row" onclick="removeHwellCustomItem('${section}','${item.id}')">&times;</button>`;
  const labelText = `<span class="hwell-row-label-text editable" title="Click to rename" onclick="renameHwellItem('${section}','${item.id}')">${escHtml(item.label)}</span>`;
  return `<tr class="hwell-row-manageable" ondragover="hwellRowDragOver(event)" ondrop="hwellRowDrop(event,'${section}','${item.id}')">
    <td class="hwell-row-label" title="${escHtml(item.label)}">${dragHandle}${removeBtn}${labelText}</td>${cells}</tr>`;
}

// Fills the Monthly sleep column for dates that have Habits sleep hours but no monthly value
// (old entries from when the Habits grid had sleep rows). Hours edited on the Monthly tab are left as they are.
async function fillMonthlySleepFromHabits(month, data) {
  const hData = await getHabitsMonthData(month);
  let changed = false;
  Object.entries(hData.days || {}).forEach(([date, day]) => {
    const total = (parseFloat(day.sleepHoursNight) || 0) + (parseFloat(day.sleepHoursDay) || 0);
    if (total <= 0 || (data.sleep || {})[date]) return;
    if (!data.sleep) data.sleep = {};
    data.sleep[date] = Math.round(total * 100) / 100;
    changed = true;
  });
  return changed;
}

function hwellBuildAddRow(section, days) {
  const emptyCells = days.map(() => `<td class="hwell-cell"></td>`).join('');
  return `<tr class="hwell-add-row"><td class="hwell-row-label">
      <button type="button" class="hwell-add-btn" onclick="addHwellCustomItem('${section}')">+ Add habit</button>
    </td>${emptyCells}</tr>`;
}

async function renderHwellGrid(month) {
  const mData     = await getHabitsMonthData(month);
  const [year, mon] = month.split('-').map(Number);
  const totalDays = daysInMonth(year, mon);
  const dayNames  = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const today     = todayStr();

  const days = [];
  for (let d = 1; d <= totalDays; d++) days.push(`${month}-${String(d).padStart(2,'0')}`);

  const headCells = days.map(d => {
    const dt = new Date(d + 'T00:00:00');
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const dayPct = hwellDayPct(mData.days[d]);
    const pctLbl = dayPct === null ? '' : `<br><span class="hwell-day-pct">${dayPct}%</span>`;
    const fillBtn = d <= today
      ? `<br><button type="button" class="hwell-fill-day" title="Tick every empty habit on this day" onclick="hwellFillDay('${d}')">✓</button>`
      : '';
    const lbl = `${String(dt.getDate()).padStart(2,'0')}<br><small>${dayNames[dt.getDay()]}</small>${pctLbl}${fillBtn}`;
    return `<th class="hwell-day-col${d === today ? ' col-today' : ''}${isWeekend ? ' col-weekend' : ''}">${lbl}</th>`;
  }).join('');
  const thead = `<thead><tr><th class="hwell-name-col">Item</th>${headCells}</tr></thead>`;

  const groupRow = label => `<tr class="hwell-group-row"><td colspan="${days.length + 1}">${label}</td></tr>`;

  const wellnessRows = state.habitsCustom.wellness.map(item => hwellBuildRow(item, 'wellness', days, mData, today)).join('');

  const total = hwellTotal();
  const totalCells = days.map(d => {
    const day   = mData.days[d];
    const count = day ? hwellAchievedCount(day) : 0;
    const denom = total - (day ? hwellExcusedCount(day) : 0);
    return `<td class="hwell-cell hwell-total-cell${d === today ? ' cell-today' : ''}">${count}/${denom}</td>`;
  }).join('');
  const totalsRow = `<tr class="hwell-totals-row"><td class="hwell-row-label">Achieved</td>${totalCells}</tr>`;

  document.getElementById('hwell-grid-table').innerHTML =
    thead +
    `<tbody>${groupRow('HABITS')}${wellnessRows}${hwellBuildAddRow('wellness', days)}${totalsRow}</tbody>`;
}

// True once any habit on the day has been marked (ticked or crossed).
function hwellDayHasMarks(day) {
  return Object.keys(day?.wellness || {}).length > 0;
}

// Achieved % for one day, or null if nothing has been marked that day.
function hwellDayPct(day) {
  const total = hwellTotal();
  if (!total || !hwellDayHasMarks(day)) return null;
  const f = hwellDayFrac(day);
  return f === null ? null : Math.round(f * 100);
}

// Averaged over the month's completed days, so unmarked past days count as 0.
// Today only counts once something is marked, so the % doesn't dip every morning.
async function renderHwellMonthAvg(month) {
  const mData = await getHabitsMonthData(month);
  const [year, mon] = month.split('-').map(Number);
  const today = todayStr();
  const completed = [];
  for (let d = 1; d <= daysInMonth(year, mon); d++) {
    const ds = `${month}-${String(d).padStart(2,'0')}`;
    if (ds < today || (ds === today && hwellDayHasMarks(mData.days[ds]))) completed.push(ds);
  }
  const el = document.getElementById('hwell-month-avg');
  const grandTotal = hwellTotal();
  if (!completed.length || !grandTotal) { el.textContent = '—'; }
  else {
    // Per-day % (excused items left out), averaged; an all-excused day doesn't count
    const fracs = completed.map(ds => mData.days[ds] ? hwellDayFrac(mData.days[ds]) : 0).filter(f => f !== null);
    el.textContent = fracs.length ? `${Math.round(fracs.reduce((s, f) => s + f, 0) / fracs.length * 100)}%` : '—';
  }
}

// ── Toggles (single click = done; click again = undone) ────────────────────

async function toggleHwellItem(section, id, dateStr) {
  const month = dateStr.slice(0, 7);
  const mData = await getHabitsMonthData(month);
  const day   = habitsDayState(mData, dateStr);
  const cur   = day[section][id];
  // Cycle: empty -> tick (true) -> wrong ('wrong') -> excused ('E') -> empty
  if (cur === true)         day[section][id] = 'wrong';
  else if (cur === 'wrong') day[section][id] = 'E';
  else if (cur === 'E')     delete day[section][id];
  else                      day[section][id] = true;
  await saveHabitsMonthData(month, mData);
  await renderHwellGrid(state.habitsMonth);
  await renderHwellMonthAvg(state.habitsMonth);
}

// Header ✓: tick every habit that's still empty on the day (✗ and E are kept).
async function hwellFillDay(dateStr) {
  const month = dateStr.slice(0, 7);
  const mData = await getHabitsMonthData(month);
  const day   = habitsDayState(mData, dateStr);
  let n = 0;
  hwellItems('wellness').forEach(i => { if (day.wellness[i.id] === undefined) { day.wellness[i.id] = true; n++; } });
  if (!n) { showToast('Nothing empty on this day'); return; }
  await saveHabitsMonthData(month, mData);
  await renderHwellGrid(state.habitsMonth);
  await renderHwellMonthAvg(state.habitsMonth);
  showToast(`Ticked ${n} habit${n > 1 ? 's' : ''}`);
}

// ── Custom rows (user-added, on top of the fixed Habits/Daily Wellness items) ──

async function addHwellCustomItem(section) {
  const label = prompt('Habit name:');
  if (!label?.trim()) return;
  const id = `custom_${Date.now()}`;
  state.habitsCustom[section].push({ id, label: label.trim() });
  await saveUserData({ habitsCustomItems: state.habitsCustom });
  await renderHwellGrid(state.habitsMonth);
  await renderHwellMonthAvg(state.habitsMonth);
}

async function removeHwellCustomItem(section, id) {
  state.habitsCustom[section] = state.habitsCustom[section].filter(item => item.id !== id);
  await saveUserData({ habitsCustomItems: state.habitsCustom });
  await renderHwellGrid(state.habitsMonth);
  await renderHwellMonthAvg(state.habitsMonth);
}

async function renameHwellItem(section, id) {
  const item = state.habitsCustom[section].find(i => i.id === id);
  if (!item) return;
  const label = prompt('Edit item name:', item.label);
  if (!label?.trim()) return;
  item.label = label.trim();
  await saveUserData({ habitsCustomItems: state.habitsCustom });
  await renderHwellGrid(state.habitsMonth);
}

// Drag-to-reorder for manageable rows (all Wellness rows, custom Habit rows).
let hwellDragItem = null;

function hwellRowDragStart(e, section, id) {
  hwellDragItem = { section, id };
  e.dataTransfer.effectAllowed = 'move';
}

function hwellRowDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
}

async function hwellRowDrop(e, section, targetId) {
  e.preventDefault();
  const dragged = hwellDragItem;
  hwellDragItem = null;
  if (!dragged || dragged.section !== section || dragged.id === targetId) return;
  const list = state.habitsCustom[section];
  const fromIdx = list.findIndex(i => i.id === dragged.id);
  const toIdx   = list.findIndex(i => i.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  await saveUserData({ habitsCustomItems: state.habitsCustom });
  await renderHwellGrid(state.habitsMonth);
}

// ══════════════════════════════════════════════════════════════════════════
//  GOAL TRACKER TAB
// ══════════════════════════════════════════════════════════════════════════
// Freeform editable table (add/remove/insert rows and columns) that can also
// import an arbitrary .xlsx workbook, rendering each sheet as an editable
// sub-tab. Editing matches the Planner tab's table: auto-growing textarea
// cells that save on blur, debounced to Firestore — no manual save button.
// Stored as-is (excelImport: { fileName, importedAt, sheets }) so it survives
// a reload without re-uploading. Each sheet's rows (including the header row
// at index 0) are stored as { r: string[] } so the array of rows stays
// Firestore-safe (arrays can't nest directly inside arrays). When nothing has
// been imported yet, a single blank sheet is used so the table is always
// editable, not just after an import.

let excelImportSaveTimer = null;
function scheduleExcelImportSave() {
  clearTimeout(excelImportSaveTimer);
  excelImportSaveTimer = setTimeout(() => saveUserData({ excelImport: state.excelImport }), 800);
}

async function loadExcelImportTab() {
  const userData = await getUserData();
  state.excelImport = userData.excelImport || null;
  renderExcelImportUI();
}

async function handleExcelImportFile(input) {
  const file = input.files[0];
  if (!file) return;
  if (typeof XLSX === 'undefined') { showToast('Refresh the page and try again (library not loaded)'); return; }
  showToast('Reading file...');
  try {
    const buf = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload  = e => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
    const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true });

    const sheets = wb.SheetNames.map(name => {
      const ws   = wb.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
      return { name, rows: rows.map(r => ({ r })) };
    }).filter(s => s.rows.length);

    if (!sheets.length) { showToast('No data found in that file'); return; }

    const excelImport = { fileName: file.name, importedAt: new Date().toISOString(), sheets };
    await saveUserData({ excelImport });
    state.excelImport = excelImport;
    state.excelImportActiveSheet = sheets[0].name;
    renderExcelImportUI();
    showToast(`Imported ${sheets.length} sheet${sheets.length > 1 ? 's' : ''}`);
  } catch (e) {
    console.error(e);
    showToast('Failed to read that Excel file: ' + e.message);
  } finally {
    input.value = '';
  }
}

function downloadExcelImport() {
  if (typeof XLSX === 'undefined') { showToast('Refresh the page and try again (library not loaded)'); return; }
  const data = state.excelImport;
  if (!data || !data.sheets?.length) { showToast('Nothing to download yet'); return; }

  const wb = XLSX.utils.book_new();
  data.sheets.forEach(sheet => {
    const aoa = sheet.rows.map(row => row.r);
    const ws  = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31) || 'Sheet1');
  });
  XLSX.writeFile(wb, data.fileName || 'GoalTracker.xlsx');
}

function renderExcelImportUI() {
  const nameEl = document.getElementById('excelimport-filename');
  const card   = document.getElementById('excelimport-sheets-card');
  let data = state.excelImport;

  if (!data || !data.sheets?.length) {
    data = state.excelImport = {
      fileName: null,
      importedAt: null,
      sheets: [{ name: 'Sheet1', rows: [{ r: ['Goal', 'Status'] }] }],
    };
  }

  nameEl.textContent = data.fileName
    ? `${data.fileName} — imported ${new Date(data.importedAt).toLocaleString()}`
    : '';
  card.classList.remove('hidden');

  if (!state.excelImportActiveSheet || !data.sheets.some(s => s.name === state.excelImportActiveSheet)) {
    state.excelImportActiveSheet = data.sheets[0].name;
  }
  renderExcelImportSubTabs();
  renderExcelImportSheetTable();
}

function renderExcelImportSubTabs() {
  const nav = document.getElementById('excelimport-sub-tabs');
  nav.innerHTML = state.excelImport.sheets.map((s, i) => `
    <button class="planner-sub-tab${s.name === state.excelImportActiveSheet ? ' active' : ''}" data-idx="${i}"
      draggable="true"
      ondragstart="excelImportTabDragStart(event,${i})"
      ondragover="excelImportTabDragOver(event,${i})"
      ondrop="excelImportTabDrop(event,${i})"
      ondragend="excelImportTabDragEnd(event)"
      onclick="switchExcelImportSheet('${encodeURIComponent(s.name)}')">
      <span class="planner-tab-name" ondblclick="event.stopPropagation();startRenameExcelImportSheet(${i})">${escHtml(s.name)}</span>
      ${s.name === state.excelImportActiveSheet ? `<span class="planner-tab-rename-btn" onclick="event.stopPropagation();startRenameExcelImportSheet(${i})" title="Rename">✎</span>` : ''}
      ${state.excelImport.sheets.length > 1 ? `<span class="planner-tab-del" onclick="event.stopPropagation();deleteExcelImportSheet(${i})" title="Delete">✕</span>` : ''}
    </button>
  `).join('');
}

function switchExcelImportSheet(encodedName) {
  state.excelImportActiveSheet = decodeURIComponent(encodedName);
  renderExcelImportSubTabs();
  renderExcelImportSheetTable();
}

async function addExcelImportSheet() {
  const name = prompt('Tab name:');
  if (!name || !name.trim()) return;
  state.excelImport.sheets.push({ name: name.trim(), rows: [{ r: ['Goal', 'Status'] }] });
  state.excelImportActiveSheet = name.trim();
  await saveUserData({ excelImport: state.excelImport });
  renderExcelImportUI();
}

async function deleteExcelImportSheet(idx) {
  if (state.excelImport.sheets.length <= 1) return;
  if (!confirm(`Delete tab "${state.excelImport.sheets[idx].name}"?`)) return;
  state.excelImport.sheets.splice(idx, 1);
  state.excelImportActiveSheet = state.excelImport.sheets[0].name;
  await saveUserData({ excelImport: state.excelImport });
  renderExcelImportUI();
}

function startRenameExcelImportSheet(idx) {
  const nameEl = document.querySelector(`#excelimport-sub-tabs .planner-sub-tab[data-idx="${idx}"] .planner-tab-name`);
  if (!nameEl) return;
  const original = state.excelImport.sheets[idx].name;
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.value = original;
  inp.className = 'planner-tab-rename-input';
  inp.onclick = e => e.stopPropagation();
  nameEl.replaceWith(inp);
  inp.focus(); inp.select();
  let done = false;
  const commit = async () => {
    if (done) return; done = true;
    const name = inp.value.trim() || original;
    state.excelImport.sheets[idx].name = name;
    if (state.excelImportActiveSheet === original) state.excelImportActiveSheet = name;
    await saveUserData({ excelImport: state.excelImport });
    renderExcelImportUI();
  };
  inp.addEventListener('blur', commit);
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter')  inp.blur();
    if (e.key === 'Escape') { inp.value = original; inp.blur(); }
  });
}

let _excelImportTabDragSrc = null;

function excelImportTabDragStart(e, i) {
  _excelImportTabDragSrc = i;
  e.dataTransfer.effectAllowed = 'move';
  setTimeout(() => document.querySelectorAll('#excelimport-sub-tabs .planner-sub-tab')[i]?.classList.add('dragging'), 0);
}

function excelImportTabDragOver(e, i) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('#excelimport-sub-tabs .planner-sub-tab').forEach((t, idx) => {
    t.classList.toggle('drag-over', idx === i && idx !== _excelImportTabDragSrc);
  });
}

function excelImportTabDragEnd() {
  document.querySelectorAll('#excelimport-sub-tabs .planner-sub-tab').forEach(t => t.classList.remove('dragging', 'drag-over'));
  _excelImportTabDragSrc = null;
}

async function excelImportTabDrop(e, i) {
  e.preventDefault();
  if (_excelImportTabDragSrc === null || _excelImportTabDragSrc === i) return;
  const [moved] = state.excelImport.sheets.splice(_excelImportTabDragSrc, 1);
  state.excelImport.sheets.splice(i, 0, moved);
  await saveUserData({ excelImport: state.excelImport });
  renderExcelImportUI();
}

function excelImportActiveSheet() {
  return state.excelImport?.sheets.find(s => s.name === state.excelImportActiveSheet);
}

// Column filters/sort are view-only (not persisted), keyed by sheet name — mirrors
// the Planner tab's column filter pattern (state.plannerFilters).
function excelImportFilters() {
  if (!state.excelImportFilters) state.excelImportFilters = {};
  const key = state.excelImportActiveSheet;
  if (!state.excelImportFilters[key]) state.excelImportFilters[key] = {};
  return state.excelImportFilters[key];
}

function excelImportSort() {
  state.excelImportSort = state.excelImportSort || {};
  return state.excelImportSort[state.excelImportActiveSheet] || null;
}

function clearExcelImportViewState() {
  const key = state.excelImportActiveSheet;
  if (state.excelImportFilters) delete state.excelImportFilters[key];
  if (state.excelImportSort) delete state.excelImportSort[key];
}

function renderExcelImportSheetTable() {
  const table     = document.getElementById('excelimport-sheet-table');
  const filterBar = document.getElementById('excelimport-filter-bar');
  const sheet     = excelImportActiveSheet();
  if (!sheet || !sheet.rows.length) { table.innerHTML = '<tr><td class="empty">Empty sheet</td></tr>'; filterBar.innerHTML = ''; return; }

  const header   = sheet.rows[0].r;
  const dataRows = sheet.rows.slice(1); // di (0-based) -> absolute ri = di + 1

  const filters = excelImportFilters();
  const sort    = excelImportSort();

  let visIdx = dataRows.map((_, di) => di);
  Object.keys(filters).forEach(ci => {
    const val = filters[ci];
    if (!val) return;
    visIdx = visIdx.filter(di => String(dataRows[di].r[ci] || '').trim() === val);
  });
  const filterActive = Object.values(filters).some(Boolean);

  if (sort) {
    const { ci, dir } = sort;
    visIdx = [...visIdx].sort((a, b) => {
      const va = String(dataRows[a].r[ci] || ''), vb = String(dataRows[b].r[ci] || '');
      const na = parseFloat(va), nb = parseFloat(vb);
      const cmp = (va.trim() !== '' && vb.trim() !== '' && !isNaN(na) && !isNaN(nb))
        ? na - nb
        : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
      return dir === 'asc' ? cmp : -cmp;
    });
  }

  const headCells = header.map((h, ci) => {
    const uniqueVals = [...new Set(dataRows.map(r => String(r.r[ci] || '').trim()).filter(Boolean))].sort();
    const activeVal  = filters[ci];
    const filterDd = uniqueVals.length ? `
      <div class="planner-col-filter-wrap">
        <button class="btn-planner-icon planner-col-filter-btn${activeVal ? ' active' : ''}" title="Filter by ${escHtml(h) || 'this column'}"
          onclick="toggleExcelImportColFilter(event, ${ci})">⏷</button>
        <div class="planner-col-filter-dropdown hidden" id="eicf-${ci}">
          <button class="${!activeVal ? 'active' : ''}" data-ci="${ci}" data-val="" onclick="setExcelImportColFilterFromBtn(this)">All</button>
          ${uniqueVals.map(v => `<button class="${activeVal === v ? 'active' : ''}" data-ci="${ci}" data-val="${escHtml(v)}" onclick="setExcelImportColFilterFromBtn(this)">${escHtml(v)}</button>`).join('')}
        </div>
      </div>` : '';

    const sortDir  = sort && sort.ci === ci ? sort.dir : null;
    const sortIcon = sortDir === 'asc' ? '↑' : sortDir === 'desc' ? '↓' : '↕';
    const w = sheet.colWidths?.[ci];

    return `
    <th class="planner-col-th"${w ? ` style="width:${w};min-width:${w};"` : ''}>
      <div class="planner-col-th-inner">
        <button class="btn-planner-icon btn-planner-insert-col" title="Insert column before" onclick="excelImportInsertColumnBefore(${ci})">⊕</button>
        <input class="planner-col-name" value="${escHtml(h)}"
          onblur="excelImportUpdateCell(0, ${ci}, this.value)" onclick="this.select()">
        <button class="btn-planner-icon" title="Sort by ${escHtml(h) || 'this column'}" onclick="toggleExcelImportSort(${ci})">${sortIcon}</button>
        ${filterDd}
        ${header.length > 1 ? `<button class="btn-planner-icon" title="Remove column" onclick="excelImportRemoveColumn(${ci})">✕</button>` : ''}
      </div>
      <span class="planner-col-resizer" title="Drag to resize column" onmousedown="startExcelImportColResize(event,${ci})"></span>
    </th>`;
  }).join('');
  const thead = `<thead><tr>${headCells}<th class="planner-row-del-td"></th></tr></thead>`;

  let bodyRows;
  if (!visIdx.length) {
    bodyRows = `<tr><td colspan="${header.length + 1}" class="empty">${dataRows.length ? 'No rows match the filter' : 'No rows — click "+ Row" to start'}</td></tr>`;
  } else {
    bodyRows = visIdx.map(di => {
      const ri  = di + 1;
      const row = dataRows[di];
      const rh  = sheet.rowHeights?.[ri];
      const cells = header.map((_, ci) => `
        <td class="planner-cell-td">
          <textarea class="planner-cell" rows="1"${rh ? ` data-fixed-h="1" style="height:${rh};min-height:0;overflow-y:auto;"` : ''}
            onblur="excelImportUpdateCell(${ri}, ${ci}, this.value)">${escHtml(row.r[ci] || '')}</textarea>
        </td>`).join('');
      return `<tr>${cells}
        <td class="planner-row-del-td">
          <button class="btn-planner-icon btn-planner-insert-row" title="Insert row above" onclick="excelImportInsertRowBefore(${ri})">⊕</button>
          <button class="btn-planner-icon" title="Remove row" onclick="excelImportRemoveRow(${ri})">✕</button>
          <span class="planner-row-resizer" title="Drag to resize row height" onmousedown="startExcelImportRowResize(event,${ri})"></span>
        </td></tr>`;
    }).join('');
  }

  filterBar.innerHTML = filterActive ? `<div class="planner-filter-bar">
      Filtered: ${visIdx.length} / ${dataRows.length} rows
      <button class="btn-planner-sm" onclick="clearExcelImportFilters()">✕ Clear filters</button>
    </div>` : '';

  table.innerHTML = thead + `<tbody>${bodyRows}</tbody>`;
  table.querySelectorAll('.planner-cell').forEach(ta => {
    if (ta.dataset.fixedH === '1') return;
    autoResizeTa(ta);
    ta.addEventListener('input', () => autoResizeTa(ta));
  });
}

function toggleExcelImportColFilter(e, ci) {
  e.stopPropagation();
  const ddId = `eicf-${ci}`;
  document.querySelectorAll('.planner-col-filter-dropdown').forEach(d => {
    if (d.id !== ddId) d.classList.add('hidden');
  });
  document.getElementById(ddId)?.classList.toggle('hidden');
}

function setExcelImportColFilterFromBtn(btn) {
  const filters = excelImportFilters();
  const val = btn.dataset.val;
  if (val) filters[+btn.dataset.ci] = val;
  else delete filters[+btn.dataset.ci];
  renderExcelImportSheetTable();
}

function clearExcelImportFilters() {
  const key = state.excelImportActiveSheet;
  if (state.excelImportFilters) delete state.excelImportFilters[key];
  renderExcelImportSheetTable();
}

function toggleExcelImportSort(ci) {
  state.excelImportSort = state.excelImportSort || {};
  const key = state.excelImportActiveSheet;
  const cur = state.excelImportSort[key];
  if (!cur || cur.ci !== ci)   state.excelImportSort[key] = { ci, dir: 'asc' };
  else if (cur.dir === 'asc')  state.excelImportSort[key] = { ci, dir: 'desc' };
  else                         delete state.excelImportSort[key];
  renderExcelImportSheetTable();
}

function excelImportUpdateCell(ri, ci, value) {
  const sheet = excelImportActiveSheet();
  sheet.rows[ri].r[ci] = value;
  scheduleExcelImportSave();
}

function excelImportAddRow() {
  const sheet = excelImportActiveSheet();
  const colCount = sheet.rows[0].r.length;
  sheet.rows.push({ r: Array(colCount).fill('') });
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

function excelImportInsertRowBefore(ri) {
  const sheet    = excelImportActiveSheet();
  const colCount = sheet.rows[0].r.length;
  sheet.rows.splice(ri, 0, { r: Array(colCount).fill('') });
  if (sheet.rowHeights) sheet.rowHeights.splice(ri, 0, '');
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

function excelImportRemoveRow(ri) {
  const sheet = excelImportActiveSheet();
  sheet.rows.splice(ri, 1);
  if (sheet.rowHeights) sheet.rowHeights.splice(ri, 1);
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

function excelImportAddColumn() {
  const sheet = excelImportActiveSheet();
  sheet.rows.forEach(row => row.r.push(''));
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

function excelImportInsertColumnBefore(ci) {
  const sheet = excelImportActiveSheet();
  sheet.rows.forEach(row => row.r.splice(ci, 0, ''));
  if (sheet.colWidths) sheet.colWidths.splice(ci, 0, '');
  clearExcelImportViewState();
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

function excelImportRemoveColumn(ci) {
  const sheet = excelImportActiveSheet();
  if (sheet.rows[0].r.length <= 1) return;
  sheet.rows.forEach(row => row.r.splice(ci, 1));
  if (sheet.colWidths) sheet.colWidths.splice(ci, 1);
  clearExcelImportViewState();
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

let _excelImportColResize = null;

function startExcelImportColResize(e, ci) {
  e.preventDefault();
  const th = e.target.closest('th');
  _excelImportColResize = { ci, th, startX: e.clientX, startWidth: th.offsetWidth };
  document.addEventListener('mousemove', moveExcelImportColResize);
  document.addEventListener('mouseup', endExcelImportColResize);
}

function moveExcelImportColResize(e) {
  if (!_excelImportColResize) return;
  const newWidth = Math.max(50, _excelImportColResize.startWidth + (e.clientX - _excelImportColResize.startX));
  _excelImportColResize.th.style.width = newWidth + 'px';
  _excelImportColResize.th.style.minWidth = newWidth + 'px';
}

function endExcelImportColResize() {
  document.removeEventListener('mousemove', moveExcelImportColResize);
  document.removeEventListener('mouseup', endExcelImportColResize);
  if (!_excelImportColResize) return;
  const { ci, th } = _excelImportColResize;
  _excelImportColResize = null;
  const sheet = excelImportActiveSheet();
  if (!sheet.colWidths) sheet.colWidths = [];
  sheet.colWidths[ci] = th.style.width;
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

let _excelImportRowResize = null;

function startExcelImportRowResize(e, ri) {
  e.preventDefault();
  const tr = e.target.closest('tr');
  _excelImportRowResize = { ri, tr, startY: e.clientY, startHeight: tr.querySelector('.planner-cell').offsetHeight };
  document.addEventListener('mousemove', moveExcelImportRowResize);
  document.addEventListener('mouseup', endExcelImportRowResize);
}

function moveExcelImportRowResize(e) {
  if (!_excelImportRowResize) return;
  const newHeight = Math.max(24, _excelImportRowResize.startHeight + (e.clientY - _excelImportRowResize.startY));
  _excelImportRowResize.tr.querySelectorAll('textarea.planner-cell').forEach(ta => {
    ta.style.height = newHeight + 'px';
    ta.style.minHeight = '0';
    ta.style.overflowY = 'auto';
  });
}

function endExcelImportRowResize() {
  document.removeEventListener('mousemove', moveExcelImportRowResize);
  document.removeEventListener('mouseup', endExcelImportRowResize);
  if (!_excelImportRowResize) return;
  const { ri, tr } = _excelImportRowResize;
  _excelImportRowResize = null;
  const ta = tr.querySelector('textarea.planner-cell');
  const sheet = excelImportActiveSheet();
  if (!sheet.rowHeights) sheet.rowHeights = [];
  while (sheet.rowHeights.length < ri) sheet.rowHeights.push('');
  sheet.rowHeights[ri] = ta ? ta.style.height : '';
  renderExcelImportSheetTable();
  scheduleExcelImportSave();
}

// ══════════════════════════════════════════════════════════════════════════
//  GOALS TAB (live Google Sheet)
// ══════════════════════════════════════════════════════════════════════════
// Reads and writes a native Google Sheet through the Sheets API, so the sheet
// stays the single source of truth: an edit here is written to the cell
// straight away, and edits made in Google Sheets show up on the next load or
// Refresh. Only the link (goalSheetId) is stored in Firestore.
// Sign-in uses ID tokens, which can't call the Sheets API, so a separate
// access token is requested with the same OAuth client (GIS token client).
// It lasts an hour and is kept in localStorage; requesting a new one needs a
// click (a popup), hence the Connect button. Edits made while disconnected are
// queued and written once reconnected. Formula cells are read-only here.

const GSHEET_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

function gsheetTokenKey() { return 'gsheet_token_' + (state.user?.uid || ''); }

function gsheetToken() {
  try {
    const t = JSON.parse(localStorage.getItem(gsheetTokenKey()) || 'null');
    return t && t.exp > Date.now() + 60000 ? t.token : null;
  } catch { return null; }
}

function gsheetSaveToken(token, expiresIn) {
  try { localStorage.setItem(gsheetTokenKey(), JSON.stringify({ token, exp: Date.now() + expiresIn * 1000 })); } catch {}
}

function gsheetClearToken() {
  try { localStorage.removeItem(gsheetTokenKey()); } catch {}
}

function gsQuote(title) { return `'${title.replace(/'/g, "''")}'`; }

function gsColName(ci) {
  let s = '';
  for (let n = ci + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

function gsColIndex(letters) {
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

// Accepts a full Google Sheets link or a bare spreadsheet ID.
function gsParseSheetId(text) {
  const t = (text || '').trim();
  const m = t.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{25,}$/.test(t) ? t : null;
}

// With the Expenses Apps Script set up (expensesUrl/expensesKey), every request goes
// through that script instead. It runs as the sheet owner, so there's no sign-in,
// no hourly Connect and nothing to queue. Without it, the browser token path below is used.
async function gsScriptApi(path, opts) {
  const { url, key } = state.gsScript;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key, goals: { id: state.goalSheetId, reqs: [{
      path, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined,
    }] } }),
  });
  let data;
  try { data = await res.json(); } catch (e) { throw new Error('The Apps Script did not answer'); }
  if (data.error) throw new Error(data.error);
  if (!data.goals) throw new Error('The Apps Script in your Expenses sheet needs the latest version (copy it again from Expenses ⚙)');
  return gsCheck(data.goals[0].status, data.goals[0].body);
}

async function gsApi(path, opts = {}) {
  if (state.gsScript) return gsScriptApi(path, opts);
  const token = gsheetToken();
  if (!token) throw Object.assign(new Error('Click "Connect Google" to continue'), { code: 'auth' });
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${state.goalSheetId}${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const body = await res.json().catch(() => ({}));
  return gsCheck(res.status, body);
}

function gsCheck(status, body) {
  const res = { status, ok: status >= 200 && status < 300 };
  if (state.gsScript && (status === 401 || status === 403)) {
    const msg = body.error?.message || '';
    if (/has not been used|is disabled/i.test(msg)) throw new Error('Google Sheets API is off for the Apps Script. ' + msg);
    if (status === 403 && /permission/i.test(msg)) throw new Error('The Google account that owns the Expenses script cannot open this Goals sheet');
    throw new Error('The Apps Script needs access: open it, pick "authorize" at the top, click Run and allow');
  }
  if (res.status === 401) {
    gsheetClearToken();
    throw Object.assign(new Error('Google access expired — click "Connect Google"'), { code: 'auth' });
  }
  if (!res.ok) {
    const msg = body.error?.message || `HTTP ${res.status}`;
    if (/not supported for this document/i.test(msg)) throw new Error('That file is still an .xlsx — open it in Google Sheets, use File → Save as Google Sheets, and link the new copy');
    throw new Error(msg);
  }
  return body;
}

async function loadGoalsTab() {
  const ud = await getUserData();
  state.goalSheetId = ud.goalSheetId || null;
  state.gsScript = ud.expensesUrl && ud.expensesKey ? { url: ud.expensesUrl, key: ud.expensesKey } : null;
  state.gsPending = state.gsPending || [];
  // Show the last copy straight away, then sync, like the Expenses tab
  if (state.gsScript && state.goalSheetId && !state.gsheet) {
    try {
      const c = JSON.parse(localStorage.getItem(gsCacheKey()) || 'null');
      if (c?.id === state.goalSheetId) { state.gsheet = c.gsheet; state.gsheetActive = c.active; }
    } catch (e) {}
  }
  if (state.gsheet) { renderGsheetSubTabs(); renderGsheetSheet(); }
  renderGsheetPanel();
  if (state.goalSheetId && (state.gsScript || gsheetToken())) await gsheetLoad();
  else {
    if (state.gsheet) renderGsheetSheet();
    // Token expired (Google only issues 1-hour tokens to browser apps). If access was
    // granted before, renew it silently — this runs inside the tab click, so the
    // browser allows Google's popup, which closes itself without asking anything.
    if (state.goalSheetId && gsheetGranted()) gsheetConnect(true);
  }
}

function gsCacheKey() { return 'goalsCache_' + (state.user?.uid || ''); }

function gsSaveCache() {
  if (!state.gsScript || !state.gsheet) return;
  try { localStorage.setItem(gsCacheKey(), JSON.stringify({ id: state.goalSheetId, gsheet: state.gsheet, active: state.gsheetActive })); } catch (e) {}
}

function gsheetGranted() {
  try { return localStorage.getItem('gsheet_granted_' + (state.user?.uid || '')) === '1'; } catch { return false; }
}

function renderGsheetPanel() {
  const linked    = !!state.goalSheetId;
  const connected = !!state.gsScript || !!gsheetToken();
  document.getElementById('gsheet-unlinked').classList.toggle('hidden', linked);
  // With the script, the explainer card is only needed until a sheet is linked
  document.getElementById('gsheet-info-card').classList.toggle('hidden', linked && !!state.gsScript);
  document.getElementById('gsheet-refresh-btn').textContent = state.gsScript ? '⟳' : '⟳ Refresh';
  document.getElementById('gsheet-linked').classList.toggle('hidden', !linked);
  document.getElementById('gsheet-connect-btn').classList.toggle('hidden', connected);
  document.getElementById('gsheet-sheets-card').classList.toggle('hidden', !linked || !state.gsheet);
  if (linked) document.getElementById('gsheet-open-link').href = `https://docs.google.com/spreadsheets/d/${state.goalSheetId}/edit`;

  const status  = document.getElementById('gsheet-status');
  const pending = state.gsPending?.length || 0;
  if (!linked)          status.textContent = '';
  else if (!connected)  status.textContent = pending
    ? `${pending} edit${pending > 1 ? 's' : ''} not saved yet — click "Connect Google" to save ${pending > 1 ? 'them' : 'it'}.`
    : 'Click "Connect Google" to load your sheet (needed about once an hour).';
  else if (state.gsLoading) status.textContent = 'Syncing…';
  else if (state.gsheet) status.textContent = `${state.gsheet.title} — synced ${new Date(state.gsheet.syncedAt).toLocaleTimeString()}`;
  else                  status.textContent = 'Loading…';
}

function gsheetLinkFromInput() {
  const id = gsParseSheetId(document.getElementById('gsheet-link-input').value);
  if (!id) { showToast('That doesn\'t look like a Google Sheets link'); return; }
  state.goalSheetId = id;
  state.gsheet = null;
  saveUserData({ goalSheetId: id });
  renderGsheetPanel();
  // Called inside the click so the browser allows Google's consent popup.
  if (state.gsScript || gsheetToken()) gsheetLoad(); else gsheetConnect();
}

async function gsheetUnlink() {
  if (!confirm('Unlink this Google Sheet? The sheet itself is not changed.')) return;
  state.goalSheetId = null;
  state.gsheet = null;
  state.gsPending = [];
  await saveUserData({ goalSheetId: null });
  renderGsheetPanel();
}

function gsheetConnect(silent = false) {
  if (!window.google?.accounts?.oauth2) { if (!silent) showToast('Google library still loading — try again in a moment'); return; }
  const client = google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    scope: GSHEET_SCOPE,
    login_hint: state.user?.email || '',
    callback: async resp => {
      if (resp.error || !google.accounts.oauth2.hasGrantedAllScopes(resp, GSHEET_SCOPE)) {
        if (!silent) showToast('Google Sheets access was not granted');
        return;
      }
      gsheetSaveToken(resp.access_token, +resp.expires_in || 3600);
      try { localStorage.setItem('gsheet_granted_' + (state.user?.uid || ''), '1'); } catch {}
      renderGsheetPanel();
      await gsheetFlushPending();
      await gsheetLoad();
    },
    error_callback: err => {
      // Silent renewal failing (popup blocked etc.) just leaves the Connect button showing.
      if (!silent && err.type !== 'popup_closed') showToast('Google connect failed: ' + (err.message || err.type), 0);
    },
  });
  // prompt '' = no consent screen when access was already granted.
  client.requestAccessToken(silent ? { prompt: '' } : {});
}

// Builds a grid where rows[ri].r[ci] is the cell at row ri+1, column ci, so
// indexes map straight to A1 references even when the data doesn't start at A1.
function gsheetBuildGrid(vr, fr, minRows = 1, minCols = 1) {
  const m = (vr.range || '').split('!').pop().match(/^([A-Z]+)(\d+)/);
  const offC = m ? gsColIndex(m[1]) : 0, offR = m ? +m[2] - 1 : 0;
  const vals = vr.values || [], forms = fr.values || [];
  const nRows = Math.max(minRows, offR + vals.length);
  const nCols = Math.max(minCols, offC + Math.max(0, ...vals.map(r => r.length), ...forms.map(r => r.length)));
  const rows = [], formulas = [];
  for (let ri = 0; ri < nRows; ri++) {
    const v = vals[ri - offR] || [], f = forms[ri - offR] || [];
    rows.push({ r: Array.from({ length: nCols }, (_, ci) => String(v[ci - offC] ?? '')) });
    const fRow = [];
    f.forEach((x, i) => { if (typeof x === 'string' && x.startsWith('=')) fRow[i + offC] = x; });
    formulas.push(fRow);
  }
  return { rows, formulas };
}

// Cell colours from the sheet (effectiveFormat, so conditional formatting
// counts too). Returns { sheetTitle: colors } where colors[ri][ci] = { bg, fg }.
// White backgrounds and black text are the sheet defaults, so they're skipped
// and the site's own theme shows instead.
const gsRgb = c => c ? [c.red || 0, c.green || 0, c.blue || 0].map(v => Math.round(v * 255)) : null;
const gsCss = ([r, g, b]) => `rgb(${r},${g},${b})`;

async function gsheetFetchColors(titles) {
  const ranges = titles.map(t => 'ranges=' + encodeURIComponent(gsQuote(t))).join('&');
  const fields = 'sheets(properties.title,data(startRow,startColumn,rowData.values.effectiveFormat(backgroundColor,textFormat.foregroundColor)))';
  const res = await gsApi(`?${ranges}&fields=${encodeURIComponent(fields)}`);
  const out = {};
  (res.sheets || []).forEach(s => {
    const colors = [];
    (s.data || []).forEach(d => {
      const r0 = d.startRow || 0, c0 = d.startColumn || 0;
      (d.rowData || []).forEach((row, i) => (row.values || []).forEach((cell, j) => {
        const f = cell.effectiveFormat;
        if (!f) return;
        const bg = gsRgb(f.backgroundColor);
        const fg = gsRgb(f.textFormat?.foregroundColor);
        const hasBg = bg && !bg.every(v => v >= 250);
        const hasFg = fg && !fg.every(v => v <= 5);
        if (!hasBg && !hasFg) return;
        const c = {};
        if (hasBg) {
          c.bg = gsCss(bg);
          // Readable text on the colour: keep the sheet's text colour unless it's the default black on a dark fill
          const lum = (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]) / 255;
          c.fg = hasFg ? gsCss(fg) : (lum > 0.55 ? '#111' : '#fff');
        } else c.fg = gsCss(fg);
        (colors[r0 + i] = colors[r0 + i] || [])[c0 + j] = c;
      }));
    });
    out[s.properties.title] = colors;
  });
  return out;
}

function gsCellStyle(sheet, ri, ci) {
  const c = sheet.colors?.[ri]?.[ci];
  if (!c) return '';
  return ` style="${c.bg ? `background:${c.bg};` : ''}${c.fg ? `color:${c.fg};` : ''}"`;
}

async function gsheetLoad() {
  if (!state.goalSheetId || state.gsLoading) return;
  state.gsLoading = true;
  renderGsheetPanel();
  try {
    const meta   = await gsApi('?fields=properties.title,sheets.properties(sheetId,title)');
    const titles = meta.sheets.map(s => s.properties.title);
    const ranges = titles.map(t => 'ranges=' + encodeURIComponent(gsQuote(t))).join('&');
    const [vals, forms, colors] = await Promise.all([
      gsApi(`/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`),
      gsApi(`/values:batchGet?${ranges}&valueRenderOption=FORMULA`),
      gsheetFetchColors(titles).catch(e => { console.error('Sheet colours failed', e); return {}; }),
    ]);
    const prev = state.gsheet;
    state.gsheet = {
      title: meta.properties.title,
      syncedAt: Date.now(),
      sheets: meta.sheets.map((s, i) => ({
        name: s.properties.title,
        sheetId: s.properties.sheetId,
        ...gsheetBuildGrid(vals.valueRanges[i], forms.valueRanges[i]),
        colors: colors[s.properties.title] || [],
      })),
    };
    if (!prev || !state.gsheet.sheets.some(s => s.name === state.gsheetActive)) {
      // Open on the sheet with the most rows (the main goal list) the first time.
      state.gsheetActive = [...state.gsheet.sheets].sort((a, b) => b.rows.length - a.rows.length)[0]?.name;
    }
    state.gsLoading = false;
    gsSaveCache();
    renderGsheetPanel();
    renderGsheetSubTabs();
    // Don't wipe a cell that's being typed into while the sync came back
    if (!document.activeElement?.closest('#gsheet-table')) renderGsheetSheet();
  } catch (e) {
    console.error(e);
    state.gsLoading = false;
    renderGsheetPanel();
    showToast('Google Sheet: ' + e.message, 0);
  }
}

// Re-reads one sheet after an edit so formula results update. Cells are
// patched in place so a cell being typed into isn't wiped by a re-render.
const gsReloadTimers = {};
function gsheetQueueReload(name) {
  clearTimeout(gsReloadTimers[name]);
  gsReloadTimers[name] = setTimeout(() => gsheetReloadSheet(name).catch(e => showToast('Google Sheet: ' + e.message)), 700);
}

async function gsheetReloadSheet(name) {
  const r = encodeURIComponent(gsQuote(name));
  const [v, f, colors] = await Promise.all([
    gsApi(`/values/${r}?valueRenderOption=FORMATTED_VALUE`),
    gsApi(`/values/${r}?valueRenderOption=FORMULA`),
    gsheetFetchColors([name]).catch(() => null),
  ]);
  const sheet = state.gsheet?.sheets.find(s => s.name === name);
  if (!sheet) return;
  const grid = gsheetBuildGrid(v, f, sheet.rows.length, sheet.rows[0]?.r.length || 1);
  const sameShape = grid.rows.length === sheet.rows.length && grid.rows[0].r.length === sheet.rows[0].r.length;
  sheet.rows = grid.rows;
  sheet.formulas = grid.formulas;
  if (colors) sheet.colors = colors[name] || [];
  state.gsheet.syncedAt = Date.now();
  gsSaveCache();
  renderGsheetPanel();
  if (name !== state.gsheetActive) return;
  if (!sameShape && !document.activeElement?.closest('#gsheet-table')) { renderGsheetSheet(); return; }
  document.querySelectorAll('#gsheet-table [data-ri]').forEach(el => {
    if (el === document.activeElement) return;
    const ri = +el.dataset.ri, ci = +el.dataset.ci;
    el.value = sheet.rows[ri]?.r[ci] ?? '';
    if (el.tagName === 'TEXTAREA') autoResizeTa(el);
  });
  // Colours can change after an edit (conditional formatting), including on the focused cell
  document.querySelectorAll('#gsheet-table [data-ri]').forEach(el => {
    const c = sheet.colors?.[+el.dataset.ri]?.[+el.dataset.ci];
    el.style.background = c?.bg || '';
    el.style.color = c?.fg || '';
    const td = el.closest('td');
    if (td) td.style.background = c?.bg || '';
  });
}

function gsheetActiveSheet() {
  return state.gsheet?.sheets.find(s => s.name === state.gsheetActive);
}

function renderGsheetSubTabs() {
  document.getElementById('gsheet-sub-tabs').innerHTML = state.gsheet.sheets.map(s => `
    <button class="planner-sub-tab${s.name === state.gsheetActive ? ' active' : ''}"
      onclick="switchGsheetSheet('${encodeURIComponent(s.name)}')">
      <span class="planner-tab-name">${escHtml(s.name)}</span>
    </button>`).join('');
}

function switchGsheetSheet(encodedName) {
  state.gsheetActive = decodeURIComponent(encodedName);
  renderGsheetSubTabs();
  renderGsheetSheet();
}

// Column filters are view-only, keyed by sheet name (same idea as GoalTracker's).
function gsheetFilters() {
  state.gsheetFilters = state.gsheetFilters || {};
  return state.gsheetFilters[state.gsheetActive] = state.gsheetFilters[state.gsheetActive] || {};
}

function renderGsheetSheet() {
  const table     = document.getElementById('gsheet-table');
  const filterBar = document.getElementById('gsheet-filter-bar');
  const sheet     = gsheetActiveSheet();
  document.getElementById('gsheet-sheets-card').classList.toggle('hidden', !sheet);
  if (!sheet) return;

  const header   = sheet.rows[0].r;
  const dataRows = sheet.rows.slice(1); // di -> ri = di + 1 -> sheet row ri + 1
  const filters  = gsheetFilters();
  let visIdx = dataRows.map((_, di) => di);
  Object.entries(filters).forEach(([ci, val]) => {
    if (val) visIdx = visIdx.filter(di => String(dataRows[di].r[ci] || '').trim() === val);
  });
  const filterActive = Object.values(filters).some(Boolean);
  const isFormula = (ri, ci) => sheet.formulas[ri]?.[ci];
  const ro = (ri, ci) => isFormula(ri, ci) ? ` readonly title="${escHtml(isFormula(ri, ci))}"` : '';

  const headCells = header.map((h, ci) => {
    const uniqueVals = [...new Set(dataRows.map(r => String(r.r[ci] || '').trim()).filter(Boolean))].sort();
    const activeVal  = filters[ci];
    const filterDd = uniqueVals.length && uniqueVals.length <= 60 ? `
      <div class="planner-col-filter-wrap">
        <button class="btn-planner-icon planner-col-filter-btn${activeVal ? ' active' : ''}" title="Filter" onclick="toggleGsheetColFilter(event, ${ci})">⏷</button>
        <div class="planner-col-filter-dropdown hidden" id="gscf-${ci}">
          <button class="${!activeVal ? 'active' : ''}" data-ci="${ci}" data-val="" onclick="setGsheetColFilter(this)">All</button>
          ${uniqueVals.map(v => `<button class="${activeVal === v ? 'active' : ''}" data-ci="${ci}" data-val="${escHtml(v)}" onclick="setGsheetColFilter(this)">${escHtml(v)}</button>`).join('')}
        </div>
      </div>` : '';
    return `<th class="planner-col-th"><div class="planner-col-th-inner">
        <input class="planner-col-name${isFormula(0, ci) ? ' gs-formula' : ''}" data-ri="0" data-ci="${ci}" value="${escHtml(h)}"
          ${ro(0, ci)}${gsCellStyle(sheet, 0, ci)} onblur="gsheetUpdateCell(0, ${ci}, this.value)">
        ${filterDd}
      </div></th>`;
  }).join('');

  const bodyRows = !visIdx.length
    ? `<tr><td colspan="${header.length + 1}" class="empty">${dataRows.length ? 'No rows match the filter' : 'No rows yet'}</td></tr>`
    : visIdx.map(di => {
      const ri = di + 1;
      const cells = header.map((_, ci) => `
        <td class="planner-cell-td"${(c => c?.bg ? ` style="background:${c.bg}"` : '')(sheet.colors?.[ri]?.[ci])}><textarea class="planner-cell${isFormula(ri, ci) ? ' gs-formula' : ''}" rows="1" data-ri="${ri}" data-ci="${ci}"
          ${ro(ri, ci)}${gsCellStyle(sheet, ri, ci)} onblur="gsheetUpdateCell(${ri}, ${ci}, this.value)">${escHtml(dataRows[di].r[ci] || '')}</textarea></td>`).join('');
      return `<tr><td class="gs-rownum">${ri + 1}</td>${cells}
        <td class="planner-row-del-td"><button class="btn-planner-icon" title="Delete row ${ri + 1} in the sheet" onclick="gsheetDeleteRow(${ri})">✕</button></td></tr>`;
    }).join('');

  filterBar.innerHTML = filterActive ? `<div class="planner-filter-bar">
      Filtered: ${visIdx.length} / ${dataRows.length} rows
      <button class="btn-planner-sm" onclick="clearGsheetFilters()">✕ Clear filters</button>
    </div>` : '';

  table.innerHTML = `<thead><tr><th class="gs-rownum">1</th>${headCells}<th class="planner-row-del-td"></th></tr></thead><tbody>${bodyRows}</tbody>`;
  table.querySelectorAll('textarea.planner-cell').forEach(ta => {
    autoResizeTa(ta);
    ta.addEventListener('input', () => autoResizeTa(ta));
  });
}

function toggleGsheetColFilter(e, ci) {
  e.stopPropagation();
  document.querySelectorAll('.planner-col-filter-dropdown').forEach(d => { if (d.id !== `gscf-${ci}`) d.classList.add('hidden'); });
  document.getElementById(`gscf-${ci}`)?.classList.toggle('hidden');
}

function setGsheetColFilter(btn) {
  const filters = gsheetFilters();
  if (btn.dataset.val) filters[+btn.dataset.ci] = btn.dataset.val;
  else delete filters[+btn.dataset.ci];
  renderGsheetSheet();
}

function clearGsheetFilters() {
  if (state.gsheetFilters) delete state.gsheetFilters[state.gsheetActive];
  renderGsheetSheet();
}

async function gsheetWriteCell(sheetName, ri, ci, value) {
  const range = encodeURIComponent(`${gsQuote(sheetName)}!${gsColName(ci)}${ri + 1}`);
  await gsApi(`/values/${range}?valueInputOption=USER_ENTERED`, { method: 'PUT', body: JSON.stringify({ values: [[value]] }) });
}

function gsheetUpdateCell(ri, ci, value) {
  const sheet = gsheetActiveSheet();
  if (!sheet || sheet.formulas[ri]?.[ci]) return;
  if ((sheet.rows[ri]?.r[ci] ?? '') === value) return;
  sheet.rows[ri].r[ci] = value;
  const edit = { sheetName: sheet.name, ri, ci, value };
  gsheetWriteCell(edit.sheetName, ri, ci, value)
    .then(() => gsheetQueueReload(sheet.name))
    .catch(e => {
      if (e.code === 'auth') {
        state.gsPending = (state.gsPending || []).filter(p => !(p.sheetName === edit.sheetName && p.ri === ri && p.ci === ci));
        state.gsPending.push(edit);
        renderGsheetPanel();
      }
      showToast('Not saved to Google Sheet: ' + e.message, 0);
    });
}

async function gsheetFlushPending() {
  const pending = state.gsPending || [];
  state.gsPending = [];
  for (const p of pending) {
    try { await gsheetWriteCell(p.sheetName, p.ri, p.ci, p.value); }
    catch (e) { state.gsPending.push(p); showToast('Not saved to Google Sheet: ' + e.message, 0); }
  }
  if (pending.length && !state.gsPending.length) showToast(`Saved ${pending.length} queued edit${pending.length > 1 ? 's' : ''}`);
}

// A new row only exists locally until one of its cells is filled in.
function gsheetAddRow() {
  const sheet = gsheetActiveSheet();
  if (!sheet) return;
  sheet.rows.push({ r: Array(sheet.rows[0].r.length).fill('') });
  sheet.formulas.push([]);
  if (state.gsheetFilters) delete state.gsheetFilters[sheet.name];
  renderGsheetSheet();
  const last = document.querySelector('#gsheet-table tbody tr:last-child textarea');
  last?.scrollIntoView({ block: 'center' });
  last?.focus();
}

async function gsheetDeleteRow(ri) {
  const sheet = gsheetActiveSheet();
  const label = sheet.rows[ri].r.filter(Boolean).slice(0, 3).join(' · ') || 'empty row';
  if (!confirm(`Delete row ${ri + 1} from the Google Sheet?\n\n${label}`)) return;
  try {
    await gsApi(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: [
      { deleteDimension: { range: { sheetId: sheet.sheetId, dimension: 'ROWS', startIndex: ri, endIndex: ri + 1 } } },
    ] }) });
    await gsheetLoad();
    showToast('Row deleted');
  } catch (e) {
    showToast('Google Sheet: ' + e.message, 0);
  }
}

// ══════════════════════════════════════════════════════════════════════════
//  DRIVE TAB (Google Drive folder, read-only)
// ══════════════════════════════════════════════════════════════════════════
// Lists a linked Drive folder live; only its id (driveFolderId, 'root' = My Drive)
// is stored. Uses its own token with the metadata-only scope, so it can never
// change or read the contents of files. Needs the Drive API enabled in the
// Google Cloud project that owns GOOGLE_OAUTH_CLIENT_ID.

const GDRIVE_SCOPE  = 'https://www.googleapis.com/auth/drive.metadata.readonly';
const GDRIVE_FOLDER = 'application/vnd.google-apps.folder';
let gdSeq = 0; // bumped on every load/unlink so late responses are ignored

function gdKey(kind) { return `gdrive_${kind}_${state.user?.uid || ''}`; }

function gdToken() {
  try {
    const t = JSON.parse(localStorage.getItem(gdKey('token')) || 'null');
    return t && t.exp > Date.now() + 60000 ? t.token : null;
  } catch { return null; }
}

function gdGranted() {
  try { return localStorage.getItem(gdKey('granted')) === '1'; } catch { return false; }
}

// Accepts a Drive folder link, a ?id= link, the My Drive link or a bare folder ID.
function gdParseFolderId(text) {
  const t = (text || '').trim();
  const m = t.match(/\/folders\/([a-zA-Z0-9_-]+)/) || t.match(/drive\.google\.com\/.*[?&]id=([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/drive\.google\.com\/drive\/(u\/\d+\/)?my-drive/.test(t)) return 'root';
  return /^[a-zA-Z0-9_-]{15,}$/.test(t) ? t : null;
}

async function gdApi(path) {
  const token = gdToken();
  if (!token) throw new Error('click "Connect Google" to continue');
  const res = await fetch(`https://www.googleapis.com/drive/v3/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  if (res.status === 401) {
    try { localStorage.removeItem(gdKey('token')); } catch {}
    throw new Error('access expired — click "Connect Google"');
  }
  const msg = body.error?.message || `HTTP ${res.status}`;
  if (/has not been used|is disabled/i.test(msg)) throw new Error('the Google Drive API is not enabled yet for this site’s Google Cloud project');
  if (res.status === 404) throw new Error('folder not found, or the connected Google account can’t open it');
  throw new Error(msg);
}

// Everything directly inside a folder (all pages), folders first.
async function gdListFolder(id) {
  const items = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({
      q: `'${id}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,shortcutDetails(targetId,targetMimeType))',
      orderBy: 'folder,name_natural', pageSize: '1000',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (pageToken) q.set('pageToken', pageToken);
    const r = await gdApi(`files?${q}`);
    items.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return items;
}

async function loadDriveTab() {
  const uid = state.user?.uid;
  const ud = await getUserData();
  if (state.user?.uid !== uid) return;
  state.driveFolderId = ud.driveFolderId || null;
  gdRender();
  if (!state.driveFolderId) return;
  if (gdToken()) await gdLoad();
  else if (gdGranted()) gdConnect(true); // inside the tab click, so the popup is allowed
}

function gdConnect(silent = false) {
  if (!window.google?.accounts?.oauth2) { if (!silent) showToast('Google library still loading — try again in a moment'); return; }
  const uid = state.user?.uid;
  google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    scope: GDRIVE_SCOPE,
    login_hint: state.user?.email || '',
    callback: resp => {
      if (state.user?.uid !== uid) return;
      if (resp.error || !google.accounts.oauth2.hasGrantedAllScopes(resp, GDRIVE_SCOPE)) {
        if (!silent) showToast('Google Drive access was not granted');
        return;
      }
      try {
        localStorage.setItem(gdKey('token'), JSON.stringify({ token: resp.access_token, exp: Date.now() + (+resp.expires_in || 3600) * 1000 }));
        localStorage.setItem(gdKey('granted'), '1');
      } catch {}
      gdLoad();
    },
    error_callback: err => {
      if (!silent && err.type !== 'popup_closed') showToast('Google connect failed: ' + (err.message || err.type), 0);
    },
  }).requestAccessToken(silent ? { prompt: '' } : {});
}

async function gdSetFolder(id) {
  state.driveFolderId = id;
  state.gdrive = null;
  gdRender();
  // Called inside the click so the browser allows Google's popup.
  if (gdToken()) gdLoad(); else gdConnect();
  try { await saveUserData({ driveFolderId: id }); }
  catch (e) { showToast('Could not save the Drive link: ' + e.message, 0); }
}

function gdLinkFromInput() {
  const id = gdParseFolderId(document.getElementById('gdrive-link-input').value);
  if (!id) { showToast('That doesn\'t look like a Google Drive folder link'); return; }
  gdSetFolder(id);
}

async function gdUnlink() {
  if (!confirm('Unlink this Drive folder? Nothing in Drive is changed.')) return;
  gdSeq++;
  state.driveFolderId = null;
  state.gdrive = null;
  gdRender();
  await saveUserData({ driveFolderId: null });
}

function gdRefresh() {
  if (gdToken()) gdLoad(); else gdConnect();
}

// Reloads the folder and any sub-folders currently expanded.
async function gdLoad() {
  const seq = ++gdSeq, id = state.driveFolderId;
  if (!id) return;
  gdRender('Loading…');
  try {
    const open = [...(state.gdrive?.open || [])];
    const [info, items, ...subs] = await Promise.all([
      gdApi(`files/${id}?fields=name,mimeType&supportsAllDrives=true`),
      gdListFolder(id),
      ...open.map(f => gdListFolder(f).catch(() => null)), // deleted since: just collapses
    ]);
    if (seq !== gdSeq) return;
    if (info.mimeType !== GDRIVE_FOLDER) throw new Error('that link is a file, not a folder — unlink it and paste a folder link');
    const children = { [id]: items };
    open.forEach((f, i) => { if (subs[i]) children[f] = subs[i]; });
    state.gdrive = { name: info.name, children, open: new Set(open.filter(f => children[f])), syncedAt: Date.now() };
    gdRender();
  } catch (e) {
    if (seq === gdSeq) gdRender('Google Drive: ' + e.message);
  }
}

async function gdToggle(id) {
  const gd = state.gdrive;
  if (!gd) return;
  if (gd.open.has(id)) { gd.open.delete(id); gdRender(); return; }
  if (!gd.children[id]) {
    try {
      const items = await gdListFolder(id);
      if (state.gdrive !== gd) return;
      gd.children[id] = items;
    } catch (e) { gdRender('Google Drive: ' + e.message); return; }
  }
  gd.open.add(id);
  gdRender();
}

function gdIcon(mime) {
  if (mime === GDRIVE_FOLDER) return '📁';
  if (/spreadsheet|excel|csv/.test(mime)) return '📊';
  if (/presentation|powerpoint/.test(mime)) return '📽️';
  if (/^image\//.test(mime)) return '🖼️';
  if (/^video\//.test(mime)) return '🎬';
  if (/^audio\//.test(mime)) return '🎵';
  if (/pdf/.test(mime)) return '📕';
  return '📄';
}

// path = folders above this one, so a shortcut to a parent can't loop forever.
function gdRows(folderId, path = []) {
  const items = state.gdrive.children[folderId] || [];
  const pad = path.length * 22;
  const here = [...path, folderId];
  if (!items.length) return `<div class="gdrive-row gdrive-empty" style="padding-left:${pad + 40}px">Empty folder</div>`;
  return items.map(f => {
    const mime     = f.shortcutDetails?.targetMimeType || f.mimeType;
    const targetId = f.shortcutDetails?.targetId || f.id;
    const canOpen  = mime === GDRIVE_FOLDER && !here.includes(targetId);
    const open     = canOpen && state.gdrive.open.has(targetId);
    const url  = f.webViewLink || `https://drive.google.com/open?id=${f.id}`;
    const date = f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const arrow = canOpen
      ? `<button type="button" class="gdrive-arrow" aria-expanded="${open}" title="Show what is inside" onclick="gdToggle('${escHtml(targetId)}')">${open ? '▾' : '▸'}</button>`
      : '<span class="gdrive-arrow"></span>';
    return `<div class="gdrive-row" style="padding-left:${pad + 4}px">${arrow}
      <a class="gdrive-name" href="${escHtml(url)}" target="_blank" rel="noopener"><span>${gdIcon(mime)}</span><span>${escHtml(f.name)}</span></a>
      <span class="gdrive-date">${date}</span></div>${open ? gdRows(targetId, here) : ''}`;
  }).join('');
}

function gdRender(msg) {
  const id = state.driveFolderId, gd = state.gdrive, connected = !!gdToken();
  const $ = x => document.getElementById(x);
  $('gdrive-linked').classList.toggle('hidden', !id);
  $('gdrive-link-card').classList.toggle('hidden', !!id);
  $('gdrive-list-card').classList.toggle('hidden', !id || !gd);
  $('gdrive-connect-btn').classList.toggle('hidden', connected);
  if (!id) { $('gdrive-list').innerHTML = ''; return; }
  $('gdrive-open-link').href = id === 'root' ? 'https://drive.google.com/drive/my-drive' : `https://drive.google.com/drive/folders/${id}`;
  $('gdrive-status').textContent = msg
    || (!connected ? 'Click "Connect Google" to load your folder.'
      : gd ? `Refreshed ${new Date(gd.syncedAt).toLocaleTimeString()}` : '');
  $('gdrive-title').textContent = gd ? `📁 ${gd.name}` : '';
  $('gdrive-list').innerHTML = gd ? gdRows(id) : '';
}

// ══════════════════════════════════════════════════════════════════════════
//  100 DAYS CHALLENGE TAB
// ══════════════════════════════════════════════════════════════════════════

const CHALLENGE100_START = '2026-07-27'; // first Monday
const CHALLENGE100_END   = '2026-11-30'; // last Monday (inclusive)

// Fixed "week 0" baseline column for the Monday before tracking starts (the challenge itself
// kicked off the night of 20 Jul). Always shows 0 for every participant by default — counted
// through Sunday 26 Jul, before real weekly tracking begins on CHALLENGE100_START — and isn't
// an upload target, just a starting reference point. A cell can still be manually edited if
// ever needed, same as any other column.
const CHALLENGE100_BASELINE_KEY = '2026-07-20';

// Target finish line for the countdown shown in the Detailed Status header.
const CHALLENGE100_FINISH_DATE = '2026-11-30';

// Calendar days from today (the executing date) through CHALLENGE100_FINISH_DATE, inclusive of
// both ends — Sundays are counted like any other day, not skipped.
function challenge100DaysLeft() {
  return challenge100DaysLeftBreakdown().total;
}

// Same countdown, split into Sundays vs every other day — shown as "X Weekdays + X Sundays" in
// the Detailed Status header so it reads as an actual working-days picture, not just a raw count.
function challenge100DaysLeftBreakdown() {
  const [fy, fm, fd] = CHALLENGE100_FINISH_DATE.split('-').map(Number);
  const finish = new Date(fy, fm - 1, fd);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const total = Math.round((finish - today) / 86400000) + 1;
  return challenge100BreakdownForDays(total);
}

// Splits any calendar-day count into Weekdays vs Sundays, counting forward from today — the
// building block behind both the overall countdown and each participant's own "days left to
// reach 100" figure.
function challenge100BreakdownForDays(total) {
  let sundays = 0;
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 0; i < total; i++) {
    if (d.getDay() === 0) sundays++;
    d.setDate(d.getDate() + 1);
  }
  return { total, sundays, weekdays: total - sundays };
}

// Every Monday from CHALLENGE100_START to CHALLENGE100_END, inclusive
function getChallenge100Mondays() {
  const mondays = [];
  const d   = new Date(CHALLENGE100_START + 'T00:00:00');
  const end = new Date(CHALLENGE100_END   + 'T00:00:00');
  while (d <= end) {
    mondays.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    d.setDate(d.getDate() + 7);
  }
  return mondays;
}

// Single source of truth for "which Monday column is current" — used by both the table render
// and the summary generator so they never disagree. `extended` includes the baseline column
// first (it doubles as "week 0" for diffing the very first real week against).
function challenge100WeekContext() {
  const mondays = getChallenge100Mondays();
  const extended = [CHALLENGE100_BASELINE_KEY, ...mondays];
  const today = todayStr();
  const currentMonday = [...extended].sort().reverse().find(m => m <= today) || mondays[0];
  const currentIdx = extended.indexOf(currentMonday);
  return { mondays, extended, currentMonday, currentIdx };
}

// Walks backward from `idx` through `extended` looking for the first defined value for `name`,
// i.e. carries a participant's last known cumulative day-count forward through blank weeks
// (a blank week just means nothing new was reported, not that progress reset to zero).
function challenge100CarryForward(progress, name, extended, idx) {
  for (let i = idx; i >= 0; i--) {
    const val = (progress[extended[i]] || {})[name];
    if (val !== undefined && val !== null) return val;
  }
  return 0;
}

// Strips a leading serial-number prefix some pasted lists include, e.g. "1. Suresh" / "2)Mahesh" → "Suresh" / "Mahesh"
function stripChallenge100Numbering(name) {
  return name.replace(/^\d+\s*[.)\-]\s*/, '').trim();
}

function challenge100DateLabel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

async function loadChallenge100Tab() {
  const userData = await getUserData();
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  renderChallenge100ReviewPanel();
}

// Toggles between "Upload chat" (Gemini handles the current week's column, so it's locked from
// direct editing) and "Enter manually" (the current week's column becomes a normal editable cell,
// same as past weeks, and the upload controls are hidden since they don't apply).
async function challenge100SetEntryMode(mode) {
  state.challenge100EntryMode = mode;
  document.getElementById('c100-upload-controls')?.classList.toggle('hidden', mode === 'manual');
  document.getElementById('c100-manual-hint')?.classList.toggle('hidden', mode !== 'manual');
  const userData = await getUserData();
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
}

// Populates the single upload-target dropdown above the table. Only ever offers the current
// week's Monday (uploads only make sense for the week that's actually in progress) — not the
// full 19-week list.
function renderChallenge100UploadBar(currentMonday) {
  const sel = document.getElementById('c100-upload-monday');
  if (!sel) return;
  sel.innerHTML = `
    <option value="${currentMonday}">${challenge100DateLabel(currentMonday)} (this week)</option>`;
}

function renderChallenge100Table(participants, progress) {
  const table = document.getElementById('challenge100-table');
  if (!table) return;
  renderChallenge100Summary(participants, progress, state.userDataCache?.challenge100Frozen || []);
  const { mondays, currentMonday } = challenge100WeekContext();
  renderChallenge100UploadBar(currentMonday);
  // Baseline "week 0" column, prepended before the real weekly columns
  const columns = [CHALLENGE100_BASELINE_KEY, ...mondays];

  const headCells = columns.map(m => {
    if (m === CHALLENGE100_BASELINE_KEY) {
      return `<th class="c100-day-col c100-day-col-baseline${m === currentMonday ? ' col-current' : ''}"><div class="c100-day-label">${challenge100DateLabel(m)}</div><div class="c100-day-sublabel">Start</div></th>`;
    }
    return `<th class="c100-day-col${m === currentMonday ? ' col-current' : ''}"><div class="c100-day-label">${challenge100DateLabel(m)}</div></th>`;
  }).join('');

  const thead = `
    <thead>
      <tr>
        <th class="c100-sno-col">S.No</th>
        <th class="c100-name-col">Participant</th>
        ${headCells}
      </tr>
    </thead>`;

  const frozen = state.userDataCache?.challenge100Frozen || [];

  let bodyRows = '';
  participants.forEach((name, i) => {
    const isFrozen = frozen.includes(name);
    const cells = columns.map(m => {
      const val = (progress[m] || {})[name];
      const shown = (val !== undefined && val !== null) ? val : (m === CHALLENGE100_BASELINE_KEY ? 0 : '');
      const locked = (m === currentMonday && state.challenge100EntryMode !== 'manual') || isFrozen;
      const cls = `c100-cell${m === currentMonday ? ' cell-current' : ''}${locked ? ' c100-cell-locked' : ''}`;
      const click = locked ? '' : ` onclick="challenge100EditCell(this,'${encodeURIComponent(name)}','${m}')"`;
      return `<td class="${cls}"${click}>${shown}</td>`;
    }).join('');
    bodyRows += `
      <tr class="c100-row${isFrozen ? ' c100-row-frozen' : ''}">
        <td class="c100-sno-cell">${i + 1}</td>
        <td class="c100-name-cell">
          <span class="c100-name-text" onclick="challenge100EditName(this,${i})" title="Tap to rename">${name}</span>
          ${isFrozen ? `<span class="c100-frozen-tag" onclick="event.stopPropagation();challenge100ToggleFreeze('${encodeURIComponent(name)}')" title="Frozen — tap to unfreeze">❄ Frozen</span>` : ''}
          <button class="btn-habit-del" onclick="event.stopPropagation();deleteChallenge100Participant(${i})" title="Remove participant">✕</button>
        </td>
        ${cells}
      </tr>`;
  });

  if (!participants.length) {
    bodyRows = `<tr><td colspan="${columns.length + 2}" class="empty">No participants yet — add one above</td></tr>`;
  }

  table.innerHTML = thead + `<tbody>${bodyRows}</tbody>`;
}

async function addChallenge100Participant() {
  const input = document.getElementById('new-c100-participant');
  const name  = stripChallenge100Numbering(input.value.trim());
  if (!name) return;
  const userData = await getUserData();
  if (userData.challenge100Participants.some(p => p.toLowerCase() === name.toLowerCase())) {
    showToast('Already added'); return;
  }
  userData.challenge100Participants.push(name);
  await saveUserData({ challenge100Participants: userData.challenge100Participants });
  input.value = '';
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
}

function switchChallenge100AddMode(mode) {
  document.querySelectorAll('.c100-add-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.c100Add === mode));
  document.getElementById('c100-add-single').classList.toggle('hidden', mode !== 'single');
  document.getElementById('c100-add-bulk').classList.toggle('hidden', mode !== 'bulk');
}

// Accepts names separated by newlines and/or commas, e.g. pasted from a WhatsApp group member list
async function addChallenge100ParticipantsBulk() {
  const textarea = document.getElementById('new-c100-participants-bulk');
  const raw = textarea.value;
  const names = raw.split(/[\n,]/).map(n => stripChallenge100Numbering(n.trim())).filter(Boolean);
  if (!names.length) return;

  const userData = await getUserData();
  const existingLower = new Set(userData.challenge100Participants.map(p => p.toLowerCase()));
  const added = [], skipped = [];
  names.forEach(name => {
    const lower = name.toLowerCase();
    if (existingLower.has(lower)) { skipped.push(name); return; }
    existingLower.add(lower);
    userData.challenge100Participants.push(name);
    added.push(name);
  });

  if (added.length) {
    await saveUserData({ challenge100Participants: userData.challenge100Participants });
    renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  }
  textarea.value = '';
  let msg = added.length ? `Added ${added.length} participant${added.length === 1 ? '' : 's'}` : 'No new participants added';
  if (skipped.length) msg += ` — skipped ${skipped.length} duplicate${skipped.length === 1 ? '' : 's'}`;
  showToast(msg);
}

async function deleteChallenge100Participant(index) {
  const userData = await getUserData();
  const name = userData.challenge100Participants[index];
  if (!confirm(`Remove "${name}" from the challenge?`)) return;
  userData.challenge100Participants.splice(index, 1);
  await saveUserData({ challenge100Participants: userData.challenge100Participants });
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
}

// Freezing stops a stagnant participant from being picked up in future chat uploads while
// keeping them (and their history) visible in the table — flip side of the Removal Section's
// per-person freeze button, also reachable by tapping the "❄ Frozen" tag to undo.
async function challenge100ToggleFreeze(encodedName) {
  const name = decodeURIComponent(encodedName);
  const userData = await getUserData();
  const idx = userData.challenge100Frozen.indexOf(name);
  if (idx === -1) userData.challenge100Frozen.push(name);
  else userData.challenge100Frozen.splice(idx, 1);
  await saveUserData({ challenge100Frozen: userData.challenge100Frozen });
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  showToast(idx === -1 ? `Froze ${name}` : `Unfroze ${name}`);
}

// Click-to-edit a participant's name — renames them everywhere (progress history + any
// pending Gemini review rows), since those are keyed by name.
function challenge100EditName(span, index) {
  if (span.querySelector('input')) return;
  const oldName = span.textContent.trim();

  const input = document.createElement('input');
  input.type = 'text';
  input.value = oldName;
  input.className = 'c100-name-edit-input';
  span.textContent = '';
  span.appendChild(input);
  input.focus(); input.select();

  let saved = false;
  async function commit() {
    if (saved) return;
    saved = true;
    const newName = input.value.trim();
    const userData = await getUserData();
    const currentName = userData.challenge100Participants[index];

    if (!newName || newName === currentName) {
      renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
      return;
    }
    if (userData.challenge100Participants.some((n, idx) => idx !== index && n.toLowerCase() === newName.toLowerCase())) {
      showToast(`"${newName}" is already in the list`, 0);
      renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
      return;
    }

    userData.challenge100Participants[index] = newName;
    Object.values(userData.challenge100Progress).forEach(week => {
      if (currentName in week) { week[newName] = week[currentName]; delete week[currentName]; }
    });
    Object.values(userData.challenge100PendingReview).forEach(week => {
      if (currentName in week) { week[newName] = week[currentName]; delete week[currentName]; }
    });

    await saveUserData({
      challenge100Participants:  userData.challenge100Participants,
      challenge100Progress:      userData.challenge100Progress,
      challenge100PendingReview: userData.challenge100PendingReview,
    });
    renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
    renderChallenge100ReviewPanel();
    showToast(`Renamed to "${newName}"`);
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      saved = true;
      getUserData().then(ud => renderChallenge100Table(ud.challenge100Participants, ud.challenge100Progress));
    }
  });
}

// Click-to-edit a cell for manual override (when a participant isn't found in a chat export)
function challenge100EditCell(td, encodedName, mondayDate) {
  if (td.querySelector('input')) return;
  const name   = decodeURIComponent(encodedName);
  const oldVal = td.textContent.trim();

  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0'; input.max = '100'; input.step = '1';
  input.value = oldVal;
  input.className = 'c100-edit-input';
  td.textContent = '';
  td.appendChild(input);
  input.focus(); input.select();

  let saved = false;
  async function commit() {
    if (saved) return;
    saved = true;
    const raw = input.value.trim();
    const userData = await getUserData();
    if (!userData.challenge100Progress[mondayDate]) userData.challenge100Progress[mondayDate] = {};
    if (raw === '') delete userData.challenge100Progress[mondayDate][name];
    else userData.challenge100Progress[mondayDate][name] = Math.max(0, Math.round(parseFloat(raw)));
    if (!Object.keys(userData.challenge100Progress[mondayDate]).length) delete userData.challenge100Progress[mondayDate];
    await saveUserData({ challenge100Progress: userData.challenge100Progress });
    renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      saved = true;
      getUserData().then(ud => renderChallenge100Table(ud.challenge100Participants, ud.challenge100Progress));
    }
  });
}

// ── Weekly summary (Removal / Warning / Dashboard) ───────────────────────────

function challenge100AddDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// Re-reads the saved data, so entries made on another device show up too
async function challenge100Refresh(btn) {
  btn.disabled = true;
  try {
    const userData = await getUserData(true);
    renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
    renderChallenge100ReviewPanel();
    showToast('Refreshed');
  } catch (e) {
    console.error('100 Days refresh failed', e);
    showToast('Could not refresh, try again');
  } finally {
    btn.disabled = false;
  }
}

// The latest week (up to the current one) with an entry, so a week nobody has filled in yet
// doesn't show everyone as having made no progress
function challenge100LastEntryIdx(participants, progress, extended, currentIdx) {
  for (let i = currentIdx; i > 0; i--) {
    const week = progress[extended[i]] || {};
    if (participants.some(p => week[p] !== undefined && week[p] !== null)) return i;
  }
  return currentIdx;
}

// 7 days = green, 5 or 6 = yellow, less = red. Anyone who has reached 100 is done, so green.
function challenge100Status(r) {
  if (r.cur >= 100 || r.diff >= 7) return 'green';
  return r.diff >= 5 ? 'yellow' : 'red';
}

// Computes everything the summary needs from the current table state. Removal and Warning both
// key off "stagnant" cumulative counts — a blank week carries the previous count forward via
// challenge100CarryForward, so two equal counts in a row means nothing new landed in that week,
// not that progress reset to zero. Shared by the on-screen render and the WhatsApp share text so
// the two can never disagree.
function challenge100ComputeSummary(participants, progress, frozen) {
  const { extended, currentIdx: todayIdx } = challenge100WeekContext();
  const currentIdx = challenge100LastEntryIdx(participants, progress, extended, todayIdx);

  const rows = participants.map(name => {
    const cur   = challenge100CarryForward(progress, name, extended, currentIdx);
    const prev1 = currentIdx - 1 >= 0 ? challenge100CarryForward(progress, name, extended, currentIdx - 1) : null;
    const prev2 = currentIdx - 2 >= 0 ? challenge100CarryForward(progress, name, extended, currentIdx - 2) : null;
    const diff  = prev1 !== null ? Math.min(cur - prev1, 7) : cur;
    const matchesLast1 = prev1 !== null && cur === prev1;
    const matchesLast2 = matchesLast1 && prev2 !== null && prev1 === prev2;
    return { name, cur, diff, isFrozen: frozen.includes(name), matchesLast1, matchesLast2 };
  });

  const active  = rows.filter(r => !r.isFrozen);
  const removal = active.filter(r => r.matchesLast2);
  const warning = active.filter(r => r.matchesLast1 && !r.matchesLast2);
  const frozenNames = participants.filter(p => frozen.includes(p));

  const green  = active.filter(r => challenge100Status(r) === 'green').length;
  const yellow = active.filter(r => challenge100Status(r) === 'yellow').length;
  const red    = active.filter(r => challenge100Status(r) === 'red').length;

  const sorted = [...active].sort((a, b) => b.cur - a.cur);
  let rank = 0, lastCount = null;
  const ranked = sorted.map((r, i) => {
    if (r.cur !== lastCount) { rank = i + 1; lastCount = r.cur; }
    return { ...r, rank };
  });

  return {
    weekNum: currentIdx,
    sunday: challenge100AddDays(extended[currentIdx], -1),
    active, removal, warning, frozenNames, green, yellow, red, ranked,
  };
}

function renderChallenge100Summary(participants, progress, frozen) {
  const container = document.getElementById('c100-summary-content');
  if (!container) return;
  document.getElementById('c100-summary-card')?.classList.toggle('hidden', !participants.length);
  const s = challenge100ComputeSummary(participants, progress, frozen);

  // Session 1 — page-level header, shared across all sections below.
  const headerHtml = `
    <div class="c100-summary-header">
      <h3>🏆 Week ${s.weekNum} Summary — 🗓 Till Sunday ${challenge100DateLabel(s.sunday)}</h3>
      <button class="btn-secondary c100-share-btn" onclick="challenge100ShareSummary()">📤 Share to WhatsApp</button>
    </div>`;

  // Phone-shaped card that fits one screenshot: one row per person, highest count first,
  // coloured by how many days they did
  const groupsHtml = `
    <div class="c100-group-list">
      ${s.ranked.map(r => `
        <div class="c100-person c100-person-${challenge100Status(r)}">
          <span class="c100-person-name">${escHtml(r.name)}</span>
          <span class="c100-person-count">${r.cur >= 100 ? '🏆 ' : ''}${r.cur}</span>
          <span class="c100-person-diff">${r.diff >= 0 ? '+' : ''}${r.diff}</span>
        </div>`).join('')}
    </div>`;
  const gridHtml = s.ranked.length ? `
    <div class="c100-board-actions">
      <button class="btn-secondary c100-share-btn" onclick="challenge100ShareImages(this)">🖼 Share as image</button>
    </div>
    <div class="c100-board">
      <div class="c100-board-head">
        <strong>100 Days Challenge · Week ${s.weekNum}</strong>
        <span>Till Sunday ${challenge100DateLabel(s.sunday)}</span>
      </div>
      ${groupsHtml}
    </div>` : '';

  // Session 2 — Removal section: new candidates (freeze) plus already-frozen members (unfreeze).
  // Empty entirely when there's nothing to show in either list.
  const candidatesHtml = s.removal.length ? `
    <div class="c100-summary-list">
      ${s.removal.map(r => `
        <div class="c100-summary-row">
          <span>${r.name}</span>
          <button class="btn-secondary" onclick="challenge100ToggleFreeze('${encodeURIComponent(r.name)}')">❄ Freeze</button>
        </div>`).join('')}
    </div>` : '';

  const frozenAnnounceHtml = s.frozenNames.length ? `
    <p class="c100-summary-note">Let's start the weekly summary with Removal Process</p>
    <div class="c100-summary-list">
      ${s.frozenNames.map(name => `
        <div class="c100-summary-row">
          <span>${name}</span>
          <button class="btn-secondary" onclick="challenge100ToggleFreeze('${encodeURIComponent(name)}')">Unfreeze</button>
        </div>`).join('')}
    </div>` : '';

  const removalHtml = (s.removal.length || s.frozenNames.length) ? `
    <div class="c100-summary-section c100-summary-removal">
      <h4>🚫 Removal Section</h4>
      ${candidatesHtml}
      ${frozenAnnounceHtml}
    </div>` : '';

  // Session 3 — Warning section, unchanged.
  const warningHtml = s.warning.length ? `
    <div class="c100-summary-section c100-summary-warning">
      <h4>⚠⚠⚠ Warning ⚠⚠⚠</h4>
      <p class="hint">These members haven't logged progress this past week. A gentle nudge might help — if next week is also quiet, they'll move to the removal list.</p>
      <div class="c100-summary-names">${s.warning.map(r => r.name).join(', ')}</div>
    </div>` : '';

  // Session 4 — Dashboard: overall status.
  const overviewHtml = `
    <div class="c100-summary-section c100-summary-overview">
      <h4>📊 Overall Status</h4>
      <p class="c100-dash-total">Total active: <strong>${s.active.length}</strong></p>
      <table class="c100-status-table">
        <tbody>
          <tr class="c100-status-row-green"><td>🟢 Green</td><td>${s.green}</td></tr>
          <tr class="c100-status-row-yellow"><td>🟡 Yellow</td><td>${s.yellow}</td></tr>
          <tr class="c100-status-row-red"><td>🔴 Red</td><td>${s.red}</td></tr>
        </tbody>
      </table>
    </div>`;

  // Session 5 — rank table: indicator dot lives inside the diff cell, no separate column.
  // "Days Left" per participant is the overall countdown minus their own cumulative count —
  // how many of the remaining days they still need to close the gap to 100.
  const daysLeftInfo = challenge100DaysLeftBreakdown();
  const overallDaysLeft = daysLeftInfo.total;
  const rankRows = s.ranked.map(r => {
    if (r.cur >= 100) return `
      <tr>
        <td>${r.rank}</td>
        <td>${r.name} 🏆</td>
        <td></td>
        <td></td>
      </tr>`;
    const dot = challenge100Status(r);
    return `
      <tr>
        <td>${r.rank}</td>
        <td>${r.name}</td>
        <td>${r.cur}</td>
        <td><span class="c100-dot c100-dot-${dot}"></span>${r.diff >= 0 ? '+' : ''}${r.diff}</td>
      </tr>`;
  }).join('');

  const rankHtml = `
    <div class="c100-summary-section c100-summary-dashboard">
      <div class="c100-summary-header">
        <h4>📋 Detailed Status</h4>
        <button class="btn-secondary c100-share-btn" onclick="challenge100ShareDetailSummary()">📤 Share to WhatsApp</button>
      </div>
      <div class="table-scroll">
        <table class="c100-rank-table">
          <thead><tr><th>Rank</th><th>Name</th><th>Count</th><th>Δ vs last week</th></tr></thead>
          <tbody>${rankRows || '<tr><td colspan="4" class="empty">No active participants</td></tr>'}</tbody>
        </table>
      </div>
    </div>`;

  // Session 6 — Days Left to Reach 100: how many more count-days each participant still needs.
  // Highlighted red when that's more than the overall days left — they can't get there even if
  // every remaining day counts.
  const daysLeftRows = s.ranked.map(r => {
    const needed = Math.max(0, 100 - r.cur);
    const flagged = needed > overallDaysLeft;
    return `
      <tr class="${flagged ? 'c100-row-daysleft-red' : ''}">
        <td>${r.rank}</td>
        <td>${r.name}</td>
        <td>${needed}</td>
      </tr>`;
  }).join('');

  const daysLeftHtml = `
    <div class="c100-summary-section c100-summary-daysleft">
      <h4>🎯 Days Left to Reach 100 ( ${daysLeftInfo.weekdays} Weekdays + ${daysLeftInfo.sundays} Sundays : ${overallDaysLeft} )</h4>
      <div class="table-scroll">
        <table class="c100-rank-table">
          <thead><tr><th>Rank</th><th>Name</th><th>Days Left</th></tr></thead>
          <tbody>${daysLeftRows || '<tr><td colspan="3" class="empty">No active participants</td></tr>'}</tbody>
        </table>
      </div>
    </div>`;

  container.innerHTML = headerHtml + gridHtml + removalHtml + warningHtml + overviewHtml + rankHtml + daysLeftHtml;
}

// Row colours for the shared images, matching the on-screen card
const C100_IMG_COLORS = {
  green:  { bg: '#0D2E1A', fg: '#4ADE80' },
  yellow: { bg: '#6B5600', fg: '#FDE047' },
  red:    { bg: '#6E1B1B', fg: '#FCA5A5' },
};
const C100_IMG_MAX_ROWS = 25; // more people than this are split over two images

// Draws the status card as PNG images, splitting a long list evenly into two or more
async function challenge100BuildImages(s) {
  // One image for a short list, otherwise two (more only for a very long list)
  const parts = s.ranked.length <= C100_IMG_MAX_ROWS ? 1 : Math.max(2, Math.ceil(s.ranked.length / 35));
  const per   = Math.ceil(s.ranked.length / parts);
  const W = 1080, PAD = 36, ROW = 60, GAP = 6, HEAD = 120, font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const blobs = [];
  for (let p = 0; p < parts; p++) {
    const rows = s.ranked.slice(p * per, (p + 1) * per);
    // The first image starts with the Overall Status counts
    const top = p === 0 ? 100 + 3 * (ROW + GAP) + 24 : 0;
    const c = document.createElement('canvas');
    c.width = W; c.height = HEAD + top + rows.length * (ROW + GAP) + PAD - GAP;
    const g = c.getContext('2d');
    const box = (y, color) => {
      g.fillStyle = color;
      g.beginPath(); g.roundRect ? g.roundRect(PAD, y, W - PAD * 2, ROW, 12) : g.rect(PAD, y, W - PAD * 2, ROW); g.fill();
    };
    g.fillStyle = '#1C2A42'; g.fillRect(0, 0, c.width, c.height);
    g.textBaseline = 'middle';
    g.fillStyle = '#E8EEF8'; g.font = `700 38px ${font}`;
    g.fillText(`100 Days Challenge · Week ${s.weekNum}`, PAD, 52);
    g.fillStyle = '#7A90B0'; g.font = `500 28px ${font}`;
    g.fillText(`Till Sunday ${challenge100DateLabel(s.sunday)}${parts > 1 ? `  ·  ${p + 1} of ${parts}` : ''}`, PAD, 94);
    if (p === 0) {
      g.textAlign = 'left';
      g.fillStyle = '#E8EEF8'; g.font = `700 32px ${font}`;
      g.fillText('📊 Overall Status', PAD, HEAD + 18);
      g.fillStyle = '#7A90B0'; g.font = `500 28px ${font}`;
      g.fillText('Total active: ', PAD, HEAD + 64);
      const lw = g.measureText('Total active: ').width;
      g.fillStyle = '#E8EEF8'; g.font = `700 28px ${font}`;
      g.fillText(String(s.active.length), PAD + lw, HEAD + 64);
      [['green', '🟢 Green', s.green], ['yellow', '🟡 Yellow', s.yellow], ['red', '🔴 Red', s.red]].forEach(([k, label, n], i) => {
        const col = C100_IMG_COLORS[k], y = HEAD + 100 + i * (ROW + GAP), mid = y + ROW / 2;
        box(y, col.bg);
        g.fillStyle = col.fg; g.font = `700 30px ${font}`;
        g.textAlign = 'left';  g.fillText(label, PAD + 22, mid);
        g.textAlign = 'right'; g.fillText(String(n), W - PAD - 22, mid);
      });
    }
    rows.forEach((r, i) => {
      const col = C100_IMG_COLORS[challenge100Status(r)];
      const y = HEAD + top + i * (ROW + GAP);
      box(y, col.bg);
      const mid = y + ROW / 2;
      g.textAlign = 'right';
      g.fillStyle = col.fg; g.font = `700 30px ${font}`;
      g.fillText(`${r.diff >= 0 ? '+' : ''}${r.diff}`, W - PAD - 22, mid);
      g.fillStyle = '#FFFFFF';
      const count = `${r.cur >= 100 ? '🏆 ' : ''}${r.cur}`;
      g.fillText(count, W - PAD - 110, mid);
      // Long names are cut short with … so they never run into the numbers
      g.textAlign = 'left'; g.font = `600 30px ${font}`;
      const maxW = W - PAD * 2 - 44 - 110 - g.measureText(count).width - 20;
      let name = r.name;
      if (g.measureText(name).width > maxW) {
        while (name.length > 1 && g.measureText(name + '…').width > maxW) name = name.slice(0, -1);
        name += '…';
      }
      g.fillText(name, PAD + 22, mid);
    });
    blobs.push(await new Promise(res => c.toBlob(res, 'image/png')));
  }
  return blobs;
}

// Opens the phone's share sheet with the image(s) so they can go straight to WhatsApp.
// Where sharing files isn't possible (most desktops) the images are downloaded instead.
async function challenge100ShareImages(btn) {
  btn.disabled = true;
  try {
    const userData = await getUserData();
    const s = challenge100ComputeSummary(userData.challenge100Participants, userData.challenge100Progress, userData.challenge100Frozen || []);
    const blobs = await challenge100BuildImages(s);
    const files = blobs.map((b, i) => new File([b], `100-days-week-${s.weekNum}${blobs.length > 1 ? `-${i + 1}` : ''}.png`, { type: 'image/png' }));
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') throw e; }
      return;
    }
    files.forEach(f => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    });
    showToast(files.length > 1 ? `Saved ${files.length} images, send them in WhatsApp` : 'Image saved, send it in WhatsApp');
  } catch (e) {
    console.error('100 Days image share failed', e);
    showToast('Could not share the image, try again');
  } finally {
    btn.disabled = false;
  }
}

// Plain-text rendering of the same summary for WhatsApp. WhatsApp text messages ignore HTML, and
// copy-pasting the on-screen table produces uneven spacing because proportional fonts don't align
// columns — wrapping the number blocks in ``` fences forces WhatsApp's monospace font instead, and
// padEnd keeps the labels/columns lined up inside those blocks.
function challenge100BuildShareText(s) {
  const lines = [`🏆 Week ${s.weekNum} Summary — 🗓 Till Sunday ${challenge100DateLabel(s.sunday)}`, ''];

  if (s.warning.length) {
    lines.push('⚠⚠⚠ Warning ⚠⚠⚠', s.warning.map(r => r.name).join(', '), '');
  }

  if (s.removal.length || s.frozenNames.length) {
    lines.push('🚫 Removal Section');
    if (s.removal.length) lines.push(s.removal.map(r => r.name).join(', '));
    if (s.frozenNames.length) lines.push("Let's start the weekly summary with Removal Process", s.frozenNames.join(', '));
    lines.push('');
  }

  lines.push(
    '📊 Overall Status', '',
    `Total active: ${s.active.length}`,
    '```',
    `🟢 ${'Green'.padEnd(8)}: ${s.green}`,
    `🟡 ${'Yellow'.padEnd(8)}: ${s.yellow}`,
    `🔴 ${'Red'.padEnd(8)}: ${s.red}`,
    '```',
  );

  return lines.join('\n');
}

// Shares Warning + Overall Status as plain text — Detailed Status is left out entirely since a
// large roster makes it unreadable as text (and images aren't screenshot-friendly to edit), so
// that section is shared manually via screenshot instead.
async function challenge100ShareSummary() {
  const userData = await getUserData();
  const s = challenge100ComputeSummary(userData.challenge100Participants, userData.challenge100Progress, userData.challenge100Frozen || []);
  const text = challenge100BuildShareText(s);
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

// Separate share for the Detailed Status table — starts at Overall Status rather than repeating
// Warning/Removal, since those are already covered by the main Share to WhatsApp button above.
function challenge100BuildDetailShareText(s) {
  const lines = [`🏆 Week ${s.weekNum} Summary — 🗓 Till Sunday ${challenge100DateLabel(s.sunday)}`, ''];

  lines.push(
    '📊 Overall Status', '',
    `Total active: ${s.active.length}`,
    '```',
    `🟢 ${'Green'.padEnd(8)}: ${s.green}`,
    `🟡 ${'Yellow'.padEnd(8)}: ${s.yellow}`,
    `🔴 ${'Red'.padEnd(8)}: ${s.red}`,
    '```',
    '',
  );

  const daysLeftInfo = challenge100DaysLeftBreakdown();
  const overallDaysLeft = daysLeftInfo.total;
  const nameW = Math.max(4, ...s.ranked.map(r => r.name.length + (r.cur >= 100 ? 3 : 0)));
  lines.push(
    '📋 Detailed Status',
    '```',
    `${'Rk'.padEnd(3)} ${'Name'.padEnd(nameW)} ${'Cnt'.padStart(4)}  Δ`,
    ...s.ranked.map(r => r.cur >= 100
      ? `${String(r.rank).padEnd(3)} ${r.name} 🏆`
      : `${String(r.rank).padEnd(3)} ${r.name.padEnd(nameW)} ${String(r.cur).padStart(4)}  ${r.diff >= 0 ? '+' : ''}${r.diff}`),
    '```',
    '',
  );

  // Days Left to reach 100 for each participant — 🔴 marks anyone who needs more days than are
  // left overall, same rule as the on-screen red highlight.
  lines.push(
    `🎯 Days Left to Reach 100 ( ${daysLeftInfo.weekdays} Weekdays + ${daysLeftInfo.sundays} Sundays : ${overallDaysLeft} )`,
    '```',
    `${'Rk'.padEnd(3)} ${'Name'.padEnd(nameW)} DL`,
    ...s.ranked.map(r => {
      const needed = Math.max(0, 100 - r.cur);
      const flag = needed > overallDaysLeft ? '🔴' : '  ';
      return `${flag}${String(r.rank).padEnd(3)} ${r.name.padEnd(nameW)} ${needed}`;
    }),
    '```',
  );

  return lines.join('\n');
}

async function challenge100ShareDetailSummary() {
  const userData = await getUserData();
  const s = challenge100ComputeSummary(userData.challenge100Participants, userData.challenge100Progress, userData.challenge100Frozen || []);
  const text = challenge100BuildDetailShareText(s);
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

// ── WhatsApp export parsing ──────────────────────────────────────────────────

// Sends the raw chat export + registered participant list to Gemini (same key/pipeline as
// the Diet tab's callGemini) and asks it to find, per participant, the highest "Day N" they
// mentioned anywhere in the export. Real exports use too many inconsistent formats/typos for
// a fixed regex to keep up with, so this replaced the earlier hand-written parser.
async function extractChallenge100DaysViaGemini(text, participants, correctionNotes) {
  const notesBlock = (correctionNotes && correctionNotes.length)
    ? `\nNotes from the admin's past corrections to earlier runs — apply these lessons (most recent last):\n${correctionNotes.slice(-20).map(n => `- ${n}`).join('\n')}\n`
    : '';

  const prompt = `You are analyzing a WhatsApp group chat export (.txt) for a "100 Days Fitness Challenge". Each participant is expected to post daily updates mentioning a day number, but the phrasing varies a lot, e.g.: "Day 1 completed", "Day 1, Day 2, Day 3", "Day 1 to Day 5 completed", "Days 15-18 done", "Day 12 ✅", "Day2 : Slow walking", "Day-1 (1 hour walking)", "Day 2 & 3: workout", or with stray punctuation/typos like "Day -1 -40 - walking" (this means Day 1 — the "-40" is an unrelated number, not a second day). A single message can report multiple days at once (catch-up posts) or just one.

WhatsApp sender names may include a participation-tier suffix like "(Pro)" or "(Pro+)" — match senders to the registered participants below even if spelling/spacing differs slightly (e.g. sender "vignesh R (Pro)" matches participant "Vignesh R"). Be careful: two different senders can share a first name (e.g. "Vignesh M" and "Vignesh R" are different people in this chat) — never merge their day counts.
${notesBlock}
Registered participants:
${participants.map(p => `- ${p}`).join('\n')}

For EACH registered participant above, find the HIGHEST day number they personally mentioned anywhere in the chat export below (across all their messages). If a participant sent no messages, or none of their messages mention a day number, use null for them.

Return ONLY a JSON object with EXACTLY these participant names as keys (verbatim, same spelling/casing as listed above), each mapped to a number or null. No markdown, no explanation, no extra keys.

Chat export:
"""
${text}
"""`;

  const raw = await callGemini(prompt);
  const cleaned = raw.replace(/```json\s*/gi, '').replace(/```\s*/gi, '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) { try { return JSON.parse(objMatch[0]); } catch {} }
  throw new Error('Gemini returned an unparseable response: ' + cleaned.slice(0, 200));
}

// Pasted chat → fills the week's column directly (no review step). Only empty cells are filled:
// a participant who already has a value for that week is left alone, and anyone Gemini finds
// no day number for stays blank.
async function challenge100FillFromPaste() {
  const ta   = document.getElementById('c100-chat-paste');
  const text = ta.value.trim();
  const mondayDate = document.getElementById('c100-upload-monday')?.value;
  if (!text) { showToast('Paste the chat first'); return; }
  if (!mondayDate) return;

  await loadDietSettings();
  if (!state.dietSettings?.geminiApiKey) {
    showToast('Set your Gemini API key in Settings → Diet Settings first', 0);
    return;
  }

  const userData = await getUserData();
  // Frozen participants are excluded entirely — no new entries should ever land for them again.
  const participants = userData.challenge100Participants.filter(n => !userData.challenge100Frozen.includes(n));
  if (!participants.length) { showToast('Add participants first', 0); return; }
  const isFilled = name => {
    const v = (userData.challenge100Progress[mondayDate] || {})[name];
    return v !== undefined && v !== null;
  };
  const toFill = participants.filter(n => !isFilled(n));
  if (!toFill.length) { showToast(`Everyone already has a value for ${challenge100DateLabel(mondayDate)} — nothing to fill`); return; }

  const btn = document.getElementById('c100-paste-btn');
  const btnOriginalText = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Gemini is analyzing...'; }

  try {
    const dayByName = await extractChallenge100DaysViaGemini(text, toFill, userData.challenge100CorrectionNotes);
    const week = userData.challenge100Progress[mondayDate] || {};
    let filled = 0;
    toFill.forEach(name => {
      const day = parseInt(dayByName[name], 10);
      if (isNaN(day) || day < 0) return;
      week[name] = day;
      filled++;
    });
    if (filled) {
      userData.challenge100Progress[mondayDate] = week;
      await saveUserData({ challenge100Progress: userData.challenge100Progress });
      renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
    }
    ta.value = '';
    const kept = participants.length - toFill.length;
    showToast(`Filled ${filled} · already filled ${kept} · not in chat ${toFill.length - filled}`, 6000);
  } catch (e) {
    console.error('100 Days Challenge paste fill failed', e);
    showToast('Fill failed: ' + e.message, 0);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = btnOriginalText; }
  }
}

// ── Review / approve Gemini results (left over from the old file upload) ─────

function challenge100ReviewKey(mondayDate, encodedName) {
  return `${mondayDate}__${encodedName}`;
}

function renderChallenge100ReviewPanel() {
  getUserData().then(userData => {
    const card = document.getElementById('c100-review-card');
    const list = document.getElementById('c100-review-list');
    if (!card || !list) return;
    const pending = userData.challenge100PendingReview || {};
    const mondaysWithPending = Object.keys(pending).filter(m => Object.keys(pending[m] || {}).length);

    if (!mondaysWithPending.length) {
      card.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    card.classList.remove('hidden');
    list.innerHTML = mondaysWithPending.map(monday => {
      const label = challenge100DateLabel(monday);
      const rows = Object.entries(pending[monday]).map(([name, day]) => {
        const encName = encodeURIComponent(name);
        const key = challenge100ReviewKey(monday, encName);
        const shown = (day === null || day === undefined) ? '<span class="c100-review-notfound">Not found</span>' : day;
        return `
          <div class="c100-review-row">
            <span class="c100-review-name">${name}</span>
            <span class="c100-review-day">${shown}</span>
            <div class="c100-review-actions">
              <button class="btn-secondary" ${day === null || day === undefined ? 'disabled' : ''} onclick="challenge100ApproveReview('${monday}','${encName}')">✓ Approve</button>
              <button class="btn-secondary" onclick="challenge100ToggleReviewEdit('${key}')">✎ Edit</button>
            </div>
            <div class="c100-review-edit hidden" id="c100-review-edit-${key}">
              <input type="number" min="0" max="150" id="c100-review-input-${key}" value="${(day === null || day === undefined) ? '' : day}" placeholder="Day #">
              <input type="text" id="c100-review-reason-${key}" placeholder="Edit reason (optional) — helps tune future parsing">
              <button class="btn-secondary" onclick="challenge100SaveReviewEdit('${monday}','${encName}')">Save &amp; Approve</button>
            </div>
          </div>`;
      }).join('');
      return `<div class="c100-review-week"><div class="c100-review-week-label">${label}</div>${rows}</div>`;
    }).join('');
  });
}

function challenge100ToggleReviewEdit(key) {
  document.getElementById(`c100-review-edit-${key}`)?.classList.toggle('hidden');
}

async function challenge100RemoveFromPending(userData, monday, name) {
  if (!userData.challenge100PendingReview[monday]) return;
  delete userData.challenge100PendingReview[monday][name];
  if (!Object.keys(userData.challenge100PendingReview[monday]).length) delete userData.challenge100PendingReview[monday];
}

async function challenge100ApproveReview(monday, encName) {
  const name = decodeURIComponent(encName);
  const userData = await getUserData();
  const day = userData.challenge100PendingReview?.[monday]?.[name];
  if (day === null || day === undefined) { showToast('Nothing to approve — use Edit to set a value'); return; }

  if (!userData.challenge100Progress[monday]) userData.challenge100Progress[monday] = {};
  userData.challenge100Progress[monday][name] = day;
  await challenge100RemoveFromPending(userData, monday, name);

  await saveUserData({ challenge100Progress: userData.challenge100Progress, challenge100PendingReview: userData.challenge100PendingReview });
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  renderChallenge100ReviewPanel();
  showToast(`Approved ${name}: Day ${day}`);
}

async function challenge100SaveReviewEdit(monday, encName) {
  const name = decodeURIComponent(encName);
  const key = challenge100ReviewKey(monday, encName);
  const input  = document.getElementById(`c100-review-input-${key}`);
  const reasonInput = document.getElementById(`c100-review-reason-${key}`);
  const newDay = parseInt(input.value, 10);
  if (isNaN(newDay) || newDay < 0) { showToast('Enter a valid day number'); return; }
  const reason = reasonInput.value.trim();

  const userData = await getUserData();
  if (!userData.challenge100Progress[monday]) userData.challenge100Progress[monday] = {};
  userData.challenge100Progress[monday][name] = newDay;
  await challenge100RemoveFromPending(userData, monday, name);

  const patch = { challenge100Progress: userData.challenge100Progress, challenge100PendingReview: userData.challenge100PendingReview };
  if (reason) {
    userData.challenge100CorrectionNotes.push(reason);
    if (userData.challenge100CorrectionNotes.length > 30) userData.challenge100CorrectionNotes = userData.challenge100CorrectionNotes.slice(-30);
    patch.challenge100CorrectionNotes = userData.challenge100CorrectionNotes;
  }

  await saveUserData(patch);
  renderChallenge100Table(userData.challenge100Participants, userData.challenge100Progress);
  renderChallenge100ReviewPanel();
  showToast(`Saved ${name}: Day ${newDay}`);
}

// ══════════════════════════════════════════════════════════════════════════
//  SETTINGS TAB
// ══════════════════════════════════════════════════════════════════════════

async function loadSettingsTab() {
  applySettingsVisibility();
  const role = state.userRole;
  if (!role || role === 'both' || isAdmin()) {
    const data = await getMonthData(state.settingsMonth);
    state.settingsMetadata = data.categories.map(c => ({ ...c }));
    if (!state.settingsMetadata.length) {
      const allData    = await getAllMonths();
      const prevMonths = Object.keys(allData).filter(m => m < state.settingsMonth).sort().reverse();
      if (prevMonths.length && allData[prevMonths[0]].categories?.length) {
        state.settingsMetadata = allData[prevMonths[0]].categories.map(c => ({ ...c }));
        showToast("Showing previous month's targets — save to apply.");
      }
    }
    renderSettingsTable();
    await loadSettingsMonthTable();
    setSaveState('settings-save-btn', false);
  }
  await populateDietSettingsFields();
  await populatePendingFlags();
}

async function populatePendingFlags() {
  const ud = await getUserData();
  const cEl  = document.getElementById('pending-calorie-deficit');
  const cNEl = document.getElementById('pending-calorie-deficit-note');
  const wEl  = document.getElementById('pending-walking');
  const wNEl = document.getElementById('pending-walking-note');
  if (cEl)  cEl.checked  = !!ud.pendingCalorieDeficit;
  if (cNEl) cNEl.value   = ud.pendingCalorieDeficitNote || '';
  if (wEl)  wEl.checked  = !!ud.pendingWalking;
  if (wNEl) wNEl.value   = ud.pendingWalkingNote || '';
}

async function savePendingFlags() {
  const calorieDeficit     = document.getElementById('pending-calorie-deficit').checked;
  const calorieDeficitNote = document.getElementById('pending-calorie-deficit-note').value.trim();
  const walking            = document.getElementById('pending-walking').checked;
  const walkingNote        = document.getElementById('pending-walking-note').value.trim();
  await saveUserData({
    pendingCalorieDeficit:     calorieDeficit,
    pendingCalorieDeficitNote: calorieDeficitNote,
    pendingWalking:            walking,
    pendingWalkingNote:        walkingNote,
  });
  showToast('Saved');
}

function applySettingsVisibility() {
  const role = state.userRole;
  const dietOnly = role === 'diet';
  const tsOnly   = role === 'timesheet';
  document.querySelectorAll('.settings-ts-only').forEach(el => {
    el.style.display = tsOnly || !role || role === 'both' || isAdmin() ? '' : 'none';
  });
  document.querySelectorAll('.settings-diet-only').forEach(el => {
    el.style.display = dietOnly || !role || role === 'both' || isAdmin() ? '' : 'none';
  });
}

// Toggle a save button between gray (clean) and blue (unsaved changes)
function setSaveState(btnId, dirty) {
  const btn = document.getElementById(btnId);
  if (btn) btn.classList.toggle('is-clean', !dirty);
}

function renderSettingsTable() {
  const tbody = document.getElementById('settings-tbody');
  const meta  = state.settingsMetadata;
  // Suggest existing types so grouping stays consistent
  const types = [...new Set(meta.map(c => (c.type || '').trim()).filter(Boolean))].sort();
  document.getElementById('category-type-list').innerHTML =
    types.map(t => `<option value="${escHtml(t)}"></option>`).join('');
  if (!meta.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty">No categories yet — add one below.</td></tr>';
    return;
  }
  tbody.innerHTML = meta.map((c, i) => `
    <tr>
      <td><input class="inline-input" type="text" value="${c.category}"
           oninput="state.settingsMetadata[${i}].category = this.value; setSaveState('settings-save-btn', true)"></td>
      <td><input class="inline-input" type="text" value="${escHtml(c.type || '')}" list="category-type-list" placeholder="—"
           oninput="state.settingsMetadata[${i}].type = this.value.trim(); setSaveState('settings-save-btn', true)"></td>
      <td><input class="inline-input sm" type="number" value="${c.daily_target}" step="0.25" min="0"
           oninput="state.settingsMetadata[${i}].daily_target = parseFloat(this.value)||0; setSaveState('settings-save-btn', true)"></td>
      <td><button class="btn-danger" onclick="removeSettingsCategory(${i})">✕</button></td>
    </tr>
  `).join('');
}

function addCategory() {
  const nameEl   = document.getElementById('new-category');
  const targetEl = document.getElementById('new-target');
  const name     = nameEl.value.trim();
  const target   = parseFloat(targetEl.value);
  if (!name)                                                { showToast('Enter a category name');   return; }
  if (isNaN(target) || target < 0)                         { showToast('Enter valid target hours'); return; }
  if (state.settingsMetadata.some(c => c.category===name)) { showToast('Category already exists'); return; }
  const typeEl = document.getElementById('new-type');
  const type   = typeEl.value.trim();
  state.settingsMetadata.push(type ? { category: name, type, daily_target: target } : { category: name, daily_target: target });
  nameEl.value = ''; targetEl.value = ''; typeEl.value = '';
  renderSettingsTable();
  setSaveState('settings-save-btn', true);
}

function removeSettingsCategory(i) {
  state.settingsMetadata.splice(i, 1);
  renderSettingsTable();
  setSaveState('settings-save-btn', true);
}

async function saveSettings() {
  const month = state.settingsMonth;
  const data  = await getMonthData(month);
  data.categories = state.settingsMetadata.filter(c => c.category.trim());
  await saveMonthData(month, data);
  showToast('Settings saved');
  setSaveState('settings-save-btn', false);
  await loadSettingsMonthTable();
  if (state.mainMonth === month) await loadMainTab();
}

async function copyFromPrevMonth() {
  const [y, m] = state.settingsMonth.split('-').map(Number);
  const prev   = new Date(y, m - 2, 1);
  const prevMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  const data   = await getMonthData(prevMonth);
  if (!data.categories?.length) { showToast(`No data for ${formatMonth(prevMonth)}`); return; }
  state.settingsMetadata = data.categories.map(c => ({ ...c }));
  renderSettingsTable();
  setSaveState('settings-save-btn', true);
  showToast(`Copied from ${formatMonth(prevMonth)}`);
}

async function loadSettingsMonthTable() {
  const allData = await getAllMonths();
  const months  = Object.keys(allData).sort();
  const thead   = document.getElementById('settings-month-thead');
  const tbody   = document.getElementById('settings-month-tbody');

  if (!months.length) {
    thead.innerHTML = '';
    tbody.innerHTML = '<tr><td class="empty">Save settings for a month to see history here.</td></tr>';
    return;
  }

  const allCats  = [...new Set(months.flatMap(m => (allData[m].categories || []).map(c => c.category)))].sort();
  const curMonth = currentMonth();

  thead.innerHTML = `
    <tr>
      <th>Category</th>
      ${months.map(m => `<th${m === curMonth ? ' class="col-current"' : ''}>${formatMonthShort(m)} ${m.split('-')[0]}</th>`).join('')}
    </tr>
  `;

  tbody.innerHTML = '';
  allCats.forEach(cat => {
    const cells = months.map(m => {
      const catData = (allData[m].categories || []).find(c => c.category === cat);
      return `<td${m === curMonth ? ' class="col-current"' : ''}>${catData !== undefined ? catData.daily_target + ' hrs' : '<span class="neutral">—</span>'}</td>`;
    });
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><strong>${cat}</strong></td>${cells.join('')}`;
    tbody.appendChild(tr);
  });
}

document.getElementById('settings-month').addEventListener('change', async function () {
  state.settingsMonth = this.value;
  await loadSettingsTab();
});

// ── Data cleanup: find/remove entries under categories no longer in the list ──
async function scanOrphans() {
  const box = document.getElementById('orphan-results');
  box.innerHTML = '<span class="empty-inline">Scanning…</span>';
  const all = await getAllMonths();
  const orphans = [];
  Object.entries(all).forEach(([month, d]) => {
    const cats = new Set((d.categories || []).map(c => c.category));
    cats.add(FITNESS_CAT); // Fitness total is a valid synced key
    const sums = {};
    Object.values(d.entries || {}).forEach(dayE => {
      Object.entries(dayE).forEach(([k, v]) => {
        if (!cats.has(k)) sums[k] = Math.round(((sums[k] || 0) + (v || 0)) * 100) / 100;
      });
    });
    Object.entries(sums).forEach(([cat, hrs]) => orphans.push({ month, cat, hrs }));
  });

  if (!orphans.length) {
    box.innerHTML = '<span class="empty-inline" style="color:#4ade80">✓ No orphan entries found — everything is tidy.</span>';
    return;
  }
  orphans.sort((a, b) => a.month.localeCompare(b.month) || a.cat.localeCompare(b.cat));
  box.innerHTML = orphans.map(o => `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
      <span style="font-size:13px"><strong>${formatMonth(o.month)}</strong> · ${o.cat} · <span style="color:var(--amber)">${o.hrs} hrs</span></span>
      <button class="btn-danger" onclick="deleteOrphan('${o.month}','${encodeURIComponent(o.cat)}')">Delete</button>
    </div>
  `).join('');
}

// Normalise category names + entry keys across ALL months, merging look-alike duplicates
// (collapses internal/edge spaces, unifies dash characters, ignores case) — globally consistent
const _catClean = s => (s || '').replace(/[​-‍﻿]/g, '').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
const _catCanon = s => _catClean(s).toLowerCase();
// Yearly view: look-alike names share one column, and "Fitness" (renamed to "Fitness & Body"
// in Oct 2026) counts as the same category.
const _yearCanon = s => /fitness/i.test(s) ? 'fitness' : _catCanon(s);
function yearlyCategories(allData, months) {
  const disp = new Map();
  months.forEach(m => (allData[m].categories || []).forEach(c => {
    const k = _yearCanon(c.category);
    if (k && !disp.has(k)) disp.set(k, k === 'fitness' ? 'Fitness & Body' : _catClean(c.category));
  }));
  return [...disp.values()];
}

async function normalizeCategories() {
  if (!confirm('Merge duplicate / look-alike category names (extra spaces, dash style, casing) across ALL months? Your daily backups keep the old data.')) return;
  const all = await getAllMonths();
  const months = Object.keys(all).sort();

  // Build ONE canonical display name per category (first occurrence across months wins)
  const display = new Map(); // canon -> display name
  months.forEach(m => (all[m].categories || []).forEach(c => {
    const k = _catCanon(c.category);
    if (k && !display.has(k)) display.set(k, _catClean(c.category));
  }));
  months.forEach(m => Object.values(all[m].entries || {}).forEach(day => Object.keys(day).forEach(k => {
    const ck = _catCanon(k);
    if (ck && !display.has(ck)) display.set(ck, _catClean(k));
  })));

  let changed = 0;
  for (const m of months) {
    const d = all[m];
    let touched = false;

    // 1. Category list — dedupe by canonical key, use the global display name
    if (Array.isArray(d.categories)) {
      const seen = new Set();
      const newCats = [];
      d.categories.forEach(c => {
        const k = _catCanon(c.category);
        if (!k || seen.has(k)) return;
        seen.add(k);
        newCats.push({ category: display.get(k), daily_target: c.daily_target });
      });
      if (JSON.stringify(newCats) !== JSON.stringify(d.categories)) { d.categories = newCats; touched = true; }
    }

    // 2. Entry keys — remap to canonical display name + merge hours
    if (d.entries) {
      Object.keys(d.entries).forEach(date => {
        const day = d.entries[date];
        const merged = {};
        let dayChanged = false;
        Object.entries(day).forEach(([k, v]) => {
          const name = display.get(_catCanon(k)) || _catClean(k);
          if (name !== k) dayChanged = true;
          merged[name] = Math.round(((merged[name] || 0) + (v || 0)) * 100) / 100;
        });
        if (dayChanged) { d.entries[date] = merged; touched = true; }
      });
    }

    if (touched) { await saveMonthData(m, d); changed++; }
  }
  showToast(changed ? `Cleaned ${changed} month(s)` : 'Nothing to clean');
  if (state.mainMonth) await loadMainTab();
  await scanOrphans();
}

async function deleteOrphan(month, encCat) {
  const cat = decodeURIComponent(encCat);
  if (!confirm(`Delete all "${cat}" entries in ${formatMonth(month)}? This cannot be undone.`)) return;
  const d = await getMonthData(month);
  Object.keys(d.entries || {}).forEach(date => {
    if (d.entries[date][cat] !== undefined) {
      delete d.entries[date][cat];
      if (!Object.keys(d.entries[date]).length) delete d.entries[date];
    }
  });
  await saveMonthData(month, d);
  showToast(`Removed "${cat}"`);
  if (month === state.mainMonth) await loadMonthlySummary(d);
  await scanOrphans();
}

// ══════════════════════════════════════════════════════════════════════════
//  EXCEL DOWNLOAD
// ══════════════════════════════════════════════════════════════════════════

async function downloadExcel() {
  showToast('Preparing Excel...');
  try {
    const [allData, userData] = await Promise.all([getAllMonths(), getUserData()]);
    const wb = new ExcelJS.Workbook();

    // ── Colours & borders ──────────────────────────────────────────────────
    const BORDER = { top:{style:'thin',color:{argb:'FFB0B0B0'}}, left:{style:'thin',color:{argb:'FFB0B0B0'}}, bottom:{style:'thin',color:{argb:'FFB0B0B0'}}, right:{style:'thin',color:{argb:'FFB0B0B0'}} };
    const BLUE_FILL  = { type:'pattern', pattern:'solid', fgColor:{argb:'FF2E75B6'} };
    const BLUE_FONT  = { bold:true, color:{argb:'FFFFFFFF'}, size:11 };
    const LTBLUE_FILL = { type:'pattern', pattern:'solid', fgColor:{argb:'FFDAE3F3'} };
    const BOLD_FONT  = { bold:true, size:11 };
    const GRAY_FILL  = { type:'pattern', pattern:'solid', fgColor:{argb:'FFF2F2F2'} };
    const GREEN_FILL = { type:'pattern', pattern:'solid', fgColor:{argb:'FF548235'} };
    const GREEN_FONT = { bold:true, color:{argb:'FFFFFFFF'}, size:11 };
    const LTGREEN_FILL = { type:'pattern', pattern:'solid', fgColor:{argb:'FFE2EFDA'} };
    const LTGREEN_FONT = { bold:true, size:11 };

    function styleRow(row, numCols, fill, font) {
      row.height = 18;
      for (let c = 1; c <= numCols; c++) {
        const cell = row.getCell(c);
        if (fill) cell.fill = fill;
        if (font) cell.font = font;
        cell.border = BORDER;
        cell.alignment = { vertical:'middle' };
      }
    }

    function borderRow(row, numCols) {
      for (let c = 1; c <= numCols; c++) row.getCell(c).border = BORDER;
    }

    function sanitizeName(n) {
      return String(n||'').replace(/[:\\/*?\[\]]/g,' ').trim().slice(0,28)||'Sheet';
    }

    // ── 1. Monthly Summary ─────────────────────────────────────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const ws = wb.addWorksheet('Monthly Summary');
      ws.getColumn(1).width = 30; ws.getColumn(2).width = 16;
      ws.getColumn(3).width = 14; ws.getColumn(4).width = 14; ws.getColumn(5).width = 14;

      const hRow = ws.addRow(['Category','Completed (hrs)','Target (hrs)','Adjust (hrs)','Pending (hrs)']);
      styleRow(hRow, 5, BLUE_FILL, BLUE_FONT);

      const [y, m] = month.split('-').map(Number);
      const leavesSet = new Set(data.leaves || []);
      const todayDate = new Date();
      const endDay = (y === todayDate.getFullYear() && m === todayDate.getMonth()+1) ? todayDate.getDate() : daysInMonth(y,m);
      let workingDays = 0;
      for (let d=1; d<=endDay; d++) {
        const dt = new Date(y,m-1,d);
        const ds = `${month}-${String(d).padStart(2,'0')}`;
        if (dt.getDay()!==0 && dt.getDay()!==6 && !leavesSet.has(ds)) workingDays++;
      }
      const entries = data.entries || {};
      const adjustments = data.adjustments || {};
      let totalCompleted=0, totalTarget=0, totalPending=0;
      (data.categories||[]).forEach(c => {
        let completed=0;
        Object.values(entries).forEach(dayE => { completed += dayE[c.category]||0; });
        completed = Math.round(completed*100)/100;
        const target = Math.round(c.daily_target * workingDays * 100)/100;
        const adjustment = Math.round((adjustments[c.category]||0)*100)/100;
        const pending = Math.round((target - completed + adjustment)*100)/100;
        const row = ws.addRow([c.category, completed, target, adjustment||0, pending]);
        borderRow(row, 5);
        totalCompleted+=completed; totalTarget+=target; totalPending+=pending;
      });
      ws.addRow([]);
      const tRow = ws.addRow(['Totals', Math.round(totalCompleted*100)/100, Math.round(totalTarget*100)/100, '', Math.round(totalPending*100)/100]);
      styleRow(tRow, 5, LTBLUE_FILL, BOLD_FONT);

      const wastedEntries = data.wastedEntries||{};
      let wastedTotal=0; Object.values(wastedEntries).forEach(arr=>arr.forEach(e=>{wastedTotal+=e.hours||0;}));
      wastedTotal = Math.round(wastedTotal*100)/100;
      const productive = Math.round(Object.values(entries).flatMap(Object.values).reduce((a,b)=>a+b,0)*100)/100;
      const ebd = data.fitnessBreakdown || {};
      const gymDays = Object.values(ebd).filter(d => (d.fitGYM||0) > 0).length;
      const mmaDays = Object.values(ebd).filter(isMmaDay).length;
      const sleepTotal = Math.round(Object.values(data.sleep||{}).reduce((s,h)=>s+(h||0),0)*100)/100;
      ws.addRow([]);
      const wasteNoteExport = data.wasteNote || '';
      const notesExport = data.notes || '';
      [['Working days', workingDays],['Productive (hrs)', productive],['Social + Unwanted (hrs)', wastedTotal],['GYM days', gymDays],['MMA days', mmaDays],['Sleep (hrs)', sleepTotal],['Waste note', wasteNoteExport],['Notes', notesExport]].forEach(r => {
        const row = ws.addRow(r);
        row.getCell(1).font = BOLD_FONT;
        row.getCell(1).fill = GRAY_FILL;
        row.getCell(2).fill = GRAY_FILL;
        borderRow(row, 2);
      });
    } catch(e) { console.error('Monthly summary failed', e); }

    // ── 2. Monthly Entries ─────────────────────────────────────────────────
    try {
      const month = state.monthlyMonth;
      const data = await getMonthData(month);
      const cats = (data.categories||[]).map(c=>c.category);
      const [y,m] = month.split('-').map(Number);
      const total = daysInMonth(y,m);
      const ws = wb.addWorksheet('E - Monthly Entries');
      ws.getColumn(1).width = 14; ws.getColumn(2).width = 8;
      cats.forEach((_,i) => { ws.getColumn(3+i).width = 12; });
      ws.getColumn(3+cats.length).width = 10;
      ws.getColumn(4+cats.length).width = 12;

      const hRow = ws.addRow(['Date','Day',...cats,'Total','Status']);
      styleRow(hRow, 2+cats.length+2, BLUE_FILL, BLUE_FONT);

      const dayNames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
      const entries = data.entries||{};
      const leavesSet = new Set(data.leaves||[]);
      const today = todayStr();
      for (let d=1; d<=total; d++) {
        const dt = new Date(y,m-1,d);
        const dateStr = `${month}-${String(d).padStart(2,'0')}`;
        const dayEntries = entries[dateStr]||{};
        let dayTotal=0;
        const catVals = cats.map(cat=>{ const hrs=dayEntries[cat]||0; dayTotal+=hrs; return hrs||''; });
        dayTotal = Math.round(dayTotal*100)/100;
        let status='';
        if (dateStr>today) status='Future';
        else if (leavesSet.has(dateStr)) status='Leave';
        else if (dayTotal>0) status='Done';
        else if (dt.getDay()===0||dt.getDay()===6) status='Weekend';
        else status='No entry';
        const row = ws.addRow([dateStr, dayNames[dt.getDay()], ...catVals, dayTotal||'', status]);
        borderRow(row, 2+cats.length+2);
        if (dt.getDay()===0||dt.getDay()===6) row.eachCell(cell=>{ cell.fill=GRAY_FILL; });
      }
    } catch(e) { console.error('Monthly entries failed', e); }

    // ── 3. Yearly ──────────────────────────────────────────────────────────
    try {
      const year = state.yearlyYear;
      const months = Object.keys(allData).filter(mo=>mo.startsWith(`${year}-`)).sort();
      if (months.length) {
        const allCats = yearlyCategories(allData, months);
        const ws = wb.addWorksheet(`Yearly ${year}`);
        ws.getColumn(1).width = 18; ws.getColumn(2).width = 14;
        allCats.forEach((_,i)=>{ ws.getColumn(3+i).width = 14; });
        ws.getColumn(3+allCats.length).width = 12;
        ws.getColumn(4+allCats.length).width = 10;
        ws.getColumn(5+allCats.length).width = 12;
        ws.getColumn(6+allCats.length).width = 12;
        ws.getColumn(7+allCats.length).width = 36;

        const hRow = ws.addRow(['Month','Working Days',...allCats,'Total Done','Social + Unwanted','GYM Days','MMA Days','Sleep','Comments']);
        styleRow(hRow, 2+allCats.length+6, BLUE_FILL, BLUE_FONT);
        const today = todayStr();
        months.forEach(month => {
          const mData = allData[month];
          const [y,mo] = month.split('-').map(Number);
          const leavesSet = new Set(mData.leaves||[]);
          const isCur = month===today.slice(0,7);
          const endDay = isCur ? new Date().getDate() : daysInMonth(y,mo);
          let workingDays=0;
          for (let d=1;d<=endDay;d++){const dt=new Date(y,mo-1,d);const ds=`${month}-${String(d).padStart(2,'0')}`;if(dt.getDay()!==0&&dt.getDay()!==6&&!leavesSet.has(ds))workingDays++;}
          const catMap = Object.fromEntries((mData.categories||[]).map(c=>[c.category,c.daily_target]));
          const ents = mData.entries||{};
          let mDone=0;
          const catCells = allCats.map(cat=>{
            const ck=_yearCanon(cat); let done=0; Object.values(ents).forEach(dayE=>{Object.entries(dayE).forEach(([k,v])=>{if(_yearCanon(k)===ck)done+=v||0;});}); done=Math.round(done*100)/100; mDone+=done;
            return done||'';
          });
          let mWasted=0; Object.values(mData.wastedEntries||{}).forEach(arr=>arr.forEach(e=>{mWasted+=e.hours||0;})); mWasted=Math.round(mWasted*100)/100;
          const mbd2 = mData.fitnessBreakdown||{};
          const mGym = Object.values(mbd2).filter(d=>(d.fitGYM||0)>0).length;
          const mMma = Object.values(mbd2).filter(isMmaDay).length;
          const mSleep = Math.round(Object.values(mData.sleep||{}).reduce((s,h)=>s+(h||0),0)*100)/100;
          const comment = mData.yearlyComment||'';
          const row = ws.addRow([formatMonth(month), workingDays, ...catCells, Math.round(mDone*100)/100||'', mWasted||'', mGym||'', mMma||'', mSleep||'', comment]);
          borderRow(row, 2+allCats.length+6);
        });
      }
    } catch(e) { console.error('Yearly failed', e); }

    // ── 4. Journal ─────────────────────────────────────────────────────────
    try {
      const fmEntries = (userData.fmLog||[]).slice().sort((a,b)=>a.date.localeCompare(b.date));
      if (fmEntries.length) {
        const ws = wb.addWorksheet('E - Journal');
        ws.getColumn(1).width=14; ws.getColumn(2).width=20; ws.getColumn(3).width=42; ws.getColumn(4).width=42;
        const hRow = ws.addRow(['Date','Category','Title','Notes']);
        styleRow(hRow, 4, BLUE_FILL, BLUE_FONT);
        fmEntries.forEach(e => {
          const row = ws.addRow([e.date, e.type, e.name, e.notes||'']);
          borderRow(row, 4);
        });
      }
    } catch(e) { console.error('Journal failed', e); }

    // ── 5. Categories ──────────────────────────────────────────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const cats = data.categories || [];
      if (cats.length) {
        const ws = wb.addWorksheet('E - Categories');
        ws.getColumn(1).width = 30; ws.getColumn(2).width = 20;
        const hRow = ws.addRow(['Category', 'Daily Target (hrs)']);
        styleRow(hRow, 2, BLUE_FILL, BLUE_FONT);
        cats.forEach(c => { const row = ws.addRow([c.category, c.daily_target]); borderRow(row, 2); });
      }
    } catch(e) { console.error('Categories failed', e); }

    // ── 6. Leaves ──────────────────────────────────────────────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const leaves = (data.leaves || []).slice().sort();
      if (leaves.length) {
        const ws = wb.addWorksheet('E - Leaves');
        ws.getColumn(1).width = 16;
        const hRow = ws.addRow(['Leave Date']);
        styleRow(hRow, 1, BLUE_FILL, BLUE_FONT);
        leaves.forEach(d => { const row = ws.addRow([d]); borderRow(row, 1); });
      }
    } catch(e) { console.error('Leaves failed', e); }

    // ── 7. Social Media & Unwanted (breakdown by category) ──────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const dates = new Set([
        ...Object.keys(data.wastedBreakdown || {}),
        ...Object.keys(data.wastedEntries || {})
      ]);
      const rows = [];
      [...dates].sort().forEach(date => {
        const bd = getWastedBreakdown(data, date);
        const vals = WASTED_SUBS.map(w => bd[w] || '');
        if (WASTED_SUBS.some(w => (bd[w] || 0) > 0)) rows.push([date, ...vals]);
      });
      if (rows.length) {
        const ws = wb.addWorksheet('E - Wasted Time');
        ws.getColumn(1).width = 14;
        WASTED_SUBS.forEach((_, i) => { ws.getColumn(2 + i).width = 12; });
        const hRow = ws.addRow(['Date', ...WASTED_SUBS]);
        styleRow(hRow, 1 + WASTED_SUBS.length, BLUE_FILL, BLUE_FONT);
        rows.forEach(r => { const row = ws.addRow(r); borderRow(row, 1 + WASTED_SUBS.length); });
      }
    } catch(e) { console.error('Wasted Time failed', e); }

    // ── 7b. Sleep ───────────────────────────────────────────────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const sleep = data.sleep || {};
      const dates = Object.keys(sleep).filter(d => (sleep[d] || 0) > 0).sort();
      if (dates.length) {
        const ws = wb.addWorksheet('E - Sleep');
        ws.getColumn(1).width = 14; ws.getColumn(2).width = 12;
        const hRow = ws.addRow(['Date', 'Hours']);
        styleRow(hRow, 2, BLUE_FILL, BLUE_FONT);
        dates.forEach(d => { const row = ws.addRow([d, sleep[d]]); borderRow(row, 2); });
      }
    } catch(e) { console.error('Sleep failed', e); }

    // ── 8. Adjustments ─────────────────────────────────────────────────────
    try {
      const month = state.mainMonth;
      const data = await getMonthData(month);
      const adjustments = data.adjustments || {};
      const entries = Object.entries(adjustments).filter(([,v]) => v !== 0);
      if (entries.length) {
        const ws = wb.addWorksheet('E - Adjustments');
        ws.getColumn(1).width = 30; ws.getColumn(2).width = 18;
        const hRow = ws.addRow(['Category', 'Adjustment (hrs)']);
        styleRow(hRow, 2, BLUE_FILL, BLUE_FONT);
        entries.forEach(([cat, val]) => { const row = ws.addRow([cat, val]); borderRow(row, 2); });
      }
    } catch(e) { console.error('Adjustments failed', e); }

    // ── 9. Habits ──────────────────────────────────────────────────────────
    try {
      const habits = userData.habits && userData.habits.length ? userData.habits : (state.habits || []);
      const habitLog = userData.habitLog || {};
      if (habits.length) {
        const ws = wb.addWorksheet('E - Habits');
        // Section 1: habit list
        const listHRow = ws.addRow(['Habit Name']);
        styleRow(listHRow, 1, BLUE_FILL, BLUE_FONT);
        ws.getColumn(1).width = 30;
        habits.forEach(h => { const row = ws.addRow([h]); borderRow(row, 1); });

        ws.addRow([]);

        // Section 2: log grid — rows = dates, cols = habits
        const dates = Object.keys(habitLog).sort();
        if (dates.length) {
          const gridHRow = ws.addRow(['Date', ...habits]);
          styleRow(gridHRow, 1 + habits.length, BLUE_FILL, BLUE_FONT);
          habits.forEach((_, i) => { ws.getColumn(2 + i).width = 20; });
          dates.forEach(d => {
            const vals = habits.map(h => { const s = (habitLog[d]||{})[h]; return s === true ? 'Yes' : s === 'missed' ? 'Missed' : ''; });
            const row = ws.addRow([d, ...vals]);
            borderRow(row, 1 + habits.length);
          });
        }
      }
    } catch(e) { console.error('Habits failed', e); }

    // ── 10. 100 Days Challenge ───────────────────────────────────────────────
    try {
      const c100Participants = userData.challenge100Participants || [];
      const c100Progress     = userData.challenge100Progress || {};
      const c100Frozen       = userData.challenge100Frozen || [];
      if (c100Participants.length) {
        const ws = wb.addWorksheet('E - 100 Days Challenge');
        const { mondays } = challenge100WeekContext();
        const columns = [CHALLENGE100_BASELINE_KEY, ...mondays];
        const header = ['Participant', ...columns.map(m => m === CHALLENGE100_BASELINE_KEY ? 'Start' : challenge100DateLabel(m)), 'Frozen'];
        const hRow = ws.addRow(header);
        styleRow(hRow, header.length, BLUE_FILL, BLUE_FONT);
        ws.getColumn(1).width = 24;
        columns.forEach((_, i) => { ws.getColumn(2 + i).width = 12; });
        ws.getColumn(2 + columns.length).width = 10;

        c100Participants.forEach(name => {
          const vals = columns.map(m => {
            const v = (c100Progress[m] || {})[name];
            return (v !== undefined && v !== null) ? v : (m === CHALLENGE100_BASELINE_KEY ? 0 : '');
          });
          const row = ws.addRow([name, ...vals, c100Frozen.includes(name) ? 'Yes' : '']);
          borderRow(row, header.length);
        });
      }
    } catch(e) { console.error('100 Days Challenge failed', e); }

    // ── 11. Planner — each planner tab = one sheet, blocks stacked ─────────
    try {
      const exportPlanners = (state.planners && state.planners.length) ? state.planners : (userData.planners || []);
      exportPlanners.forEach(pl => {
        const ws = wb.addWorksheet(sanitizeName(`E - ${pl.name}`));
        let firstBlock = true;
        (pl.blocks||[]).forEach(block => {
          const cols = block.cols||['Col1','Col2'];
          if (!firstBlock) ws.addRow([]); // blank row between blocks
          firstBlock = false;

          // Block header spanning full width
          const bRow = ws.addRow([block.header]);
          bRow.height = 20;
          const bCell = bRow.getCell(1);
          bCell.fill = GREEN_FILL; bCell.font = GREEN_FONT; bCell.border = BORDER;
          bCell.alignment = { vertical:'middle' };

          // Column headers
          const cRow = ws.addRow(cols);
          styleRow(cRow, cols.length, LTGREEN_FILL, LTGREEN_FONT);

          // Data rows
          (block.rows||[]).forEach(r => {
            const row = ws.addRow(cols.map((_,ci)=>r['c'+ci]||''));
            borderRow(row, cols.length);
          });
        });
        // Set column widths based on widest block
        const maxCols = Math.max(...(pl.blocks||[]).map(b=>(b.cols||[]).length), 1);
        for (let c=1; c<=maxCols; c++) ws.getColumn(c).width = 35;
      });
    } catch(e) { console.error('Planner failed', e); }

    // ── Download ────────────────────────────────────────────────────────────
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const _now = new Date();
    const _d = `${String(_now.getDate()).padStart(2,'0')}-${String(_now.getMonth()+1).padStart(2,'0')}-${_now.getFullYear()}`;
    const _t = `${_now.getHours()}-${String(_now.getMinutes()).padStart(2,'0')}`;
    a.download = `Timesheet_${_d}_${_t}.xlsx`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Excel downloaded');
  } catch(e) { console.error('Excel export failed', e); showToast('Excel export failed'); }
}

// ══════════════════════════════════════════════════════════════════════════
//  EXCEL IMPORT
// ══════════════════════════════════════════════════════════════════════════

let _importPending = null;

function closeImportModal() {
  document.getElementById('import-modal').style.display = 'none';
  document.getElementById('import-file-input').value = '';
  _importPending = null;
}

async function importExcel(input) {
  const file = input.files[0];
  if (!file) return;
  if (typeof XLSX === 'undefined') { showToast('Refresh the page and try again (library not loaded)'); return; }
  showToast('Reading file...');
  try {
    // Use FileReader for maximum browser compatibility
    const buf = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsArrayBuffer(file);
    });
    const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true });

    // ── helpers ────────────────────────────────────────────────────────────
    function sv(v) { // safe string value from a raw cell value
      if (v === null || v === undefined) return '';
      if (v instanceof Date) {
        const d = v;
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      }
      return String(v).trim();
    }
    function nv(v) { return typeof v === 'number' ? v : (parseFloat(v) || 0); }

    // sheet_to_json with header:1 gives rows as plain value arrays
    function getRows(sheetName) {
      const ws = wb.Sheets[sheetName];
      if (!ws) return [];
      return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    }

    // ── parse each E- sheet ────────────────────────────────────────────────
    const parsed = {};

    for (const name of wb.SheetNames) {
      const rows = getRows(name);
      if (rows.length < 2) continue;

      // E - Monthly Entries
      if (name === 'E - Monthly Entries') {
        const header = rows[0].map(sv);
        // categories sit between Date,Day and Total (find Total index)
        const totalIdx = header.indexOf('Total');
        const cats = totalIdx > 2 ? header.slice(2, totalIdx) : [];
        const entries = {};
        let month = null;
        for (let i = 1; i < rows.length; i++) {
          const dateStr = sv(rows[i][0]);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
          if (!month) month = dateStr.slice(0, 7);
          const dayData = {};
          cats.forEach((cat, ci) => { const hrs = nv(rows[i][2 + ci]); if (hrs) dayData[cat] = hrs; });
          if (Object.keys(dayData).length) entries[dateStr] = dayData;
        }
        if (month) parsed.monthlyEntries = { month, entries };
      }

      // E - Journal
      else if (name === 'E - Journal') {
        const fmLog = [];
        for (let i = 1; i < rows.length; i++) {
          const date = sv(rows[i][0]), type = sv(rows[i][1]), name2 = sv(rows[i][2]), notes = sv(rows[i][3]);
          if (date && name2) fmLog.push({ id: pId(), date, type, name: name2, notes });
        }
        if (fmLog.length) parsed.fmLog = fmLog;
      }

      // E - Categories
      else if (name === 'E - Categories') {
        const categories = [];
        for (let i = 1; i < rows.length; i++) {
          const category = sv(rows[i][0]);
          if (category) categories.push({ category, daily_target: nv(rows[i][1]) });
        }
        if (categories.length) parsed.categories = categories;
      }

      // E - Leaves
      else if (name === 'E - Leaves') {
        const leaves = [];
        for (let i = 1; i < rows.length; i++) {
          const d = sv(rows[i][0]);
          if (/^\d{4}-\d{2}-\d{2}$/.test(d)) leaves.push(d);
        }
        if (leaves.length) parsed.leaves = leaves;
      }

      // E - Wasted Time (Social Media & Unwanted breakdown)
      else if (name === 'E - Wasted Time') {
        const header = rows[0].map(sv);
        const isBreakdown = WASTED_SUBS.some(w => header.includes(w));
        const wastedBreakdown = {};
        const wastedEntries = {};
        for (let i = 1; i < rows.length; i++) {
          const date = sv(rows[i][0]);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
          if (isBreakdown) {
            const bd = {};
            let tot = 0;
            WASTED_SUBS.forEach((w, ci) => {
              const colIdx = header.indexOf(w);
              const h = colIdx >= 0 ? nv(rows[i][colIdx]) : 0;
              if (h) { bd[w] = h; tot += h; }
            });
            if (Object.keys(bd).length) {
              wastedBreakdown[date] = bd;
              wastedEntries[date] = [{ hours: Math.round(tot * 100) / 100, note: '' }];
            }
          } else {
            // legacy format: Date, Hours, Note
            const hours = nv(rows[i][1]), note = sv(rows[i][2]);
            if (hours) { wastedEntries[date] = [{ hours, note }]; }
          }
        }
        if (Object.keys(wastedBreakdown).length) parsed.wastedBreakdown = wastedBreakdown;
        if (Object.keys(wastedEntries).length) parsed.wastedEntries = wastedEntries;
      }

      // E - Sleep
      else if (name === 'E - Sleep') {
        const sleep = {};
        for (let i = 1; i < rows.length; i++) {
          const date = sv(rows[i][0]), hours = nv(rows[i][1]);
          if (/^\d{4}-\d{2}-\d{2}$/.test(date) && hours) sleep[date] = hours;
        }
        if (Object.keys(sleep).length) parsed.sleep = sleep;
      }

      // E - Adjustments
      else if (name === 'E - Adjustments') {
        const adjustments = {};
        for (let i = 1; i < rows.length; i++) {
          const cat = sv(rows[i][0]);
          if (cat) adjustments[cat] = nv(rows[i][1]);
        }
        if (Object.keys(adjustments).length) parsed.adjustments = adjustments;
      }

      // E - Habits
      else if (name === 'E - Habits') {
        const habits = [], habitLog = {};
        let inLog = false, logHabits = [];
        for (let i = 1; i < rows.length; i++) {
          const first = sv(rows[i][0]);
          const rowEmpty = rows[i].every(v => !sv(v));
          if (!inLog && rowEmpty) { inLog = true; continue; }
          if (!inLog) { if (first) habits.push(first); }
          else {
            if (!logHabits.length) { logHabits = rows[i].slice(1).map(sv).filter(Boolean); continue; }
            if (!first) continue;
            const dayLog = {};
            logHabits.forEach((h, hi) => {
              const v = sv(rows[i][1+hi]).toLowerCase();
              if (v === 'yes') dayLog[h] = true;
              else if (v === 'missed') dayLog[h] = 'missed';
            });
            if (Object.keys(dayLog).length) habitLog[first] = dayLog;
          }
        }
        if (habits.length) parsed.habits = { habits, habitLog };
      }

      // E - Planner sheets
      else if (name.startsWith('E - ')) {
        const plannerName = name.slice(4).trim();
        const blocks = [];
        let block = null, expectingCols = false;
        for (let i = 0; i < rows.length; i++) {
          const firstVal = sv(rows[i][0]);
          const rowVals = rows[i].map(sv);
          const nonEmpty = rowVals.filter(Boolean).length;
          if (!nonEmpty) { block = null; expectingCols = false; continue; }
          if (!block) { block = { header: firstVal, cols: [], rows: [] }; blocks.push(block); expectingCols = true; continue; }
          if (expectingCols) { block.cols = rowVals.filter(Boolean); expectingCols = false; continue; }
          const rowObj = {};
          block.cols.forEach((_, ci) => { rowObj[`c${ci}`] = sv(rows[i][ci]) || ''; });
          block.rows.push(rowObj);
        }
        if (blocks.length) { if (!parsed.planners) parsed.planners = []; parsed.planners.push({ id: pId(), name: plannerName, blocks }); }
      }
    }

    // ── detect month ───────────────────────────────────────────────────────
    const month = parsed.monthlyEntries?.month
      || parsed.leaves?.[0]?.slice(0, 7)
      || (parsed.wastedEntries && Object.keys(parsed.wastedEntries).sort()[0]?.slice(0, 7))
      || state.mainMonth;

    // ── build summary for confirmation modal ───────────────────────────────
    const lines = [];
    if (parsed.monthlyEntries) lines.push(`• Monthly entries for <b>${formatMonth(month)}</b> (${Object.keys(parsed.monthlyEntries.entries).length} days)`);
    if (parsed.categories)    lines.push(`• ${parsed.categories.length} categories`);
    if (parsed.leaves)        lines.push(`• ${parsed.leaves.length} leave days`);
    if (parsed.wastedEntries) lines.push(`• Wasted time entries`);
    if (parsed.sleep)         lines.push(`• Sleep for ${Object.keys(parsed.sleep).length} days`);
    if (parsed.adjustments)   lines.push(`• Adjustments for ${Object.keys(parsed.adjustments).length} categories`);
    if (parsed.fmLog)         lines.push(`• ${parsed.fmLog.length} journal entries`);
    if (parsed.habits)        lines.push(`• ${parsed.habits.habits.length} habits + log`);
    if (parsed.planners)      lines.push(`• ${parsed.planners.length} planner sheet(s)`);

    if (!lines.length) { showToast('Nothing to import found in file'); closeImportModal(); return; }

    document.getElementById('import-modal-body').innerHTML =
      `Found the following data to import:<br><br>${lines.join('<br>')}` +
      `<br><br><b style="color:#f0a040">This will overwrite existing data for the affected month/sections.</b>`;

    _importPending = { parsed, month };
    document.getElementById('import-modal').style.display = 'flex';
    document.getElementById('import-confirm-btn').onclick = confirmImport;

  } catch(e) {
    console.error('Import read failed', e);
    showToast(`Import failed: ${e.message || String(e)}`);
    closeImportModal();
  }
}

async function confirmImport() {
  if (!_importPending) return;
  const { parsed, month } = _importPending;
  closeImportModal();
  showToast('Importing...');
  try {
    // Load existing month doc to merge into
    const monthData = await getMonthData(month);

    if (parsed.categories)     monthData.categories      = parsed.categories;
    if (parsed.leaves)         monthData.leaves          = parsed.leaves;
    if (parsed.wastedEntries)  monthData.wastedEntries   = parsed.wastedEntries;
    if (parsed.wastedBreakdown) monthData.wastedBreakdown = parsed.wastedBreakdown;
    if (parsed.sleep)          monthData.sleep           = parsed.sleep;
    if (parsed.adjustments)    monthData.adjustments     = parsed.adjustments;
    if (parsed.monthlyEntries) monthData.entries         = parsed.monthlyEntries.entries;

    await saveMonthData(month, monthData);

    if (parsed.fmLog)   await saveUserData({ fmLog: parsed.fmLog });
    if (parsed.habits)  await saveUserData({ habits: parsed.habits.habits, habitLog: parsed.habits.habitLog });
    if (parsed.planners) {
      // Merge imported planners by name — replace matching, append new
      const existing = state.planners || [];
      parsed.planners.forEach(imp => {
        const idx = existing.findIndex(p => p.name === imp.name);
        if (idx >= 0) existing[idx] = imp; else existing.push(imp);
      });
      state.planners = existing;
      await saveUserData({ planners: state.planners });
    }

    // Invalidate caches so tabs reload fresh data
    state.userDataCache = null;

    showToast('Import complete — reload tabs to see changes');
  } catch(e) {
    console.error('Import save failed', e);
    showToast('Import failed — check console');
  }
}

// ══════════════════════════════════════════════════════════════════════════
//  EMAIL REPORT
// ══════════════════════════════════════════════════════════════════════════

async function emailReport() {
  const month = state.mainMonth;
  const data  = await getMonthData(month);
  const today = todayStr();
  const [year, mon] = month.split('-').map(Number);
  const leavesSet = new Set(data.leaves);
  const entries   = data.entries;

  const todayDate = new Date();
  const endDay = (year === todayDate.getFullYear() && mon === todayDate.getMonth() + 1)
    ? todayDate.getDate() : daysInMonth(year, mon);
  let workingDays = 0;
  for (let d = 1; d <= endDay; d++) {
    const dt = new Date(year, mon - 1, d);
    const ds = `${month}-${String(d).padStart(2, '0')}`;
    if (dt.getDay() !== 0 && dt.getDay() !== 6 && !leavesSet.has(ds)) workingDays++;
  }

  let rows = '';
  data.categories.forEach(c => {
    let done = 0;
    Object.values(entries).forEach(dayE => { done += dayE[c.category] || 0; });
    done = Math.round(done * 100) / 100;
    const target  = Math.round(c.daily_target * workingDays * 100) / 100;
    const pending = Math.max(0, Math.round((target - done) * 100) / 100);
    const status  = done >= target ? '✅' : '⚠️';
    rows += `<tr>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9">${c.category}</td>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9;text-align:center">${c.daily_target} hrs/day</td>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9;text-align:center">${done}</td>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9;text-align:center">${target}</td>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9;text-align:center">${pending}</td>
      <td style="padding:8px 14px;border-bottom:1px solid #f1f5f9;text-align:center">${status}</td>
    </tr>`;
  });

  const summaryHtml = `
    <div style="font-family:sans-serif;max-width:700px">
      <h2 style="color:#0F172A;margin-bottom:4px">Timesheet Report — ${formatMonth(month)}</h2>
      <p style="color:#64748B;margin-bottom:20px">Working days so far: <strong>${workingDays}</strong></p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <thead>
          <tr style="background:#F8FAFC">
            <th style="padding:10px 14px;text-align:left;border-bottom:2px solid #E2E8F0">Category</th>
            <th style="padding:10px 14px;text-align:center;border-bottom:2px solid #E2E8F0">Daily Target</th>
            <th style="padding:10px 14px;text-align:center;border-bottom:2px solid #E2E8F0">Completed</th>
            <th style="padding:10px 14px;text-align:center;border-bottom:2px solid #E2E8F0">Target So Far</th>
            <th style="padding:10px 14px;text-align:center;border-bottom:2px solid #E2E8F0">Pending</th>
            <th style="padding:10px 14px;text-align:center;border-bottom:2px solid #E2E8F0">Status</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;

  showToast('Sending email...');
  try {
    await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
      to_email:     state.user.email,
      to_name:      state.user.displayName || 'there',
      month_label:  formatMonth(month),
      summary_html: summaryHtml,
    });
    showToast('Report sent to ' + state.user.email, 3500);
  } catch (e) {
    showToast('Email failed — check EmailJS config in app.js');
    console.error(e);
  }
}

// ══════════════════════════════════════════════════════════════════════════
//  STOPWATCH
// ══════════════════════════════════════════════════════════════════════════

let swInterval = null;
let swElapsed  = 0;   // ms

let swRunning  = false;
let swStarted  = 0;   // Date.now() when last started

function swTick() {
  const total = swElapsed + (Date.now() - swStarted);
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  document.getElementById('sw-display').textContent =
    `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function swToggle() {
  const btn = document.getElementById('sw-toggle');
  if (!swRunning) {
    swStarted  = Date.now();
    swInterval = setInterval(swTick, 500);
    swRunning  = true;
    btn.textContent = '⏸';
    btn.className   = 'sw-btn sw-stop';
  } else {
    clearInterval(swInterval);
    swElapsed += Date.now() - swStarted;
    swRunning  = false;
    btn.textContent = '▶';
    btn.className   = 'sw-btn sw-start';
  }
}

function swReset() {
  clearInterval(swInterval);
  swElapsed = 0; swRunning = false;
  const btn = document.getElementById('sw-toggle');
  btn.textContent = '▶';
  btn.className   = 'sw-btn sw-start';
  document.getElementById('sw-display').textContent = '00:00:00';
}

// ══════════════════════════════════════════════════════════════════════════
//  PLANNER TAB
// ══════════════════════════════════════════════════════════════════════════

state.activePlannerIdx = 0;
state.activeBlockIdx   = 0;
let plannerSaveTimer   = null;

function pId() { return 'p' + Math.random().toString(36).slice(2, 9); }

function escHtml(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function schedulePlannerSave() {
  clearTimeout(plannerSaveTimer);
  plannerSaveTimer = setTimeout(() => saveUserData({ planners: state.planners }), 800);
}

function mkRow(c0, c1) { return { c0: c0 || '', c1: c1 || '' }; }

function defaultWeekdayPlanner() {
  return {
    id: pId(), name: 'Weekday Planner',
    blocks: [
      {
        id: pId(), header: 'Morning till 10:30 am',
        cols: ['Activities', 'Notes'],
        rows: [mkRow(
          '• 7:15 am - Get up + Get ready + Kids dress Iron + GYM MMA Class till 9:30 / 9:45 (optional milk in teashop)\n• Return to Home + Food Protein with Pratheeba + newspaper or TV + Bath + RR + Todo Tracker Note / Regular works Note + decide where to go',
          'Monday: MMA Gym\nTuesday: MMA Gym\nWednesday: MMA Gym or Gym\nThursday: Walking + script / Cycling / kids school drop + walking\nFriday: MMA'
        )]
      },
      {
        id: pId(), header: '10:30 am to 2 pm',
        cols: ['Activities', 'Notes'],
        rows: [mkRow(
          'Start from home to Outside and start productivity. If more out works and return to home only u can stay at home\n\nGoals:\n• FM SS, FM other, AI studies / practice\n• Movie / Books / Stories\n• To do home works\n• To do out works\n• Dhana Break\n• Pratheeba Time\n• Meditation\n• Workshops',
          'Out Options:\n1. One day movie (Wednesday)\n2. Selaiyur Library\n3. Radha Nagar Library\n4. Phoenix mall\n5. New Coworking on Friday or Friends Meeting Place\n6. Big out options - Dhana Studio works / Marriages'
        )]
      },
      {
        id: pId(), header: '2 pm to 3 pm',
        cols: ['Activities', 'Notes'],
        rows: [mkRow('Lunch + Pratheeba and get ready to coworking space / go to hotel and have lunch and go to coworking zone', '')]
      },
      {
        id: pId(), header: '3 pm to 7:30 pm / 8 pm',
        cols: ['Activities', 'Notes'],
        rows: [mkRow(
          'Office works zone:\n1. Office works\n2. Study works\n3. Money Generation works\n4. Goals - FM / Script works\n5. Office friends and breaks\n6. Hari / Dhana break\n7. Spillover\n8. Unplanned: Next day / Long Pending\n9. Enter E (Allowed Items)\n\nNote: you can add minor out shoppings when going out and coming back.',
          ''
        )]
      },
      {
        id: pId(), header: '7:30 pm to 8:00 pm — Fruits Time with Family',
        cols: ['Activities', 'Notes'],
        rows: [mkRow('Fruits Time with Family', '')]
      },
      {
        id: pId(), header: '8 pm Slot',
        cols: ['Activities', 'Notes'],
        rows: [mkRow(
          '1. Dhanasekar / Ravi break\n1b. MMA / Dance class\n2. Family related shopping\n2b. Family outing\n3. Cycling / Walking + Phone calls\n4. Office pending works\n5. Spillover works\n6. Movie / Youtube (Allowed items)\n7. Home cleaning\n8. Unplanned Items: Next days works / long pending works\n10. Dinner with family or Alone',
          ''
        )]
      },
      {
        id: pId(), header: '10 pm',
        cols: ['Activities', 'Notes'],
        rows: [mkRow(
          '1. Kids games and speech\n2. Pratheeba time spend and speech\n3. Productivity: FM / AI\n4. Movies / Story Books\n5. Family phone Calls\n6. Urgent Spillover\n7. Tomorrow planner\n8. Whatsapp update 1, 2\n9. Sleep Early (12 to 12:30)',
          'RR: books, movies, Anantha Vikatan, Nanayam Vijayan / YouTube'
        )]
      }
    ]
  };
}

function defaultWeekendPlanner() {
  return {
    name: 'Weekend Planner',
    blocks: [
      {
        id: pId(), header: 'Monthly Checklist',
        checklistType: 'simple',
        checklistItems: [
          'Family Movie',
          'Besent Nagar',
          'Ramani akka Home',
          'Iyyapathangal',
          'Other Relative Home (Goodwin, Nirmal, Palavakkam)',
          'Friends Movie (Hari / Dhanasekar)',
        ],
        checklistState: {},
      }
    ]
  };
}

function defaultWeeklyChecklistBlock() {
  return {
    id: pId(), header: 'Weekly Checklist',
    checklistType: 'grid',
    checklistRows: ['Morning Movie'],
    checklistCols: ['Week 1', 'Week 2', 'Week 3', 'Week 4'],
    checklistState: {},
  };
}

async function loadPlannerTab() {
  const ud = await getUserData();
  // Treat planners with old nested-array rows as missing (Firestore couldn't save them)
  const hasValidPlanners = ud.planners && ud.planners.length > 0 &&
    ud.planners[0].blocks && ud.planners[0].blocks.length > 0 &&
    ud.planners[0].blocks[0].rows && ud.planners[0].blocks[0].rows.length > 0 &&
    !Array.isArray(ud.planners[0].blocks[0].rows[0]);
  if (!hasValidPlanners) {
    state.planners = [defaultWeekdayPlanner(), defaultWeekendPlanner()];
    await saveUserData({ planners: state.planners });
  } else {
    state.planners = ud.planners;
    let changed = false;
    // Inject Weekly Checklist block into Weekday Planner if missing
    const weekday = state.planners.find(p => p.name === 'Weekday Planner');
    if (weekday && !weekday.blocks.some(b => b.checklistType === 'grid')) {
      weekday.blocks.push(defaultWeeklyChecklistBlock());
      changed = true;
    }
    // Inject Weekend Planner if missing
    if (!state.planners.find(p => p.name === 'Weekend Planner')) {
      state.planners.push(defaultWeekendPlanner());
      changed = true;
    }
    if (changed) await saveUserData({ planners: state.planners });
  }
  if (state.activePlannerIdx >= state.planners.length) state.activePlannerIdx = 0;
  renderPlannerTab();
}

let _plannerDragSrc = null;

function renderPlannerTab() {
  const planners = state.planners;
  const ai       = state.activePlannerIdx;

  // Sub-tabs (draggable)
  document.getElementById('planner-sub-tabs').innerHTML = planners.map((p, i) => `
    <button class="planner-sub-tab${i === ai ? ' active' : ''}" data-idx="${i}"
      draggable="true"
      ondragstart="plannerTabDragStart(event,${i})"
      ondragover="plannerTabDragOver(event,${i})"
      ondrop="plannerTabDrop(event,${i})"
      ondragend="plannerTabDragEnd(event)"
      onclick="switchPlanner(${i})">
      <span class="planner-tab-name" ondblclick="event.stopPropagation();startRenamePlanner(${i})">${escHtml(p.name)}</span>
      ${i === ai ? `<span class="planner-tab-rename-btn" onclick="event.stopPropagation();startRenamePlanner(${i})" title="Rename">✎</span>` : ''}
      <span class="planner-tab-del" onclick="event.stopPropagation();deletePlanner(${i})" title="Delete">✕</span>
    </button>`).join('');

  const container = document.getElementById('planner-blocks-container');
  const blockNav  = document.getElementById('planner-block-nav');

  if (!planners.length) {
    container.innerHTML = '';
    if (blockNav) blockNav.innerHTML = '';
    return;
  }

  const planner = planners[ai];

  if (state.activeBlockIdx >= planner.blocks.length) state.activeBlockIdx = Math.max(0, planner.blocks.length - 1);
  const bi = state.activeBlockIdx;

  // Block tabs — second level of tabs, one per block
  if (blockNav) {
    blockNav.innerHTML = planner.blocks.map((b, i) =>
      `<button class="planner-block-nav-btn${i === bi ? ' active' : ''}" onclick="switchPlannerBlock(${i})">${escHtml(b.header)}</button>`
    ).join('');
  }

  const activeBlock = planner.blocks[bi];

  container.innerHTML =
    `<div class="planner-top-bar">
       <button class="btn-secondary planner-add-block-btn" onclick="addPlannerBlock()">+ Add Block</button>
       <button class="btn-secondary planner-export-btn" onclick="exportPlannerToExcel()" title="Export to Excel">⬇ Excel</button>
     </div>` +
    (activeBlock ? renderPlannerBlock(ai, bi, activeBlock) : '');

  container.querySelectorAll('.planner-cell').forEach(ta => {
    autoResizeTa(ta);
    ta.addEventListener('input', () => autoResizeTa(ta));
  });
}

function renderPlannerBlock(pi, bi, block) {
  const total = state.planners[pi]?.blocks?.length || 0;

  // ── ⋯ menu items based on current mode ──
  let menuItems;
  if (block.taskTable) {
    menuItems = `
      <button onclick="ctxResetPlannerTasks()">🔄 Uncheck All</button>
      <button onclick="ctxRemovePlannerTaskTable()">✕ Remove Task Table</button>`;
  } else if (block.checklistType) {
    menuItems = `
      <button onclick="ctxResetPlannerChecklist()">🔄 Reset Checklist</button>
      <button onclick="ctxRemovePlannerChecklist()">✕ Remove Checklist</button>`;
  } else if (block.imageData) {
    menuItems = `<button onclick="ctxTogglePlannerImage()">🗑 Remove Image</button>`;
  } else {
    menuItems = `
      <button onclick="ctxTogglePlannerImage()">🖼 Add Image</button>
      <button onclick="ctxSetPlannerChecklist('simple')">✅ Simple Checklist</button>
      <button onclick="ctxSetPlannerChecklist('grid')">📅 Grid Checklist</button>
      <button onclick="ctxSetPlannerTaskTable()">📋 Task Table</button>
      <button onclick="ctxToggleRowTabs()">${block.rowTabs ? '📋 Show Full Table' : '🔢 Show Rows as Tabs'}</button>`;
  }

  // ── body based on mode ──
  let body;
  if (block.taskTable) {
    const trows = (block.taskRows || []).map((row, ri) => `
      <tr class="${row.done ? 'ptask-done' : ''}">
        <td class="ptask-sno">${ri + 1}</td>
        <td class="ptask-task">
          <textarea class="planner-cell" rows="1"
            onblur="updatePlannerTaskField(${pi},${bi},${ri},'task',this.value)">${escHtml(row.task || '')}</textarea>
        </td>
        <td class="ptask-check">
          <input type="checkbox" class="ptask-chk" ${row.done ? 'checked' : ''}
            onchange="togglePlannerTask(${pi},${bi},${ri},this.checked)">
        </td>
        <td class="ptask-notes">
          <textarea class="planner-cell" rows="1"
            onblur="updatePlannerTaskField(${pi},${bi},${ri},'notes',this.value)">${escHtml(row.notes || '')}</textarea>
        </td>
        <td class="ptask-del">
          <button class="btn-planner-icon" onclick="removePlannerTaskRow(${pi},${bi},${ri})">✕</button>
        </td>
      </tr>`).join('');
    body = `<div class="table-scroll">
      <table class="planner-task-table">
        <thead><tr>
          <th class="ptask-sno">#</th>
          <th class="ptask-task">Task</th>
          <th class="ptask-check">✓</th>
          <th class="ptask-notes">Notes</th>
          <th class="ptask-del"></th>
        </tr></thead>
        <tbody>${trows}</tbody>
      </table></div>
      <button class="btn-planner-add-row" onclick="addPlannerTaskRow(${pi},${bi})">+ Task</button>`;
  } else if (block.checklistType === 'simple') {
    const items = block.checklistItems || [];
    const st = block.checklistState || {};
    const rows = items.map(item => `
      <div class="pcl-row ${st[item] ? 'pcl-done' : ''}">
        <input type="checkbox" class="wc-check" ${st[item] ? 'checked' : ''}
          onchange="togglePlannerCheckItem(${pi},${bi},${JSON.stringify(item)},this.checked)">
        <span class="pcl-label">${escHtml(item)}</span>
        <button class="btn-planner-icon" onclick="removePlannerCheckItem(${pi},${bi},${JSON.stringify(item)})">✕</button>
      </div>`).join('');
    body = `<div class="pcl-simple">${rows}</div>
      <button class="btn-planner-add-row" onclick="addPlannerCheckItem(${pi},${bi})">+ Item</button>`;

  } else if (block.checklistType === 'grid') {
    const gridRows = block.checklistRows || [];
    const gridCols = block.checklistCols || ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
    const st = block.checklistState || {};
    const ths = gridCols.map((col, ci) => `
      <th class="pcl-grid-col-th">
        <input class="pcl-col-input" value="${escHtml(col)}"
          onblur="updatePlannerGridColName(${pi},${bi},${ci},this.value)" onclick="this.select()">
        <button class="btn-planner-icon" title="Remove column" onclick="removePlannerGridCol(${pi},${bi},${ci})">✕</button>
      </th>`).join('');
    const trs = gridRows.map((row, ri) => {
      const cells = gridCols.map((col, ci) => {
        const checked = !!(st[ri] && st[ri][ci]);
        return `<td class="wc-cell"><input type="checkbox" class="wc-check" ${checked ? 'checked' : ''}
          onchange="togglePlannerGridCell(${pi},${bi},${ri},${ci},this.checked)"></td>`;
      }).join('');
      return `<tr>
        <td class="wc-act-col">
          <span class="wc-act-name">${escHtml(row)}</span>
          <button class="btn-planner-icon" onclick="removePlannerGridRow(${pi},${bi},${ri})">✕</button>
        </td>${cells}</tr>`;
    }).join('');
    body = `<div class="table-scroll">
      <table class="data-table weekly-checklist-table pcl-grid-table">
        <thead><tr>
          <th class="wc-act-col">Activity
            <button class="btn-planner-sm pcl-addcol-btn" onclick="addPlannerGridCol(${pi},${bi})">+ Col</button>
          </th>${ths}
        </tr></thead>
        <tbody>${trs}</tbody>
      </table></div>
      <button class="btn-planner-add-row" onclick="addPlannerGridRow(${pi},${bi})">+ Row</button>`;

  } else if (block.imageData) {
    body = `<div class="planner-block-image-wrap">
        <img src="${block.imageData}" class="planner-block-img" alt="block image">
        <input type="file" accept="image/*" id="planner-img-input-${pi}-${bi}" style="display:none" onchange="onPlannerImageChange(event,${pi},${bi})">
        <button class="btn-planner-sm planner-img-replace-btn" onclick="document.getElementById('planner-img-input-${pi}-${bi}').click()">Replace Image</button>
        <div class="planner-img-notes-wrap">
          <label class="planner-img-notes-label">Notes</label>
          <textarea class="planner-img-notes" rows="3" placeholder="Add notes here…"
            onblur="savePlannerImgNotes(${pi},${bi},this.value)">${escHtml(block.imageNotes || '')}</textarea>
        </div>
       </div>`;

  } else {
    // Default: table mode
    const cols = block.cols || ['Column 1', 'Column 2'];
    const rows = block.rows || [];
    const colFilters = (state.plannerFilters && state.plannerFilters[`${pi}-${bi}`]) || {};
    const colThs = cols.map((col, ci) => {
      const w = block.colWidths && block.colWidths[ci];
      const activeVal = colFilters[ci];
      const uniqueVals = [...new Set(rows.map(r => String(r['c' + ci] || '').trim()).filter(Boolean))].sort();
      const filterDd = uniqueVals.length ? `
        <div class="planner-col-filter-wrap">
          <button class="btn-planner-icon planner-col-filter-btn${activeVal ? ' active' : ''}" title="Filter by ${escHtml(col)}"
            onclick="togglePlannerColFilter(event,${pi},${bi},${ci})">⏷</button>
          <div class="planner-col-filter-dropdown hidden" id="pcf-${pi}-${bi}-${ci}">
            <button class="${!activeVal ? 'active' : ''}" data-pi="${pi}" data-bi="${bi}" data-ci="${ci}" data-val="" onclick="setPlannerColFilterFromBtn(this)">All</button>
            ${uniqueVals.map(v => `<button class="${activeVal === v ? 'active' : ''}" data-pi="${pi}" data-bi="${bi}" data-ci="${ci}" data-val="${escHtml(v)}" onclick="setPlannerColFilterFromBtn(this)">${escHtml(v)}</button>`).join('')}
          </div>
        </div>` : '';
      return `
      <th class="planner-col-th"${w ? ` style="width:${w};min-width:${w};"` : ''}>
        <div class="planner-col-th-inner">
          <button class="btn-planner-icon btn-planner-insert-col" title="Insert column before" onclick="insertPlannerColumnBefore(${pi},${bi},${ci})">⊕</button>
          <input class="planner-col-name" value="${escHtml(col)}"
            onblur="updatePlannerColName(${pi},${bi},${ci},this.value)" onclick="this.select()">
          ${filterDd}
          ${cols.length > 1 ? `<button class="btn-planner-icon" title="Remove column" onclick="removePlannerColumn(${pi},${bi},${ci})">✕</button>` : ''}
        </div>
        <span class="planner-col-resizer" title="Drag to resize column" onmousedown="startPlannerColResize(event,${pi},${bi},${ci})"></span>
      </th>`;
    }).join('');
    const renderTableRow = (row, ri) => {
      const cells = cols.map((_, ci) => `
        <td class="planner-cell-td">
          <textarea class="planner-cell" rows="1"
            onblur="updatePlannerCell(${pi},${bi},${ri},${ci},this.value)">${escHtml(row['c'+ci] || '')}</textarea>
        </td>`).join('');
      return `<tr>${cells}
        <td class="planner-row-del-td">
          <button class="btn-planner-icon btn-planner-insert-row" title="Insert row above" onclick="insertPlannerRowBefore(${pi},${bi},${ri})">⊕</button>
          <button class="btn-planner-icon" title="Remove row" onclick="removePlannerRow(${pi},${bi},${ri})">✕</button>
        </td></tr>`;
    };

    let visIdx = rows.map((_, i) => i);
    Object.keys(colFilters).forEach(ci => {
      const val = colFilters[ci];
      if (!val) return;
      visIdx = visIdx.filter(ri => String(rows[ri]['c' + ci] || '').trim() === val);
    });
    const filterActive = Object.values(colFilters).some(Boolean);

    let rowTabsNav = '';
    let bodyRows;
    if (block.rowTabs) {
      const ari = visIdx.length ? (visIdx.includes(block.activeRowTab) ? block.activeRowTab : visIdx[0]) : 0;
      block.activeRowTab = ari;
      rowTabsNav = `<div class="planner-row-tab-nav">${visIdx.map(ri => {
        const label = String(rows[ri]['c0'] || '').split('\n')[0].trim().slice(0, 24) || `Row ${ri + 1}`;
        return `<button class="planner-row-tab-btn${ri === ari ? ' active' : ''}" onclick="switchPlannerRowTab(${pi},${bi},${ri})">${escHtml(label)}</button>`;
      }).join('')}</div>`;
      bodyRows = visIdx.length ? renderTableRow(rows[ari], ari) : '';
    } else {
      bodyRows = visIdx.map(ri => renderTableRow(rows[ri], ri)).join('');
    }

    const filterBar = filterActive ? `<div class="planner-filter-bar">
        Filtered: ${visIdx.length} / ${rows.length} rows
        <button class="btn-planner-sm" onclick="clearPlannerBlockFilters(${pi},${bi})">✕ Clear filters</button>
      </div>` : '';

    body = `${filterBar}${rowTabsNav}<div class="table-scroll">
        <table class="planner-table">
          <thead><tr>${colThs}
            <th class="planner-row-del-td"></th>
          </tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
       </div>
       <button class="btn-planner-add-row" onclick="addPlannerRow(${pi},${bi})">+ Row</button>`;
  }

  return `
    <div class="planner-block card" id="planner-block-${bi}">
      <div class="planner-block-titlebar">
        <input class="planner-block-title" value="${escHtml(block.header)}"
          onblur="updatePlannerBlockHeader(${pi},${bi},this.value)">
        <div class="planner-block-actions">
          ${!block.checklistType && !block.imageData && !block.taskTable ? `
            <button class="btn-planner-addcol-title" onclick="addPlannerColumn(${pi},${bi})" title="Add column">+ Col</button>
            <button class="btn-planner-addcol-title btn-planner-import" onclick="document.getElementById('planner-xl-${pi}-${bi}').click()" title="Import from Excel / CSV">⬆ Import</button>
            <input type="file" id="planner-xl-${pi}-${bi}" accept=".xlsx,.xls,.csv" style="display:none" onchange="importPlannerBlockExcel(${pi},${bi},this)">
            ${/sivanthiyappan.*status/i.test(block.header) && !(block.rows||[]).some(r=>r.c1) ? `<button class="btn-planner-addcol-title btn-seed-data" onclick="seedSivanthiyappanStatus(${pi},${bi})">📥 Load Data</button>` : ''}
          ` : ''}
          ${bi > 0 ? `<button class="btn-planner-move" onclick="movePlannerBlockUp(${pi},${bi})" title="Move up">↑</button>` : ''}
          ${bi < total - 1 ? `<button class="btn-planner-move" onclick="movePlannerBlockDown(${pi},${bi})" title="Move down">↓</button>` : ''}
          <div class="planner-block-menu-wrap">
            <button class="btn-planner-more" onclick="togglePlannerBlockMenu(event,${pi},${bi})" title="More options">⋯</button>
            <div class="planner-block-dropdown hidden" id="pbm-${pi}-${bi}">
              ${menuItems}
              <button onclick="ctxDeletePlannerBlock()">🗑 Delete</button>
            </div>
          </div>
        </div>
      </div>
      ${body}
    </div>`;
}

async function importPlannerBlockExcel(pi, bi, input) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      if (!data.length) { showToast('Empty sheet'); return; }
      const block = state.planners[pi].blocks[bi];
      // Row 0 = column headers; rows 1+ = data
      const headers = data[0].map(h => String(h || '').trim()).filter(Boolean);
      if (!headers.length) { showToast('No headers found in row 1'); return; }
      block.cols = headers;
      block.rows = data.slice(1)
        .filter(row => row.some(c => String(c || '').trim()))
        .map(row => {
          const r = {};
          headers.forEach((_, ci) => { r['c' + ci] = String(row[ci] ?? '').trim(); });
          return r;
        });
      await saveUserData({ planners: state.planners });
      showToast(`Imported ${block.rows.length} rows`);
      renderPlannerTab();
    } catch(err) { showToast('Import failed: ' + err.message); }
  };
  reader.readAsArrayBuffer(file);
}

function autoResizeTa(ta) {
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
}

function switchPlannerBlock(bi) {
  state.activeBlockIdx = bi;
  renderPlannerTab();
}

function scrollToPageTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchPlanner(idx) {
  state.activePlannerIdx = idx;
  state.activeBlockIdx = 0;
  renderPlannerTab();
}

function plannerTabDragStart(e, i) {
  _plannerDragSrc = i;
  e.dataTransfer.effectAllowed = 'move';
  setTimeout(() => document.querySelectorAll('.planner-sub-tab')[i]?.classList.add('dragging'), 0);
}

function plannerTabDragOver(e, i) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.planner-sub-tab').forEach((t, idx) => {
    t.classList.toggle('drag-over', idx === i && idx !== _plannerDragSrc);
  });
}

function plannerTabDragEnd() {
  document.querySelectorAll('.planner-sub-tab').forEach(t => t.classList.remove('dragging', 'drag-over'));
  _plannerDragSrc = null;
}

async function plannerTabDrop(e, i) {
  e.preventDefault();
  if (_plannerDragSrc === null || _plannerDragSrc === i) return;
  const [moved] = state.planners.splice(_plannerDragSrc, 1);
  state.planners.splice(i, 0, moved);
  state.activePlannerIdx = i;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

function startRenamePlanner(idx) {
  const nameEl = document.querySelector(`.planner-sub-tab[data-idx="${idx}"] .planner-tab-name`);
  if (!nameEl) return;
  const original = state.planners[idx].name;
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.value = original;
  inp.className = 'planner-tab-rename-input';
  inp.onclick = e => e.stopPropagation();
  nameEl.replaceWith(inp);
  inp.focus(); inp.select();
  let done = false;
  const commit = async () => {
    if (done) return; done = true;
    const name = inp.value.trim() || original;
    state.planners[idx].name = name;
    await saveUserData({ planners: state.planners });
    renderPlannerTab();
  };
  inp.addEventListener('blur', commit);
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter')  inp.blur();
    if (e.key === 'Escape') { inp.value = original; inp.blur(); }
  });
}

async function addPlanner() {
  const name = prompt('Planner name:');
  if (!name || !name.trim()) return;
  state.planners.push({ id: pId(), name: name.trim(), blocks: [] });
  state.activePlannerIdx = state.planners.length - 1;
  state.activeBlockIdx = 0;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function deletePlanner(idx) {
  if (!confirm(`Delete planner "${state.planners[idx].name}"?`)) return;
  state.planners.splice(idx, 1);
  if (state.activePlannerIdx >= state.planners.length) state.activePlannerIdx = Math.max(0, state.planners.length - 1);
  state.activeBlockIdx = 0;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function addPlannerBlock() {
  const pi = state.activePlannerIdx;
  state.planners[pi].blocks.unshift({ id: pId(), header: 'New Block', cols: ['Column 1', 'Column 2'], rows: [{ c0: '', c1: '' }] });
  state.activeBlockIdx = 0;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function movePlannerBlockUp(pi, bi) {
  if (bi === 0) return;
  const blocks = state.planners[pi].blocks;
  [blocks[bi - 1], blocks[bi]] = [blocks[bi], blocks[bi - 1]];
  if (state.activeBlockIdx === bi) state.activeBlockIdx = bi - 1;
  else if (state.activeBlockIdx === bi - 1) state.activeBlockIdx = bi;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function movePlannerBlockDown(pi, bi) {
  const blocks = state.planners[pi].blocks;
  if (bi >= blocks.length - 1) return;
  [blocks[bi], blocks[bi + 1]] = [blocks[bi + 1], blocks[bi]];
  if (state.activeBlockIdx === bi) state.activeBlockIdx = bi + 1;
  else if (state.activeBlockIdx === bi + 1) state.activeBlockIdx = bi;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function deletePlannerBlock(pi, bi) {
  if (!confirm('Delete this block?')) return;
  state.planners[pi].blocks.splice(bi, 1);
  if (bi < state.activeBlockIdx) state.activeBlockIdx--;
  if (state.activeBlockIdx >= state.planners[pi].blocks.length) state.activeBlockIdx = Math.max(0, state.planners[pi].blocks.length - 1);
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

// ── Block context menu ─────────────────────────────────────────────────────

let _ctxPi = null, _ctxBi = null;

function togglePlannerBlockMenu(e, pi, bi) {
  e.stopPropagation();
  const menuId = `pbm-${pi}-${bi}`;
  // Close any open dropdown
  document.querySelectorAll('.planner-block-dropdown').forEach(d => {
    if (d.id !== menuId) d.classList.add('hidden');
  });
  _ctxPi = pi; _ctxBi = bi;
  document.getElementById(menuId)?.classList.toggle('hidden');
}

function hidePlannerBlockMenu() {
  document.querySelectorAll('.planner-block-dropdown').forEach(d => d.classList.add('hidden'));
  document.querySelectorAll('.planner-col-filter-dropdown').forEach(d => d.classList.add('hidden'));
}

document.addEventListener('click', hidePlannerBlockMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') hidePlannerBlockMenu(); });

// ── Column filters (view-only, not persisted) ──────────────────────────────
function togglePlannerColFilter(e, pi, bi, ci) {
  e.stopPropagation();
  const ddId = `pcf-${pi}-${bi}-${ci}`;
  document.querySelectorAll('.planner-col-filter-dropdown').forEach(d => {
    if (d.id !== ddId) d.classList.add('hidden');
  });
  document.querySelectorAll('.planner-block-dropdown').forEach(d => d.classList.add('hidden'));
  document.getElementById(ddId)?.classList.toggle('hidden');
}

function setPlannerColFilterFromBtn(btn) {
  setPlannerColFilter(+btn.dataset.pi, +btn.dataset.bi, +btn.dataset.ci, btn.dataset.val);
}

function setPlannerColFilter(pi, bi, ci, val) {
  if (!state.plannerFilters) state.plannerFilters = {};
  const key = `${pi}-${bi}`;
  if (!state.plannerFilters[key]) state.plannerFilters[key] = {};
  if (val) state.plannerFilters[key][ci] = val;
  else delete state.plannerFilters[key][ci];
  renderPlannerTab();
}

function clearPlannerBlockFilters(pi, bi) {
  if (state.plannerFilters) delete state.plannerFilters[`${pi}-${bi}`];
  renderPlannerTab();
}

async function ctxDuplicatePlannerBlock() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  const src = state.planners[_ctxPi].blocks[_ctxBi];
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = pId();
  copy.header = src.header + ' (Copy)';
  state.planners[_ctxPi].blocks.splice(_ctxBi + 1, 0, copy);
  if (state.activeBlockIdx > _ctxBi) state.activeBlockIdx++;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function ctxDeletePlannerBlock() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  if (!confirm('Delete this block?')) return;
  state.planners[_ctxPi].blocks.splice(_ctxBi, 1);
  if (_ctxBi < state.activeBlockIdx) state.activeBlockIdx--;
  if (state.activeBlockIdx >= state.planners[_ctxPi].blocks.length) state.activeBlockIdx = Math.max(0, state.planners[_ctxPi].blocks.length - 1);
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

// ── Checklist block ─────────────────────────────────────────────────────────
async function ctxSetPlannerChecklist(type) {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  block.checklistType = type;
  if (type === 'simple') {
    if (!block.checklistItems) block.checklistItems = [];
    if (!block.checklistState) block.checklistState = {};
  } else {
    if (!block.checklistRows) block.checklistRows = [];
    if (!block.checklistCols) block.checklistCols = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
    if (!block.checklistState) block.checklistState = {};
  }
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function ctxRemovePlannerChecklist() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  if (!confirm('Remove checklist and restore table mode?')) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  delete block.checklistType;
  delete block.checklistItems;
  delete block.checklistRows;
  delete block.checklistCols;
  delete block.checklistState;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function ctxResetPlannerChecklist() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  if (!confirm('Uncheck all items in this checklist?')) return;
  state.planners[_ctxPi].blocks[_ctxBi].checklistState = {};
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

// ── Task Table block ─────────────────────────────────────────────────────────

async function ctxSetPlannerTaskTable() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  delete block.checklistType; delete block.checklistItems;
  delete block.checklistState; delete block.checklistRows;
  delete block.checklistCols; delete block.imageData;
  block.taskTable = true;
  block.taskRows  = block.taskRows || [];
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function ctxRemovePlannerTaskTable() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  if (!confirm('Remove task table and restore regular table?')) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  delete block.taskTable; delete block.taskRows;
  block.rows = block.rows || [mkRow('', '')];
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function ctxResetPlannerTasks() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  if (!confirm('Uncheck all tasks?')) return;
  const rows = state.planners[_ctxPi].blocks[_ctxBi].taskRows || [];
  rows.forEach(r => r.done = false);
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function addPlannerTaskRow(pi, bi) {
  const block = state.planners[pi].blocks[bi];
  if (!block.taskRows) block.taskRows = [];
  block.taskRows.push({ task: '', done: false, notes: '' });
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerTaskRow(pi, bi, ri) {
  state.planners[pi].blocks[bi].taskRows.splice(ri, 1);
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function togglePlannerTask(pi, bi, ri, checked) {
  state.planners[pi].blocks[bi].taskRows[ri].done = checked;
  await saveUserData({ planners: state.planners });
  // just update the row class without full re-render
  const trs = document.querySelectorAll(`#pbm-${pi}-${bi}`).length
    ? [] : document.querySelectorAll('.planner-task-table tbody tr');
  trs[ri]?.classList.toggle('ptask-done', checked);
}

async function updatePlannerTaskField(pi, bi, ri, field, value) {
  const row = state.planners[pi].blocks[bi].taskRows[ri];
  if (!row || row[field] === value) return;
  row[field] = value;
  await saveUserData({ planners: state.planners });
}

// Simple checklist
async function addPlannerCheckItem(pi, bi) {
  const name = prompt('Item name:');
  if (!name?.trim()) return;
  const block = state.planners[pi].blocks[bi];
  if (!block.checklistItems) block.checklistItems = [];
  if (block.checklistItems.includes(name.trim())) { showToast('Already exists'); return; }
  block.checklistItems.push(name.trim());
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerCheckItem(pi, bi, item) {
  const block = state.planners[pi].blocks[bi];
  block.checklistItems = (block.checklistItems || []).filter(i => i !== item);
  if (block.checklistState) delete block.checklistState[item];
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function togglePlannerCheckItem(pi, bi, item, val) {
  const block = state.planners[pi].blocks[bi];
  if (!block.checklistState) block.checklistState = {};
  if (val) block.checklistState[item] = true;
  else delete block.checklistState[item];
  await saveUserData({ planners: state.planners });
}

// Grid checklist
async function addPlannerGridRow(pi, bi) {
  const name = prompt('Row / Activity name:');
  if (!name?.trim()) return;
  const block = state.planners[pi].blocks[bi];
  if (!block.checklistRows) block.checklistRows = [];
  block.checklistRows.push(name.trim());
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerGridRow(pi, bi, ri) {
  const block = state.planners[pi].blocks[bi];
  if (block.checklistState) delete block.checklistState[ri];
  // Re-index state after removal
  const newState = {};
  Object.entries(block.checklistState || {}).forEach(([k, v]) => {
    const idx = parseInt(k);
    if (idx < ri) newState[k] = v;
    else if (idx > ri) newState[idx - 1] = v;
  });
  block.checklistRows.splice(ri, 1);
  block.checklistState = newState;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function updatePlannerGridColName(pi, bi, ci, val) {
  if (!val.trim()) return;
  state.planners[pi].blocks[bi].checklistCols[ci] = val.trim();
  await saveUserData({ planners: state.planners });
}

async function addPlannerGridCol(pi, bi) {
  const name = prompt('Column name:');
  if (!name?.trim()) return;
  const block = state.planners[pi].blocks[bi];
  if (!block.checklistCols) block.checklistCols = [];
  block.checklistCols.push(name.trim());
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerGridCol(pi, bi, ci) {
  const block = state.planners[pi].blocks[bi];
  block.checklistCols.splice(ci, 1);
  // Re-index col state in each row
  const st = block.checklistState || {};
  Object.keys(st).forEach(ri => {
    const row = st[ri] || {};
    const newRow = {};
    Object.entries(row).forEach(([k, v]) => {
      const idx = parseInt(k);
      if (idx < ci) newRow[k] = v;
      else if (idx > ci) newRow[idx - 1] = v;
    });
    st[ri] = newRow;
  });
  block.checklistState = st;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function togglePlannerGridCell(pi, bi, ri, ci, val) {
  const block = state.planners[pi].blocks[bi];
  if (!block.checklistState) block.checklistState = {};
  if (!block.checklistState[ri]) block.checklistState[ri] = {};
  if (val) block.checklistState[ri][ci] = true;
  else delete block.checklistState[ri][ci];
  await saveUserData({ planners: state.planners });
}

async function ctxTogglePlannerImage() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  if (block.imageData) {
    if (!confirm('Remove image from this block?')) return;
    delete block.imageData;
    await saveUserData({ planners: state.planners });
    renderPlannerTab();
  } else {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = e => onPlannerImageChange(e, _ctxPi, _ctxBi);
    input.click();
  }
}

async function onPlannerImageChange(e, pi, bi) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async ev => {
    state.planners[pi].blocks[bi].imageData = ev.target.result;
    await saveUserData({ planners: state.planners });
    renderPlannerTab();
  };
  reader.readAsDataURL(file);
}

async function savePlannerImgNotes(pi, bi, val) {
  state.planners[pi].blocks[bi].imageNotes = val;
  await saveUserData({ planners: state.planners });
}

function exportPlannerToExcel() {
  const planner = state.planners[state.activePlannerIdx];
  if (!planner) return;
  const wsData = [];
  planner.blocks.forEach((block, bi) => {
    if (bi > 0) wsData.push([]);
    wsData.push([block.header || 'Block']);
    wsData.push(block.cols || []);
    (block.rows || []).forEach(row => {
      wsData.push((block.cols || []).map((_, ci) => row['c' + ci] || ''));
    });
  });
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, planner.name.slice(0, 31));
  XLSX.writeFile(wb, `${planner.name}.xlsx`);
}

async function addPlannerRow(pi, bi) {
  const block  = state.planners[pi].blocks[bi];
  const newRow = {};
  block.cols.forEach((_, i) => { newRow['c' + i] = ''; });
  block.rows.push(newRow);
  if (block.rowTabs) block.activeRowTab = block.rows.length - 1;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerRow(pi, bi, ri) {
  const block = state.planners[pi].blocks[bi];
  block.rows.splice(ri, 1);
  if (block.rowTabs && block.activeRowTab >= ri) block.activeRowTab = Math.max(0, block.activeRowTab - 1);
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function insertPlannerRowBefore(pi, bi, ri) {
  const block  = state.planners[pi].blocks[bi];
  const newRow = {};
  block.cols.forEach((_, i) => { newRow['c' + i] = ''; });
  block.rows.splice(ri, 0, newRow);
  if (block.rowTabs && block.activeRowTab >= ri) block.activeRowTab++;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

function switchPlannerRowTab(pi, bi, ri) {
  state.planners[pi].blocks[bi].activeRowTab = ri;
  renderPlannerTab();
}

async function ctxToggleRowTabs() {
  hidePlannerBlockMenu();
  if (_ctxPi === null || _ctxBi === null) return;
  const block = state.planners[_ctxPi].blocks[_ctxBi];
  block.rowTabs = !block.rowTabs;
  if (block.rowTabs && block.activeRowTab == null) block.activeRowTab = 0;
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function addPlannerColumn(pi, bi) {
  const block  = state.planners[pi].blocks[bi];
  const newIdx = block.cols.length;
  block.cols.push('Column ' + (newIdx + 1));
  block.rows.forEach(row => { row['c' + newIdx] = ''; });
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function insertPlannerColumnBefore(pi, bi, ci) {
  const block  = state.planners[pi].blocks[bi];
  block.cols.splice(ci, 0, 'Column ' + (ci + 1));
  if (block.colWidths) block.colWidths.splice(ci, 0, undefined);
  const newLen = block.cols.length;
  block.rows.forEach(row => {
    for (let i = newLen - 1; i > ci; i--) row['c' + i] = row['c' + (i - 1)];
    row['c' + ci] = '';
  });
  if (state.plannerFilters) delete state.plannerFilters[`${pi}-${bi}`];
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

async function removePlannerColumn(pi, bi, ci) {
  const block = state.planners[pi].blocks[bi];
  if (block.cols.length <= 1) return;
  block.cols.splice(ci, 1);
  if (block.colWidths) block.colWidths.splice(ci, 1);
  block.rows.forEach(row => {
    for (let i = ci; i < block.cols.length; i++) row['c' + i] = row['c' + (i + 1)] || '';
    delete row['c' + block.cols.length];
  });
  if (state.plannerFilters) delete state.plannerFilters[`${pi}-${bi}`];
  await saveUserData({ planners: state.planners });
  renderPlannerTab();
}

let _colResize = null;

function startPlannerColResize(e, pi, bi, ci) {
  e.preventDefault();
  const th = e.target.closest('th');
  _colResize = { pi, bi, ci, th, startX: e.clientX, startWidth: th.offsetWidth };
  document.addEventListener('mousemove', movePlannerColResize);
  document.addEventListener('mouseup', endPlannerColResize);
}

function movePlannerColResize(e) {
  if (!_colResize) return;
  const newWidth = Math.max(50, _colResize.startWidth + (e.clientX - _colResize.startX));
  _colResize.th.style.width = newWidth + 'px';
  _colResize.th.style.minWidth = newWidth + 'px';
}

async function endPlannerColResize() {
  document.removeEventListener('mousemove', movePlannerColResize);
  document.removeEventListener('mouseup', endPlannerColResize);
  if (!_colResize) return;
  const { pi, bi, ci, th } = _colResize;
  _colResize = null;
  const block = state.planners[pi].blocks[bi];
  if (!block.colWidths) block.colWidths = [];
  block.colWidths[ci] = th.style.width;
  await saveUserData({ planners: state.planners });
}

function updatePlannerBlockHeader(pi, bi, value) {
  state.planners[pi].blocks[bi].header = value;
  schedulePlannerSave();
}

function updatePlannerColName(pi, bi, ci, value) {
  state.planners[pi].blocks[bi].cols[ci] = value;
  schedulePlannerSave();
}

function updatePlannerCell(pi, bi, ri, ci, value) {
  state.planners[pi].blocks[bi].rows[ri]['c' + ci] = value;
  schedulePlannerSave();
}

// ══════════════════════════════════════════════════════════════════════════
//  DIET TAB
// ══════════════════════════════════════════════════════════════════════════

const DIET_MODELS = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];
const DIET_CIRC  = 2 * Math.PI * 52; // ≈ 326.73

// ── Settings ───────────────────────────────────────────────────────────────

async function loadDietSettings() {
  const ud = await getUserData();
  state.dietSettings = {
    geminiApiKey:  ud.dietGeminiKey     || '',
    calorieTarget: ud.dietCalorieTarget || 0,
    proteinTarget: ud.dietProteinTarget || 0,
    regimenMode:   ud.regimenMode       || null,
  };
  return state.dietSettings;
}

async function saveDietSettings() {
  const key      = document.getElementById('diet-gemini-key').value.trim();
  const calGoal  = parseInt(document.getElementById('diet-calorie-target').value, 10) || 0;
  const pGoal    = parseInt(document.getElementById('diet-protein-target').value, 10) || 0;
  if (!key) { showToast('Enter a Gemini API key'); return; }
  await saveUserData({ dietGeminiKey: key, dietCalorieTarget: calGoal, dietProteinTarget: pGoal });
  if (!state.dietSettings) state.dietSettings = {};
  Object.assign(state.dietSettings, { geminiApiKey: key, calorieTarget: calGoal, proteinTarget: pGoal });
  showToast('Diet settings saved');
}

function toggleGeminiKeyVisibility() {
  const inp = document.getElementById('diet-gemini-key');
  const btn = document.getElementById('diet-key-toggle');
  if (inp.type === 'password') { inp.type = 'text';     btn.textContent = 'Hide'; }
  else                         { inp.type = 'password'; btn.textContent = 'Show'; }
}

async function populateDietSettingsFields() {
  const ud   = await getUserData();
  const keyEl = document.getElementById('diet-gemini-key');
  const tgtEl = document.getElementById('diet-calorie-target');
  const pTgtEl = document.getElementById('diet-protein-target');
  if (keyEl) keyEl.value = ud.dietGeminiKey     || '';
  if (tgtEl) tgtEl.value = ud.dietCalorieTarget || '';
  if (pTgtEl) pTgtEl.value = ud.dietProteinTarget || '';

  const proEl     = document.getElementById('reg-mode-radio-pro');
  const proPlusEl = document.getElementById('reg-mode-radio-proplus');
  const normalEl  = document.getElementById('reg-mode-radio-normal');
  if (normalEl) normalEl.checked = ud.regimenMode === 'normal';
  const customEl  = document.getElementById('reg-mode-radio-custom');
  if (customEl) customEl.checked = ud.regimenMode === 'custom';
  if (proEl)     proEl.checked     = ud.regimenMode === 'pro';
  if (proPlusEl) proPlusEl.checked = ud.regimenMode === 'pro+';
}

// ── Gemini AI ──────────────────────────────────────────────────────────────

function dietSleep(ms) { return new Promise(r => setTimeout(r, ms)); }

const GEMINI_TIMEOUT_S = 30;

async function callGemini(promptText) {
  const key = state.dietSettings?.geminiApiKey;
  if (!key) throw new Error('Gemini API key not configured in Diet Settings.');
  const errors = [];
  for (let mi = 0; mi < DIET_MODELS.length; mi++) {
    const model = DIET_MODELS[mi];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_S * 1000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: promptText }] }],
            generationConfig: { temperature: 0.15, maxOutputTokens: 8192 }
          }),
          signal: controller.signal
        }
      );
      if (!res.ok) {
        const errTxt = await res.text();
        let msg = errTxt;
        try { msg = JSON.parse(errTxt).error.message; } catch {}
        errors.push(`${model}: error ${res.status}: ${msg}`);
        if (mi < DIET_MODELS.length - 1) await dietSleep(800);
        continue;
      }
      const json = await res.json();
      return json.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } catch (e) {
      errors.push(`${model}: ${e.name === 'AbortError' ? `timed out after ${GEMINI_TIMEOUT_S}s` : e.message}`);
      if (mi < DIET_MODELS.length - 1) await dietSleep(1000);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('All Gemini models failed.\n' + errors.join('\n'));
}

async function parseFoodWithAI(text) {
  const prompt = `You are a nutrition expert. Parse the food description below and return ONLY a JSON array.

Rules:
- Do NOT split compound food names (e.g. "paneer butter masala" stays as one item)
- Split ONLY at commas or "and"/"&" between clearly distinct foods
- Extract quantity from input (default 1 if not specified)
- CRITICAL: all _per_unit fields must be for EXACTLY 1 unit (1 piece, 1 bowl, 1 g, 1 ml, etc.)
- If unit is "g" or "ml": calories_per_unit = calories in 1 gram or 1 ml (e.g. rice = 1.3 kcal/g, so calories_per_unit=1.3)
- If unit is "piece/bowl/cup/serving": calories_per_unit = calories in that one item
- Example: "200g paneer butter masala" → quantity=200, unit="g", calories_per_unit=1.5 (NOT 300)
- Example: "2 chapathi" → quantity=2, unit="piece", calories_per_unit=90 (for 1 chapathi)
- CRITICAL: when "quarter/half/full" describes a standard whole-chicken menu portion (e.g. "quarter tandoori chicken", "half chicken tandoori", "full chicken"), that is the food's NAME and serving size — set quantity=1, unit="piece". Do NOT treat "quarter/half" as a 0.25/0.5 multiplier of some smaller generic "1 piece" reference. Use these exact anchor values (sourced from published tandoori chicken nutrition data, not a guess): quarter chicken (tandoori/grilled) = 250g, 350 kcal, 35g protein, 20g fat, 5g carbs; half chicken = 500g, 700 kcal, 70g protein, 40g fat, 10g carbs; full chicken = 1000g, 1400 kcal, 140g protein, 80g fat, 20g carbs.
- Use realistic average values for Indian and common foods

Food input: "${text}"

Return ONLY valid JSON array, no markdown, no explanation:
[{"name":"<name>","quantity":<number>,"unit":"<piece|cup|bowl|slice|serving|g|ml>","calories_per_unit":<number>,"protein_g_per_unit":<number>,"carbs_g_per_unit":<number>,"fat_g_per_unit":<number>,"fibre_g_per_unit":<number>}]`;

  const raw = await callGemini(prompt);
  const cleaned = raw.replace(/```json\s*/gi, '').replace(/```\s*/gi, '').trim();

  // 1. Full parse
  try { return JSON.parse(cleaned); } catch {}

  // 2. Extract complete [...] block
  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) { try { return JSON.parse(arrMatch[0]); } catch {} }

  // 3. Truncated response — extract every complete {...} object inside the array
  const objMatches = [...cleaned.matchAll(/\{[^{}]*\}/g)].map(m => {
    try { return JSON.parse(m[0]); } catch { return null; }
  }).filter(Boolean);
  if (objMatches.length) return objMatches;

  throw new Error('AI returned unparseable response: ' + cleaned.slice(0, 200));
}

// ── Error modal ────────────────────────────────────────────────────────────

let _dietLastError = null;

function showDietError(err, context) {
  _dietLastError = {
    message:     err.message || String(err),
    provider:    'Gemini',
    modelsTried: DIET_MODELS.join(', '),
    timestamp:   new Date().toISOString(),
    context:     context || '',
    stack:       err.stack || '',
  };
  document.getElementById('diet-error-body').textContent =
    `Error: ${_dietLastError.message}\n\n` +
    `Provider: ${_dietLastError.provider}\n` +
    `Models tried: ${_dietLastError.modelsTried}\n` +
    `Time: ${_dietLastError.timestamp}\n` +
    (_dietLastError.context ? `Context: ${_dietLastError.context}\n` : '') +
    (_dietLastError.stack ? `\nStack:\n${_dietLastError.stack}` : '');
  document.getElementById('diet-error-modal').classList.remove('hidden');
}

function closeDietErrorModal() {
  document.getElementById('diet-error-modal').classList.add('hidden');
}

async function copyDietError() {
  if (!_dietLastError) return;
  await navigator.clipboard.writeText(JSON.stringify(_dietLastError, null, 2));
  showToast('Error details copied');
}

// ── Calorie target ─────────────────────────────────────────────────────────

function getCalorieTarget() {
  const s = state.dietSettings;
  return (s?.calorieTarget > 0) ? s.calorieTarget : 2000;
}

function getProteinTarget() {
  const s = state.dietSettings;
  return (s?.proteinTarget > 0) ? s.proteinTarget : 40;
}

// ── Date label ─────────────────────────────────────────────────────────────

function formatDietDateLabel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt  = new Date(y, m - 1, d);
  const DAY = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
  const MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  return `${DAY[dt.getDay()]}, ${MON[m-1]} ${d}`;
}

function dietCalcTotals(foods) {
  let kcal = 0, protein = 0, carbs = 0, fat = 0, fibre = 0;
  for (const f of foods) {
    const q = f.quantity || 1;
    kcal    += (f.calories_per_unit  || 0) * q;
    protein += (f.protein_g_per_unit || 0) * q;
    carbs   += (f.carbs_g_per_unit   || 0) * q;
    fat     += (f.fat_g_per_unit     || 0) * q;
    fibre   += (f.fibre_g_per_unit   || 0) * q;
  }
  return {
    kcal:    Math.round(kcal),
    protein: Math.round(protein * 10) / 10,
    carbs:   Math.round(carbs   * 10) / 10,
    fat:     Math.round(fat     * 10) / 10,
    fibre:   Math.round(fibre   * 10) / 10,
  };
}

// ══════════════════════════════════════════════════════════════════════════
//  REGIMEN TAB
// ══════════════════════════════════════════════════════════════════════════
// Reuses the Diet tab's Gemini key/calorie target (state.dietSettings), callGemini,
// parseFoodWithAI, dietCalcTotals, DIET_CIRC and getCalorieTarget — same underlying
// nutrition pipeline, separate day-log ("regimen_months") and its own UI ids/state.

// Foods matching a name in this list count toward "Protein (sources)". Seeded into
// Firestore (app_config/regimen) the first time it's read, then managed from the
// Admin tab — edits there apply to every user, since it's a shared config doc.
const REG_PROTEIN_SOURCES_SEED = [
  'Egg', 'Egg white', 'Chicken', 'Chicken breast', 'Chicken thigh', 'Seer fish', 'Rohu', 'Salmon',
  'Tuna', 'Prawns', 'Chickpeas', 'Rajma', 'Moong dal', 'Masoor dal', 'Black chana',
  'Horse gram', 'Kollu', 'Roasted chana', 'Peanuts', 'Paneer', 'Greek yogurt',
  'Milk', 'Soya chunks', 'Tofu', 'Oats', 'Wheat bread', 'Whey protein', 'Whey isolate',
];

function regConfigRef() {
  return db.collection('app_config').doc('regimen');
}

async function getRegProteinSources() {
  if (state.regProteinSources) return state.regProteinSources;
  try {
    const doc = await regConfigRef().get();
    if (doc.exists && Array.isArray(doc.data().proteinSources)) {
      state.regProteinSources = doc.data().proteinSources;
      return state.regProteinSources;
    }
  } catch (e) {
    console.error('getRegProteinSources: read failed, falling back to seed list', e);
  }
  // Either the doc doesn't exist yet or the read failed (e.g. security rules)
  // — fall back to the built-in seed so the tab still renders either way.
  state.regProteinSources = [...REG_PROTEIN_SOURCES_SEED];
  if (isAdmin()) {
    try {
      await regConfigRef().set({ proteinSources: state.regProteinSources }, { merge: true });
    } catch (e) {
      console.error('getRegProteinSources: seeding app_config/regimen failed', e);
    }
  }
  return state.regProteinSources;
}

async function saveRegProteinSources(list) {
  state.regProteinSources = list;
  await regConfigRef().set({ proteinSources: list }, { merge: true });
}

// ── Firestore ──────────────────────────────────────────────────────────────

function regMonthRef(month) {
  return db.collection('users').doc(state.user.uid).collection('regimen_months').doc(month);
}

async function getRegMonthData(month) {
  if (state.regMonthCache[month]) return state.regMonthCache[month];
  const doc  = await regMonthRef(month).get();
  const data = doc.exists ? doc.data() : { days: {} };
  if (!data.days) data.days = {};
  state.regMonthCache[month] = data;
  return data;
}

async function saveRegMonthData(month, data) {
  await regMonthRef(month).set(data);
  state.regMonthCache[month] = data;
}

function regDayState(mData, dateStr) {
  if (!mData.days[dateStr]) mData.days[dateStr] = {};
  const d = mData.days[dateStr];
  if (!d.foods)    d.foods    = [];
  if (!d.workouts) d.workouts = [];
  if (!d.junk)     d.junk     = null;
  if (!d.mode)     d.mode     = state.dietSettings?.regimenMode || 'pro+';
  if (!d.summary)  d.summary  = '';
  return d;
}

// ── Tab load ───────────────────────────────────────────────────────────────

async function loadRegimenTab() {
  await loadDietSettings();
  await getRegProteinSources();
  const { geminiApiKey, regimenMode } = state.dietSettings || {};
  const gate    = document.getElementById('regimen-gate');
  const content = document.getElementById('regimen-content');
  const gateMsg = document.getElementById('regimen-gate-msg');
  if (!geminiApiKey) {
    if (gateMsg) gateMsg.innerHTML = 'Enter your <strong>Gemini API key</strong> in Settings → Diet Settings to enable the Diet tab.';
    gate.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }
  if (!regimenMode) {
    if (gateMsg) gateMsg.innerHTML = 'Select your <strong>Regimen Mode</strong> (Pro, Pro+, Normal or Custom) in Settings → Regimen Mode to enable the Diet tab.';
    gate.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }
  gate.classList.add('hidden');
  content.classList.remove('hidden');
  state.regMonthCache = {}; // food may have been logged on another device
  await renderRegDay(state.regDate);
  await loadHealthLogs();
}

// ── Day rendering ──────────────────────────────────────────────────────────

async function renderRegDay(dateStr) {
  const month  = dateStr.slice(0, 7);
  const mData  = await getRegMonthData(month);
  const day    = regDayState(mData, dateStr);
  const target = getCalorieTarget();

  document.getElementById('reg-date-label').textContent = formatDietDateLabel(dateStr);
  renderRegSummaryRing(day.foods, target);
  renderRegFoodCards(day.foods, dateStr);
  renderRegGraphButton(day, dateStr);
  document.getElementById('reg-food-save-row')?.classList.add('hidden');
  renderRegWorkoutGrid();
  renderRegWorkoutList(day.workouts, dateStr);
  renderRegJunkButtons(day.junk);
  document.getElementById('reg-summary-text').value = day.summary || '';
  document.getElementById('reg-calcheck-textarea').value = day.calorieCheck || '';
  await recalcRegSummary();
}

function renderRegSummaryRing(foods, target) {
  const t   = dietCalcTotals(foods);
  const pct = target > 0 ? t.kcal / target : 0;

  const offset = DIET_CIRC * (1 - Math.min(pct, 1));
  const ringEl = document.getElementById('reg-ring-progress');
  ringEl.style.strokeDashoffset = offset;
  let ringColor = '#C8FF00';
  if      (pct >= 1)    ringColor = '#F87171';
  else if (pct >= 0.75) ringColor = '#F59E0B';
  ringEl.style.stroke = ringColor;

  const card = document.querySelector('#regimen-content .diet-summary-card');
  card?.classList.remove('diet-bg-success', 'diet-bg-over');
  if (t.kcal > 0 && pct < 1) card?.classList.add('diet-bg-success');
  else if (t.kcal > 0 && pct >= 1) card?.classList.add('diet-bg-over');

  document.getElementById('reg-consumed-num').textContent = t.kcal;
  document.getElementById('reg-target-num').textContent   = target;
  document.getElementById('reg-total-kcal').textContent   = t.kcal;
  document.getElementById('reg-protein').textContent = t.protein + 'g';
  document.getElementById('reg-carbs').textContent   = t.carbs   + 'g';
  document.getElementById('reg-fat').textContent     = t.fat     + 'g';
  document.getElementById('reg-fibre').textContent   = t.fibre   + 'g';

  const sourceGrams = regCalcProteinFromSources(foods);
  document.getElementById('reg-protein-source').textContent =
    (state.regProteinSources || []).length ? sourceGrams + 'g' : '—';

  renderRegWarning(pct, t.kcal, target);
}

function renderRegWarning(pct, kcal, target) {
  const banner = document.getElementById('reg-warning-banner');
  if (pct >= 1) {
    banner.className = 'diet-warning diet-warning-red';
    banner.textContent = `⚠️ You've hit your ${target} kcal daily target!`;
  } else if (pct >= 0.75) {
    banner.className = 'diet-warning diet-warning-yellow';
    banner.textContent = `ℹ️ You're at ${Math.round(pct * 100)}% of your daily target`;
  } else {
    banner.className = 'diet-warning hidden';
  }
}

// Placeholder: sums protein only from foods whose name matches REG_PROTEIN_SOURCES.
// Returns 0 (UI shows "—") until that list is supplied.
// Singular/plural mismatches (food "Prawn" vs source "Prawns") would otherwise miss —
// strip a trailing 's' from both sides before comparing.
function regNormalizeProteinTerm(s) {
  return (s || '').toLowerCase().trim().replace(/s$/, '');
}

function regIsProteinSource(food) {
  const name = regNormalizeProteinTerm(food.name || '');
  return (state.regProteinSources || []).some(src => name.includes(regNormalizeProteinTerm(src)));
}

function regFoodProteinPP(food) {
  return regIsProteinSource(food) ? Math.round((food.protein_g_per_unit || 0) * (food.quantity || 1) * 10) / 10 : 0;
}

function regCalcProteinFromSources(foods) {
  if (!(state.regProteinSources || []).length) return 0;
  let grams = 0;
  for (const f of foods) grams += regFoodProteinPP(f);
  return Math.round(grams * 10) / 10;
}

// ── Food cards ─────────────────────────────────────────────────────────────

// A day's food counts in the calorie graph only once it's marked complete with
// "Add to graph", so half-entered days aren't read as low calories (the mode grid doesn't wait for it). Earlier days always count.
const REG_GRAPH_FROM = '2026-12-01';

function regFoodInGraph(day, dateStr) {
  return dateStr < REG_GRAPH_FROM || !!day?.inGraph;
}

// The day's kcal for graphs, or null when there's none or it isn't added
function regGraphKcal(day, dateStr) {
  if (!regFoodInGraph(day, dateStr)) return null;
  return dietCalcTotals(day?.foods || []).kcal || null;
}

function renderRegGraphButton(day, dateStr) {
  document.getElementById('reg-graph-row')?.classList.toggle('hidden', !day.foods.length || dateStr < REG_GRAPH_FROM);
  const btn  = document.getElementById('reg-graph-btn');
  const note = document.getElementById('reg-graph-note');
  if (!btn || !note) return;
  btn.className    = day.inGraph ? 'btn-secondary' : 'btn-primary';
  btn.textContent  = day.inGraph ? 'Remove from graph' : 'Add to graph';
  note.textContent = day.inGraph ? '✓ Added to graph' : 'Not in graph yet. Add once all food is entered.';
}

async function toggleRegGraph() {
  const dateStr = state.regDate;
  const btn     = document.getElementById('reg-graph-btn');
  const mData   = await getRegMonthData(dateStr.slice(0, 7));
  const day     = regDayState(mData, dateStr);
  const prev    = !!day.inGraph;
  btn.disabled  = true;
  day.inGraph   = !prev;
  try {
    await saveRegMonthData(dateStr.slice(0, 7), mData);
    showToast(prev ? 'Removed from graph' : 'Added to graph');
  } catch (e) {
    day.inGraph = prev;
    console.error('Graph save failed', e);
    showToast('Could not save, try again');
  } finally {
    btn.disabled = false;
  }
  // Not a full day render: that would drop unsaved quantity edits
  if (state.regDate === dateStr) renderRegGraphButton(day, dateStr);
  await renderWeightViews();
}

function renderRegFoodCards(foods, dateStr) {
  const list = document.getElementById('reg-food-list');
  if (!foods.length) {
    list.innerHTML = '<div class="diet-empty">Nothing logged yet — add your first meal</div>';
    return;
  }
  const ds = escHtml(dateStr);
  const rows = foods.map(f => {
    const q       = f.quantity || 1;
    const kcal    = Math.round((f.calories_per_unit  || 0) * q);
    const protein = Math.round((f.protein_g_per_unit || 0) * q * 10) / 10;
    const carbs   = Math.round((f.carbs_g_per_unit   || 0) * q * 10) / 10;
    const fat     = Math.round((f.fat_g_per_unit     || 0) * q * 10) / 10;
    const pp      = regFoodProteinPP(f);
    return `<tr id="reg-card-${f.id}" class="${pp ? 'reg-pp-row' : ''}">
  <td class="col-name">${escHtml(f.name)}</td>
  <td class="col-time">${escHtml(f.logged_at || '')}</td>
  <td class="col-qty">
    <input class="diet-qty-input" type="number" value="${q}" min="0.5" step="0.5"
           oninput="markRegFoodDirty()">
    <span class="diet-qty-unit">${escHtml(f.unit || '')}</span>
  </td>
  <td class="col-kcal">${kcal}</td>
  <td class="col-num">${protein}g</td>
  <td class="col-num">${carbs}g</td>
  <td class="col-num">${fat}g</td>
  <td class="col-num reg-pp-cell">${pp ? pp + 'g' : '—'}</td>
  <td><button class="diet-food-del" onclick="deleteRegFood('${ds}','${f.id}')">×</button></td>
</tr>`;
  }).join('');
  const totals = foods.reduce((t, f) => {
    const q = f.quantity || 1;
    t.kcal    += Math.round((f.calories_per_unit  || 0) * q);
    t.protein += (f.protein_g_per_unit || 0) * q;
    t.carbs   += (f.carbs_g_per_unit   || 0) * q;
    t.fat     += (f.fat_g_per_unit     || 0) * q;
    t.pp      += regFoodProteinPP(f);
    return t;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0, pp: 0 });
  list.innerHTML = `<table class="diet-food-table">
  <thead><tr>
    <th>FOOD</th><th>TIME</th><th>QTY</th>
    <th>KCAL</th><th>P</th><th>C</th><th>F</th><th>PP</th><th></th>
  </tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr class="diet-total-row">
    <td colspan="3"><span class="diet-total-label">TOTAL</span></td>
    <td class="col-kcal">${totals.kcal}</td>
    <td class="col-num">${Math.round(totals.protein * 10) / 10}g</td>
    <td class="col-num">${Math.round(totals.carbs * 10) / 10}g</td>
    <td class="col-num">${Math.round(totals.fat * 10) / 10}g</td>
    <td class="col-num">${Math.round(totals.pp * 10) / 10}g</td>
    <td></td>
  </tr></tfoot>
</table>`;
}

function markRegFoodDirty() {
  document.getElementById('reg-food-save-row')?.classList.remove('hidden');
}

async function saveRegFoodQtyChanges() {
  const dateStr = state.regDate;
  const inputs  = document.querySelectorAll('#reg-food-list .diet-qty-input');
  if (!inputs.length) return;
  const month = dateStr.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, dateStr);
  let changed = false;
  inputs.forEach(inp => {
    const row = inp.closest('tr');
    const id  = row?.id?.replace('reg-card-', '');
    if (!id) return;
    const item = day.foods.find(f => f.id === id);
    if (item) {
      const newQty = parseFloat(inp.value) || 0.5;
      if (Math.abs((item.quantity || 1) - newQty) > 0.001) { item.quantity = newQty; changed = true; }
    }
  });
  if (changed) {
    await saveRegMonthData(month, mData);
    await renderRegDay(dateStr);
    showToast('Saved');
  } else {
    document.getElementById('reg-food-save-row')?.classList.add('hidden');
  }
}

// ── Log food ───────────────────────────────────────────────────────────────

async function logRegFood() {
  const inp  = document.getElementById('reg-food-input');
  const text = inp.value.trim();
  if (!text) return;

  const spinner = document.getElementById('reg-ai-spinner');
  const sendBtn = document.getElementById('reg-send-btn');
  if (sendBtn.disabled) return; // one request at a time
  spinner.classList.remove('hidden');
  sendBtn.disabled = true;

  try {
    const items = await parseFoodWithAI(text);
    if (!items?.length) { showToast('AI could not parse that — try again'); return; }

    const now   = new Date();
    const tTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const month = state.regDate.slice(0, 7);
    const mData = await getRegMonthData(month);
    const day   = regDayState(mData, state.regDate);

    const prevFoods = [...day.foods];
    for (const item of items) {
      day.foods.push({
        id:                 pId(),
        name:               (item.name             || 'Unknown').trim(),
        quantity:           parseFloat(item.quantity)            || 1,
        unit:               (item.unit              || 'serving').trim(),
        calories_per_unit:  parseFloat(item.calories_per_unit)  || 0,
        protein_g_per_unit: parseFloat(item.protein_g_per_unit) || 0,
        carbs_g_per_unit:   parseFloat(item.carbs_g_per_unit)   || 0,
        fat_g_per_unit:     parseFloat(item.fat_g_per_unit)     || 0,
        fibre_g_per_unit:   parseFloat(item.fibre_g_per_unit)   || 0,
        logged_at:          tTime,
      });
    }

    try {
      await saveRegMonthData(month, mData);
    } catch (e) {
      day.foods = prevFoods; // so a retry doesn't log it twice
      throw e;
    }
    // Cleared only once saved, so any failure leaves the text in the box to retry
    if (inp.value.trim() === text) inp.value = '';
    await renderRegDay(state.regDate);
    showToast('Logged: ' + items.map(i => i.name).join(', '));
  } catch (e) {
    showDietError(e, `Input: "${text}"`);
  } finally {
    spinner.classList.add('hidden');
    sendBtn.disabled = false;
  }
}

// Standalone lookup — unlike logRegFood, this doesn't save any food entries, it just prints
// each item's calorie estimate back into the same textarea the user typed into (and persists
// that result, like saveRegCalorieCheck, so it survives a reload without an extra click).
async function analyzeRegCalorieCheck() {
  const ta   = document.getElementById('reg-calcheck-textarea');
  const text = ta.value.trim();
  if (!text) { showToast('Type some foods first'); return; }

  const spinner = document.getElementById('reg-calcheck-spinner');
  spinner.classList.remove('hidden');
  ta.disabled = true;

  try {
    const items = await parseFoodWithAI(text);
    if (!items?.length) { showToast('AI could not parse that — try again'); return; }

    let total = 0;
    const lines = items.map(item => {
      const qty  = parseFloat(item.quantity) || 1;
      const cal  = Math.round(qty * (parseFloat(item.calories_per_unit) || 0));
      total += cal;
      const unit  = (item.unit || 'serving').trim();
      const qtyLabel = (unit === 'g' || unit === 'ml') ? `${qty}${unit}` : `${qty} ${unit}`;
      return `${item.name} (${qtyLabel}) — ${cal} kcal`;
    });
    lines.push('', `Total: ${total} kcal`);
    ta.value = lines.join('\n');
    await saveRegCalorieCheck(true);
  } catch (e) {
    showDietError(e, `Calorie Check input: "${text}"`);
  } finally {
    spinner.classList.add('hidden');
    ta.disabled = false;
  }
}

async function deleteRegFood(dateStr, id) {
  const month = dateStr.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, dateStr);
  day.foods   = day.foods.filter(f => f.id !== id);
  if (!day.foods.length) day.inGraph = false; // starting over needs adding again
  await saveRegMonthData(month, mData);
  await renderRegDay(dateStr);
}

// ── Voice input ────────────────────────────────────────────────────────────

let _regRecognition = null;
let _regMicActive   = false;

function regStartMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { showToast('Voice input not supported in this browser'); return; }
  if (_regMicActive) { _regRecognition?.stop(); return; }

  _regRecognition = new SR();
  _regRecognition.lang = 'en-IN';
  _regRecognition.interimResults = false;
  _regRecognition.maxAlternatives = 1;

  const micBtn = document.getElementById('reg-mic-btn');
  micBtn.classList.add('recording');
  _regMicActive = true;

  _regRecognition.onresult = e => {
    document.getElementById('reg-food-input').value = e.results[0][0].transcript;
  };
  _regRecognition.onend   = () => { micBtn.classList.remove('recording'); _regMicActive = false; };
  _regRecognition.onerror = () => { micBtn.classList.remove('recording'); _regMicActive = false; };
  _regRecognition.start();
}

// ── Workout log ────────────────────────────────────────────────────────────
// Minutes entered here are converted to hours and merged into the main
// Timesheet's fitnessBreakdown for the same date/category, so the Monthly
// tab's Fitness column and this Diet-tab log stay in sync in both directions.

function renderRegWorkoutGrid() {
  const grid = document.getElementById('reg-workout-grid');
  if (!grid) return;
  grid.innerHTML = FITNESS_LOG_SUBS.map(sub => `
    <div class="reg-workout-cell">
      <label for="reg-fit-${sub}">${escHtml(FITNESS_LABELS[sub] || sub)}</label>
      <input type="number" id="reg-fit-${sub}" class="reg-workout-min-input" min="0" step="1" placeholder="0">
    </div>`).join('');
}

function renderRegWorkoutList(workouts, dateStr) {
  const list = document.getElementById('reg-workout-list');
  if (!workouts.length) {
    list.innerHTML = '<div class="diet-empty">No workouts logged yet</div>';
    return;
  }
  const ds = escHtml(dateStr);
  list.innerHTML = workouts.map(w => `
    <div class="reg-workout-row">
      <span>${escHtml(FITNESS_LABELS[w.sub] ? `${FITNESS_LABELS[w.sub]} ${w.mins}min` : w.name)}</span>
      <button class="reg-workout-del" onclick="deleteRegWorkout('${ds}','${w.id}')">×</button>
    </div>`).join('');
}

async function logRegWorkoutMinutes() {
  const entries = FITNESS_LOG_SUBS
    .map(sub => ({ sub, mins: parseFloat(document.getElementById(`reg-fit-${sub}`)?.value) || 0 }))
    .filter(e => e.mins > 0);
  if (!entries.length) { showToast('Enter minutes for at least one workout'); return; }

  const dateStr = state.regDate;
  const month   = dateStr.slice(0, 7);

  const mainData = await getMonthData(month);
  migrateHiddenFitnessHours(mainData);
  if (!mainData.fitnessBreakdown) mainData.fitnessBreakdown = {};
  if (!mainData.fitnessBreakdown[dateStr]) mainData.fitnessBreakdown[dateStr] = {};
  let addedHrs = 0;
  entries.forEach(({ sub, mins }) => {
    const hrs = Math.round((mins / 60) * 100) / 100;
    addedHrs += hrs;
    mainData.fitnessBreakdown[dateStr][sub] = Math.round(((mainData.fitnessBreakdown[dateStr][sub] || 0) + hrs) * 100) / 100;
  });
  syncFitnessTotal(mainData, dateStr);
  addToRenamedFitnessColumn(mainData, dateStr, addedHrs);
  await saveMonthData(month, mainData);

  const regData = await getRegMonthData(month);
  const day = regDayState(regData, dateStr);
  entries.forEach(({ sub, mins }) => {
    day.workouts.push({ id: pId(), name: `${FITNESS_LABELS[sub] || sub} ${mins}min`, sub, mins });
  });
  await saveRegMonthData(month, regData);

  renderRegWorkoutGrid();
  renderRegWorkoutList(day.workouts, dateStr);
  await recalcRegSummary();
  const hasFitnessCol = (mainData.categories || []).some(c => /fitness/i.test(c.category));
  showToast(hasFitnessCol ? 'Workout logged' : 'Workout logged, but this month has no Fitness column in the Monthly tab');
}

async function deleteRegWorkout(dateStr, id) {
  const month = dateStr.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, dateStr);
  const removed = day.workouts.find(w => w.id === id);
  day.workouts = day.workouts.filter(w => w.id !== id);
  await saveRegMonthData(month, mData);

  if (removed && removed.sub && FITNESS_SUBS.includes(removed.sub)) {
    const hrs = Math.round(((removed.mins || 0) / 60) * 100) / 100;
    const mainData = await getMonthData(month);
    migrateHiddenFitnessHours(mainData);
    const prev = mainData.fitnessBreakdown?.[dateStr]?.[removed.sub] || 0;
    if (prev > 0) {
      const next = Math.max(0, Math.round((prev - hrs) * 100) / 100);
      if (next > 0) mainData.fitnessBreakdown[dateStr][removed.sub] = next;
      else delete mainData.fitnessBreakdown[dateStr][removed.sub];
      syncFitnessTotal(mainData, dateStr);
      addToRenamedFitnessColumn(mainData, dateStr, -(prev - next));
      await saveMonthData(month, mainData);
    }
  }

  renderRegWorkoutList(day.workouts, dateStr);
  await recalcRegSummary();
}

// ── Junk toggle ────────────────────────────────────────────────────────────

function renderRegJunkButtons(junk) {
  document.getElementById('reg-junk-yes')?.classList.toggle('active-yes', junk === 'yes');
  document.getElementById('reg-junk-no')?.classList.toggle('active-no', junk === 'no');
}

async function setRegJunk(val) {
  const month = state.regDate.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, state.regDate);
  day.junk    = val;
  await saveRegMonthData(month, mData);
  renderRegJunkButtons(val);
  await recalcRegSummary();
}

// ── Pro / Pro+ / Normal mode & summary ──────────────────────────────────────────────
// Mode is a global per-user setting (Settings → Regimen Mode), not chosen per day.

const REG_MODE_LABELS = { pro: 'Pro', 'pro+': 'Pro+', normal: 'Normal', custom: 'Custom' };

// Custom mode works the day's level out from what was logged, with these fixed limits.
const REG_CUSTOM_PROTEIN = 40;   // grams from protein sources, at least
const REG_CUSTOM_KCAL    = 1800; // must stay under

// 'normal', 'pro', 'pro+', or null when no workout was logged
function regCalcMode(d) {
  if (!(d.workouts || []).length) return null;
  const foods = d.foods || [];
  if (d.junk !== 'no' || regCalcProteinFromSources(foods) < REG_CUSTOM_PROTEIN) return 'normal';
  const kcal = dietCalcTotals(foods).kcal;
  return kcal > 0 && kcal < REG_CUSTOM_KCAL ? 'pro+' : 'pro';
}

// Normal and Custom: any workout is enough. Pro: + no junk and protein. Pro+: + calorie target.
function regDayMet(mode, junkOk, workoutOk, proteinOk, calorieOk) {
  if (mode === 'normal' || mode === 'custom') return workoutOk;
  return junkOk && workoutOk && proteinOk && (mode !== 'pro+' || calorieOk);
}

function renderRegModeLabel(mode) {
  const el = document.getElementById('reg-mode-label');
  if (el) el.textContent = REG_MODE_LABELS[mode] || '—';
}

async function saveRegimenMode(mode) {
  await saveUserData({ regimenMode: mode });
  if (!state.dietSettings) state.dietSettings = {};
  state.dietSettings.regimenMode = mode;
  showToast(`Regimen mode set to ${REG_MODE_LABELS[mode]}`);
  await renderRegDay(state.regDate);
}

async function saveRegSummaryEdit() {
  const text  = document.getElementById('reg-summary-text').value;
  const month = state.regDate.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, state.regDate);
  day.summary = text;
  await saveRegMonthData(month, mData);
}

async function saveRegCalorieCheck(silent) {
  const text  = document.getElementById('reg-calcheck-textarea').value;
  const month = state.regDate.slice(0, 7);
  const mData = await getRegMonthData(month);
  const day   = regDayState(mData, state.regDate);
  day.calorieCheck = text;
  await saveRegMonthData(month, mData);
  if (!silent) showToast('Calorie Check saved');
}

function shareRegSummaryToWhatsapp() {
  const text = document.getElementById('reg-summary-text').value.trim();
  if (!text) { showToast('Nothing to share yet'); return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

// Recomputes the auto-summary from today's tracked state and overwrites the textarea
// once all applicable conditions are met (Pro+ additionally requires the calorie target
// to be met; Pro drops that condition and the "Calorie Target met" line entirely).
// Read-only checklist of the day's mandatory conditions, so it's visible which ones are
// blocking the summary from populating even when it isn't fully met yet.
function renderRegConditions(mode, junkOk, workoutOk, proteinOk, calorieOk) {
  const el = document.getElementById('reg-conditions-status');
  if (!el) return;
  const rows = mode === 'custom' ? [
    ['Workout logged (Normal)', workoutOk],
    ['No junk food (Pro)', junkOk],
    [`Protein ${REG_CUSTOM_PROTEIN} g from sources (Pro)`, proteinOk],
    [`Calories below ${REG_CUSTOM_KCAL} (Pro+)`, calorieOk],
  ] : mode === 'normal' ? [['Workout logged', workoutOk]] : [
    ['No junk food', junkOk],
    ['Workout logged', workoutOk],
    ['Protein from sources', proteinOk],
  ];
  if (mode === 'pro+') rows.push(['Calorie target met', calorieOk]);
  el.innerHTML = rows.map(([label, ok]) => `
    <div class="reg-cond-row">
      <span>${escHtml(label)}</span>
      <span class="reg-cond-status ${ok ? 'met' : 'unmet'}">${ok ? 'Met' : 'Not met'}</span>
    </div>`).join('');
}

async function recalcRegSummary(force = false) {
  await _recalcRegSummary(force);
  await renderWeightViews();
}

async function _recalcRegSummary(force) {
  const dateStr = state.regDate;
  const month   = dateStr.slice(0, 7);
  const mData   = await getRegMonthData(month);
  const day     = regDayState(mData, dateStr);
  const target  = getCalorieTarget();
  const pTarget = getProteinTarget();
  const totals  = dietCalcTotals(day.foods);

  // Past days keep the mode they were done in, so switching modes can't change old results
  if (dateStr === todayStr()) day.mode = state.dietSettings?.regimenMode || day.mode || 'pro+';
  renderRegModeLabel(day.mode);

  const junkOk    = day.junk === 'no';
  const workoutOk = day.workouts.length > 0;
  const custom    = day.mode === 'custom';
  const proteinOk = (state.regProteinSources || []).length > 0 && regCalcProteinFromSources(day.foods) >= (custom ? REG_CUSTOM_PROTEIN : pTarget);
  const calorieOk = totals.kcal > 0 && (custom ? totals.kcal < REG_CUSTOM_KCAL : totals.kcal <= target);

  const calcMode = regCalcMode(day);
  document.getElementById('reg-mode-calc')?.classList.toggle('hidden', !custom && state.dietSettings?.regimenMode !== 'custom');
  const calcEl = document.getElementById('reg-mode-calc-value');
  if (calcEl) calcEl.textContent = calcMode ? REG_MODE_LABELS[calcMode] : 'None';

  const met = regDayMet(day.mode, junkOk, workoutOk, proteinOk, calorieOk);

  renderRegConditions(day.mode, junkOk, workoutOk, proteinOk, calorieOk);

  if (!met) {
    if (force) showToast('Not all conditions are met yet — summary left blank');
    day.summary = '';
    await saveRegMonthData(month, mData);
    document.getElementById('reg-summary-text').value = '';
    document.getElementById('reg-day-line')?.classList.add('hidden');
    return;
  }

  const dayNum = await calcRegSuccessDays(dateStr);
  document.getElementById('reg-day-count-num').textContent = dayNum;
  document.getElementById('reg-day-line')?.classList.remove('hidden');
  const shownMode = custom ? calcMode : day.mode;
  const modeLabel = REG_MODE_LABELS[shownMode] || 'Pro';
  const lines = [
    `Day ${dayNum} (${modeLabel}) 💪`,
    ...(shownMode === 'normal' ? [] : ['Protein ✅', 'No Junk ✅']),
    day.workouts.map(w => w.name).join(', ') + ' 🏃',
  ];
  if (shownMode === 'pro+') lines.push(custom ? `Calories below ${REG_CUSTOM_KCAL} ✅` : `Calorie target (${target}) ✅`);

  day.summary = lines.join('\n');
  await saveRegMonthData(month, mData);
  document.getElementById('reg-summary-text').value = day.summary;
}

// Counts days (up to upToDate, defaulting to today) whose tracked state met that
// day's own mode criteria — surfaced here as the summary's "Day ___" line (the streak
// concept from the Diet tab's day-count circle, which this tab intentionally omits as
// a visual element).
// Some completed days were never logged, so the count is pinned at a known day
// and only days after it are counted on top.
const REG_DAY_BASELINE = { from: '2026-11-10', after: '2026-11-10', day: 80 };
// The admin restarted at Day 1 on this date; earlier dates keep their old numbers.
const REG_DAY_RESTART  = { from: '2026-12-01', after: '2026-11-30', day: 0 };

async function calcRegSuccessDays(upToDate) {
  const target  = getCalorieTarget();
  const pTarget = getProteinTarget();
  let y = 2026, m = 6;
  const limit = upToDate || todayStr();
  const [ey, em] = limit.slice(0, 7).split('-').map(Number);
  const base = isAdmin() && limit >= REG_DAY_RESTART.from ? REG_DAY_RESTART
    : limit >= REG_DAY_BASELINE.from ? REG_DAY_BASELINE : null;
  if (base) [y, m] = base.from.slice(0, 7).split('-').map(Number);
  let count = base ? base.day : 0;
  while (y < ey || (y === ey && m <= em)) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    const mData = await getRegMonthData(month);
    for (const [ds, d] of Object.entries(mData.days || {})) {
      if (ds > limit || (base && ds <= base.after)) continue;
      const totals    = dietCalcTotals(d.foods || []);
      const junkOk    = d.junk === 'no';
      const workoutOk = (d.workouts || []).length > 0;
      const proteinOk = (state.regProteinSources || []).length > 0 && regCalcProteinFromSources(d.foods || []) >= pTarget;
      const calorieOk = totals.kcal > 0 && totals.kcal <= target;
      if (regDayMet(d.mode || 'pro+', junkOk, workoutOk, proteinOk, calorieOk)) count++;
    }
    m++; if (m > 12) { y++; m = 1; }
  }
  return count;
}

// ── Diet tab charts (month of the date being viewed) ───────────────────────

// Custom mode's expected level for each date of the month: [last date, level]
const REG_EXPECTED = [[6, 1], [11, 2], [13, 4], [18, 2], [20, 4], [25, 3], [27, 4], [30, 3], [31, 4]];
// Weekdays expect Pro+; weekends and the 31st keep the plan above
function regExpectedLevel(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  if (weekday === 0 || weekday === 6 || d === 31) return REG_EXPECTED.find(([last]) => d <= last)[1];
  return 3;
}

// Normal++ is Normal with the day's calories under REG_NPP_KCAL
const REG_LEVELS = ['None', 'Normal', 'Pro', 'Pro+', 'Normal++'];
const REG_LEVEL_SHORT = ['–', 'N', 'P', 'P+', 'N++'];
const REG_NPP_KCAL = 2200;
const regModeLevel = mode => Math.max(0, ['', 'normal', 'pro', 'pro+'].indexOf(mode || ''));

// Chart frame. left/right axes: { ticks, y(v) → 0..1, fmt };
// series: [{ color, axis, points: [{ d, v, title }] }]
function regChartSvg(w, days, left, right, series) {
  const h = 210, pad = { l: 46, r: right ? 40 : 12, t: 12, b: 24 };
  const x  = d => pad.l + ((d - 1) / (days - 1)) * (w - pad.l - pad.r);
  const py = (ax, v) => h - pad.b - ax.y(v) * (h - pad.t - pad.b);
  let s = (left.ticks.length || !right ? left : right).ticks.map(t => {
    const gy = py(left.ticks.length || !right ? left : right, t);
    return `<line class="reg-chart-grid" x1="${pad.l}" x2="${w - pad.r}" y1="${gy}" y2="${gy}"/>`;
  }).join('');
  s += left.ticks.map(t => `<text x="${pad.l - 6}" y="${py(left, t) + 4}" text-anchor="end">${left.fmt(t)}</text>`).join('');
  if (right) s += right.ticks.map(t => `<text x="${w - pad.r + 6}" y="${py(right, t) + 4}">${right.fmt(t)}</text>`).join('');
  for (let d = 1; d <= days; d++) {
    if (d === 1 || d % 5 === 0) s += `<text x="${x(d)}" y="${h - 6}" text-anchor="middle">${d}</text>`;
  }
  series.forEach(sr => {
    const pts = sr.points.map(p => ({ x: x(p.d), y: py(sr.axis, p.v), title: p.title }));
    s += `<polyline points="${pts.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${sr.color}" stroke-width="2"/>`;
    s += pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="3" fill="${sr.color}"/>`
      + `<circle cx="${p.x}" cy="${p.y}" r="8" fill="transparent"><title>${escHtml(p.title)}</title></circle>`).join('');
  });
  return `<svg class="reg-chart" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`;
}

// Axis covering the values, rounded out to whole steps, with five ticks
function regChartAxis(values, step, fmt) {
  if (!values.length) return { ticks: [], y: () => 0, fmt };
  let lo = Math.floor(Math.min(...values) / step) * step;
  let hi = Math.ceil(Math.max(...values) / step) * step;
  if (lo === hi) { lo = Math.max(0, lo - step); hi += step; }
  return { ticks: [0, 1, 2, 3, 4].map(i => lo + (hi - lo) * i / 4), y: v => (v - lo) / (hi - lo), fmt };
}

async function renderRegCharts() {
  const modeCard = document.getElementById('reg-mode-chart-card');
  const modeBox  = document.getElementById('reg-mode-chart');
  const calBox   = document.getElementById('reg-cal-chart');
  if (!modeCard || !modeBox || !calBox) return;
  const custom = state.dietSettings?.regimenMode === 'custom';
  modeCard.classList.toggle('hidden', !custom);
  if (!calBox.clientWidth) return; // tab not visible; opening it draws them

  const month = state.regDate.slice(0, 7);
  const today = todayStr();
  const mData = await getRegMonthData(month);
  let weights = {}, cals = {};
  try { weights = await getWeightEntries(); cals = state.weightCalories || {}; } catch (e) { console.error('Weight load failed', e); }
  if (state.regDate.slice(0, 7) !== month) return; // moved to another month meanwhile

  const [y, m] = month.split('-').map(Number);
  const days   = daysInMonth(y, m);
  const dates  = Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const mName  = new Date(y, m - 1, 1).toLocaleString('en', { month: 'short' });

  // Calories typed in the old weight table still apply to the days before the button existed
  const graphKcal = ds => (ds < REG_GRAPH_FROM ? cals[ds]?.eatenEdit : null) ?? regGraphKcal(mData.days[ds], ds);

  if (custom) {
    let added = 0, low = 0;
    // Both halves are coloured by level, so a day that matches is one colour
    modeBox.innerHTML = dates.map((ds, i) => {
      const want  = regExpectedLevel(ds);
      const day   = mData.days[ds] || {};
      const level = regModeLevel(regCalcMode(day));
      // No entry: no result. Today isn't a miss until it's over.
      const counts = day.foods?.length || day.workouts?.length;
      let got      = counts && ds <= today && (level || ds < today) ? level : null;
      // Highlighted when added to the graph and within the calorie limit
      const kcal = graphKcal(ds);
      // On a Normal++ day, Normal counts as Normal++ once the day's food is under the limit
      if (want === 4 && got === 1 && kcal > 0 && kcal < REG_NPP_KCAL) got = 4;
      const isLow = kcal > 0 && kcal <= REG_CUSTOM_KCAL;
      if (kcal > 0) added++;
      if (isLow) low++;
      // A finished day with no entry or a different mode is a miss. Pro+ also meets Normal++,
      // since it already means a workout and under REG_CUSTOM_KCAL.
      const met  = got === want || (want === 4 && got === 3);
      const miss = ds < today && !met ? ' reg-day-miss' : '';
      return `<div class="reg-day${isLow ? ' low' : ''}${ds === today ? ' today' : ''}" title="${i + 1} ${mName} – Expected: ${REG_LEVELS[want]}, Reality: ${got === null ? 'no entry' : REG_LEVELS[got]}${kcal > 0 ? `, ${Math.round(kcal)} kcal` : ''}">
        <div class="reg-day-half reg-lvl-${want}"><small>${i + 1}</small>${REG_LEVEL_SHORT[want]}${isLow ? '<b class="reg-day-tick">✓</b>' : ''}</div>
        ${got !== null ? `<div class="reg-day-half reg-lvl-${got}${miss}">${REG_LEVEL_SHORT[got]}</div>`
          // A past day with nothing logged; today and later stay blank
          : !counts && ds < today ? `<div class="reg-day-half reg-day-none${miss}">No entry</div>`
          : '<div class="reg-day-half"></div>'}
      </div>`;
    }).join('');
    const countEl = document.getElementById('reg-low-count');
    if (countEl) countEl.textContent = `✓ ≤${REG_CUSTOM_KCAL} kcal: ${low} of ${added} days`;
  }

  const kcalPts = [], kgPts = [];
  dates.forEach((ds, i) => {
    const kcal = graphKcal(ds);
    if (kcal > 0) kcalPts.push({ d: i + 1, v: kcal, title: `${i + 1} ${mName} – ${Math.round(kcal)} kcal` });
    if (weights[ds] > 0) kgPts.push({ d: i + 1, v: weights[ds], title: `${i + 1} ${mName} – ${weights[ds]} kg` });
  });
  if (!kcalPts.length && !kgPts.length) {
    calBox.innerHTML = '<div class="diet-empty">No calories or weight logged this month</div>';
    return;
  }
  const kcalAxis = regChartAxis(kcalPts.map(p => p.v), 200, v => Math.round(v));
  const kgAxis   = regChartAxis(kgPts.map(p => p.v), 1, v => v.toFixed(2));
  calBox.innerHTML = regChartSvg(calBox.clientWidth, days, kcalAxis, kgAxis, [
    { color: '#F59E0B', axis: kcalAxis, points: kcalPts },
    { color: '#A78BFA', axis: kgAxis, points: kgPts },
  ]);
}

let _regChartResize;
window.addEventListener('resize', () => {
  clearTimeout(_regChartResize);
  _regChartResize = setTimeout(() => { if (state.dietSettings) renderRegCharts(); }, 150);
});

// ── Date navigation ────────────────────────────────────────────────────────

function regPrevDay() {
  const [y, m, d] = state.regDate.split('-').map(Number);
  const dt  = new Date(y, m - 1, d - 1);
  state.regDate = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  renderRegDay(state.regDate);
}

function regNextDay() {
  const [y, m, d] = state.regDate.split('-').map(Number);
  const dt   = new Date(y, m - 1, d + 1);
  const next = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  if (next > todayStr()) { showToast("Can't go to a future date"); return; }
  state.regDate = next;
  renderRegDay(state.regDate);
}

// ══════════════════════════════════════════════════════════════════════════
//  ACCESS CONTROL & ADMIN
// ══════════════════════════════════════════════════════════════════════════

const ADMIN_EMAIL = 'godwin.euphoric@gmail.com';

function isAdmin() {
  return state.user?.email === ADMIN_EMAIL;
}

async function checkUserAccess() {
  if (isAdmin()) {
    document.getElementById('tab-btn-admin')?.classList.remove('hidden');
    document.getElementById('tab-btn-challenge100')?.classList.remove('hidden');
    document.getElementById('tab-btn-expenses')?.classList.remove('hidden');
    hideAccessGate();
    // Ensure admin appears in the users list and leaderboard
    db.collection('user_roles').doc(state.user.uid).set({
      uid: state.user.uid, email: state.user.email,
      displayName: state.user.displayName || '', role: 'admin',
    }, { merge: true }).catch(() => {});
    return 'admin';
  }
  try {
    const roleDoc = await db.collection('user_roles').doc(state.user.uid).get();
    if (roleDoc.exists) {
      const role = roleDoc.data().role;
      state.userRole = role;
      hideAccessGate();
      applyRoleVisibility(role);
      return role;
    }
    // No role — check if request exists
    const reqDoc = await db.collection('access_requests').doc(state.user.uid).get();
    showAccessGate(reqDoc.exists ? reqDoc.data().status : null);
  } catch (e) {
    // On permission error (rules not yet updated), allow access gracefully
    hideAccessGate();
    console.warn('checkUserAccess:', e.message);
  }
  return null;
}

// ══════════════════════════════════════════════════════════════════════════
//  FM TRACKER SUMMARY
// ══════════════════════════════════════════════════════════════════════════

const FM_TRACKER_DEFAULT_START = '2026-06-23T10:00';

function _fmTimeLabel(hh, mm) {
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(h12).padStart(2,'0')}:${String(mm).padStart(2,'0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

// Native <select> with 48 half-hour options renders as an imprecise, scrollbar-less
// wheel picker on iOS, so the time picker is a plain button + scrollable div list instead.
// The button stores the raw "HH:MM" in data-value; .textContent is only the display label.
function fmPopulateTimeSelects() {
  ['start','end'].forEach(prefix => {
    const list = document.getElementById(`fm-tracker-${prefix}-time-list`);
    if (!list || list.children.length) return;
    for (let hh = 0; hh < 24; hh++) {
      for (let mm = 0; mm < 60; mm += 30) {
        const val = `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
        const opt = document.createElement('div');
        opt.className = 'fm-time-option';
        opt.dataset.value = val;
        opt.textContent = _fmTimeLabel(hh, mm);
        opt.onclick = () => _fmChooseTime(prefix, val);
        list.appendChild(opt);
      }
    }
  });
}

function _fmChooseTime(prefix, val) {
  const btn = document.getElementById(`fm-tracker-${prefix}-time`);
  if (btn) { btn.dataset.value = val; btn.textContent = _fmTimeLabel(...val.split(':').map(Number)); }
  fmCloseTimeLists();
  saveFMTrackerPeriod();
}

function fmToggleTimeList(prefix) {
  fmPopulateTimeSelects();
  const list = document.getElementById(`fm-tracker-${prefix}-time-list`);
  const btn  = document.getElementById(`fm-tracker-${prefix}-time`);
  const isOpen = list && !list.classList.contains('hidden');
  fmCloseTimeLists();
  if (!list || isOpen) return;
  list.classList.remove('hidden');
  btn?.classList.add('open');
  const activeVal = btn?.dataset.value;
  const activeEl = activeVal ? list.querySelector(`.fm-time-option[data-value="${activeVal}"]`) : null;
  if (activeEl) { activeEl.classList.add('active'); activeEl.scrollIntoView({ block: 'center' }); }
}

function fmCloseTimeLists() {
  document.querySelectorAll('.fm-time-dropdown').forEach(l => l.classList.add('hidden'));
  document.querySelectorAll('.fm-time-select-btn').forEach(b => b.classList.remove('open'));
  document.querySelectorAll('.fm-time-option.active').forEach(o => o.classList.remove('active'));
}

document.addEventListener('click', e => {
  if (!e.target.closest('.fm-time-picker')) fmCloseTimeLists();
});

function _fmRoundTo30(t) {
  let [hh, mm] = (t || '00:00').split(':').map(Number);
  mm = Math.round(mm / 30) * 30;
  if (mm === 60) { mm = 0; hh = (hh + 1) % 24; }
  return `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
}

function _fmSetDT(prefix, dtStr) {
  fmPopulateTimeSelects();
  const [d, t] = (dtStr || '').split('T');
  const val = _fmRoundTo30(t);
  document.getElementById(`fm-tracker-${prefix}-date`).value = d || '';
  const btn = document.getElementById(`fm-tracker-${prefix}-time`);
  if (btn) { btn.dataset.value = val; btn.textContent = _fmTimeLabel(...val.split(':').map(Number)); }
}

function _fmGetDT(prefix) {
  const d = document.getElementById(`fm-tracker-${prefix}-date`)?.value || '';
  const t = document.getElementById(`fm-tracker-${prefix}-time`)?.dataset.value || '00:00';
  return d ? `${d}T${t}` : '';
}

async function loadFMTracker() {
  try {
    const doc = await db.collection('users').doc(state.user.uid)
                        .collection('trackers').doc('period').get();
    if (doc.exists) {
      const d = doc.data();
      _fmSetDT('start', d.start || FM_TRACKER_DEFAULT_START);
      _fmSetDT('end',   d.end   || _fmNowStr());
    } else {
      _fmSetDT('start', FM_TRACKER_DEFAULT_START);
      _fmSetDT('end',   _fmNowStr());
    }
  } catch(e) {
    _fmSetDT('start', FM_TRACKER_DEFAULT_START);
    _fmSetDT('end',   _fmNowStr());
  }
  await refreshFMTrackerStats();
}

function _fmNowStr() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}T${String(n.getHours()).padStart(2,'0')}:${String(n.getMinutes()).padStart(2,'0')}`;
}

function fmSetNow() {
  _fmSetDT('end', _fmNowStr());
  saveFMTrackerPeriod();
}

async function saveFMTrackerPeriod() {
  const start = _fmGetDT('start');
  const end   = _fmGetDT('end');
  try {
    await db.collection('users').doc(state.user.uid)
            .collection('trackers').doc('period').set({ start, end });
  } catch(e) {}
  await refreshFMTrackerStats();
}

async function refreshFMTrackerStats() {
  const start = _fmGetDT('start') || FM_TRACKER_DEFAULT_START;
  const end   = _fmGetDT('end')   || _fmNowStr();
  const startDate = start.slice(0, 10);
  const endDate   = end.slice(0, 10);

  const [allMonths, ud] = await Promise.all([getAllMonths(), getUserData()]);

  let fmSS = 0, fmOther = 0, storyMovie = 0;
  Object.values(allMonths).forEach(data => {
    let ssName = null, otName = null;
    const smNames = [];
    (data.categories || []).forEach(c => {
      if (/fm\s*-?\s*ss/i.test(c.category))    ssName = c.category;
      if (/fm\s*-?\s*other/i.test(c.category))  otName = c.category;
      const kind = mediaKindFor(c.category);
      if (kind === 'story' || kind === 'movie') smNames.push(c.category);
    });
    Object.entries(data.entries || {}).forEach(([ds, dayE]) => {
      if (ds < startDate || ds > endDate) return;
      if (ssName) fmSS   += (dayE[ssName] || 0);
      if (otName) fmOther += (dayE[otName] || 0);
      smNames.forEach(n => { storyMovie += (dayE[n] || 0); });
    });
  });

  const fmt = h => Math.round(h * 100) / 100 + ' hrs';
  document.getElementById('fm-tracker-fmss').textContent       = fmt(fmSS);
  document.getElementById('fm-tracker-fmother').textContent    = fmt(fmOther);
  document.getElementById('fm-tracker-storymovie').textContent = fmt(storyMovie);
}

async function shareFMTracker() {
  const section = document.getElementById('fm-stats-share');
  if (!section || typeof html2canvas === 'undefined') { showToast('Share unavailable'); return; }
  const btn = section.querySelector('.fm-stats-share-btn');
  if (btn) btn.style.visibility = 'hidden';
  showToast('Preparing image…');
  try {
    const cvs = await html2canvas(section, { backgroundColor: '#151F32', scale: 2, logging: false, useCORS: true });
    if (btn) btn.style.visibility = '';
    cvs.toBlob(async blob => {
      const file = new File([blob], `fm-tracker-${todayStr()}.png`, { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'FM Progress' }); return; } catch(e) { if (e.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      URL.revokeObjectURL(url);
    });
  } catch(e) { if (btn) btn.style.visibility = ''; showToast('Share failed'); }
}

function applyRoleVisibility(role) {
  const showFor = {
    timesheet: new Set(['main', 'monthly', 'yearly', 'habits', 'planner', 'settings']),
    diet:      new Set(['regimen', 'settings']),
    both:      new Set(['main', 'regimen', 'monthly', 'yearly', 'habits', 'planner', 'settings']),
  };
  const visible = showFor[role] || showFor.both;
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    const t = btn.dataset.tab;
    if (t === 'admin' || t === 'challenge100' || t === 'expenses') return;
    btn.style.display = visible.has(t) ? '' : 'none';
  });
  // If currently active tab is hidden, switch to first visible tab
  const activeBtn = document.querySelector('.tab-btn.active');
  if (activeBtn && activeBtn.style.display === 'none') {
    const first = document.querySelector('.tab-btn[data-tab]:not([style*="none"]):not(.hidden)');
    if (first) first.click();
  }
}

function showAccessGate(status) {
  const overlay = document.getElementById('access-gate-overlay');
  if (!overlay) return;
  const msg     = document.getElementById('access-gate-msg');
  const actions = document.getElementById('access-gate-actions');
  overlay.classList.remove('hidden');
  if (status === 'pending') {
    if (msg)     msg.textContent = 'Your access request is pending approval.';
    if (actions) actions.innerHTML = '<p style="color:#FCD34D;font-size:13px">⏳ Waiting for admin approval…</p>';
  } else if (status === 'rejected') {
    if (msg)     msg.textContent = 'Your access request was not approved.';
    if (actions) actions.innerHTML = '<p style="color:#F87171;font-size:13px">Contact the app admin for access.</p>';
  } else {
    if (msg)     msg.textContent = 'You need admin approval to use this app.';
    if (actions) actions.innerHTML = '<button class="btn-primary" onclick="requestAccess()">Request Access</button>';
  }
}

function hideAccessGate() {
  document.getElementById('access-gate-overlay')?.classList.add('hidden');
}

async function requestAccess() {
  const btn = document.querySelector('#access-gate-actions button');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    await db.collection('access_requests').doc(state.user.uid).set({
      uid:         state.user.uid,
      email:       state.user.email,
      displayName: state.user.displayName || '',
      photoURL:    state.user.photoURL    || '',
      requestedAt: firebase.firestore.FieldValue.serverTimestamp(),
      status:      'pending',
    });
    const msg     = document.getElementById('access-gate-msg');
    const actions = document.getElementById('access-gate-actions');
    if (msg)     msg.textContent = 'Request sent! Waiting for admin approval.';
    if (actions) actions.innerHTML = '<p style="color:#FCD34D;font-size:13px">⏳ Pending approval…</p>';
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Request Access'; }
    showToast('Failed: ' + e.message);
  }
}

// ── Admin tab ──────────────────────────────────────────────────────────────

async function loadAdminTab() {
  if (!isAdmin()) return;
  const emailEl = document.getElementById('admin-signed-in-email');
  if (emailEl) emailEl.textContent = state.user?.email || '(no email on auth token)';
  await Promise.all([loadPendingRequests(), loadAllUsers(), loadRegProteinSourcesAdmin()]);
}

async function loadRegProteinSourcesAdmin() {
  const container = document.getElementById('admin-protein-list');
  if (!container) return;
  container.innerHTML = '<span class="empty-inline">Loading…</span>';
  try {
    state.regProteinSources = null; // force a fresh read from Firestore
    await getRegProteinSources();
    renderRegProteinSourcesAdmin();
    setRegProteinSourcesDirty(false);
  } catch (e) {
    container.innerHTML = `<span class="empty-inline" style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

function renderRegProteinSourcesAdmin() {
  const container = document.getElementById('admin-protein-list');
  if (!container) return;
  const list = state.regProteinSources || [];
  if (!list.length) { container.innerHTML = '<span class="empty-inline">No protein sources yet</span>'; return; }
  container.innerHTML = `<div class="admin-protein-chips">${list.map(item => `
    <span class="admin-protein-chip">${escHtml(item)}
      <button class="admin-protein-remove" title="Remove" onclick="removeRegProteinSource('${escHtml(item).replace(/'/g, "\\'")}')">×</button>
    </span>`).join('')}</div>`;
}

// Add/remove only touch the in-memory list + render — nothing is written to
// Firestore until "Save" is clicked, so a bad add doesn't silently fail on a
// network/permission error with no feedback.
function setRegProteinSourcesDirty(dirty) {
  const btn = document.getElementById('admin-protein-save-btn');
  if (btn) btn.disabled = !dirty;
  const status = document.getElementById('admin-protein-save-status');
  if (status) status.textContent = dirty ? 'Unsaved changes' : '';
}

function addRegProteinSource() {
  const input = document.getElementById('admin-protein-input');
  const value = (input?.value || '').trim();
  if (!value) return;
  const list = state.regProteinSources || [];
  if (list.some(x => x.toLowerCase() === value.toLowerCase())) { showToast('Already in the list'); return; }
  state.regProteinSources = [...list, value];
  input.value = '';
  input.focus();
  renderRegProteinSourcesAdmin();
  setRegProteinSourcesDirty(true);
}

function removeRegProteinSource(item) {
  state.regProteinSources = (state.regProteinSources || []).filter(x => x !== item);
  renderRegProteinSourcesAdmin();
  setRegProteinSourcesDirty(true);
}

async function saveRegProteinSourcesFromAdmin() {
  const btn = document.getElementById('admin-protein-save-btn');
  const status = document.getElementById('admin-protein-save-status');
  if (btn) btn.disabled = true;
  if (status) status.textContent = 'Saving…';
  try {
    await saveRegProteinSources(state.regProteinSources || []);
    setRegProteinSourcesDirty(false);
    showToast('✓ Protein sources saved');
  } catch (e) {
    setRegProteinSourcesDirty(true);
    if (status) status.textContent = 'Save failed';
    showToast('Save failed: ' + e.message);
  }
}

async function loadPendingRequests() {
  const container = document.getElementById('admin-requests-list');
  if (!container) return;
  container.innerHTML = '<span class="empty-inline">Loading…</span>';
  try {
    const snap = await db.collection('access_requests').where('status', '==', 'pending').get();
    if (snap.empty) { container.innerHTML = '<span class="empty-inline">No pending requests</span>'; return; }
    const rows = snap.docs.map(doc => {
      const d  = doc.data();
      const ts = d.requestedAt?.toDate?.()?.toLocaleString('en-GB', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }) || '—';
      return `<tr>
        <td><img src="${escHtml(d.photoURL||'')}" class="admin-avatar" onerror="this.style.display='none'">${escHtml(d.displayName||'(no name)')}</td>
        <td>${escHtml(d.email)}</td>
        <td>${ts}</td>
        <td><select id="req-role-${d.uid}">
          <option value="timesheet">Timesheet only</option>
          <option value="diet">Diet only</option>
          <option value="both" selected>Both</option>
        </select></td>
        <td>
          <button class="btn-primary admin-btn" onclick="approveRequest('${d.uid}','${escHtml(d.email)}','${escHtml(d.displayName||'')}')">Approve</button>
          <button class="btn-secondary admin-btn" onclick="rejectRequest('${d.uid}')">Reject</button>
        </td>
      </tr>`;
    }).join('');
    container.innerHTML = `<div class="table-scroll"><table class="data-table admin-table">
      <thead><tr><th>Name</th><th>Email</th><th>Requested</th><th>Role</th><th>Action</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  } catch (e) {
    container.innerHTML = `<span class="empty-inline" style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

async function approveRequest(uid, email, displayName) {
  const roleEl = document.getElementById(`req-role-${uid}`);
  const role   = roleEl?.value || 'both';
  try {
    const batch = db.batch();
    batch.set(db.collection('user_roles').doc(uid), { uid, email, displayName, role });
    batch.update(db.collection('access_requests').doc(uid), { status: 'approved' });
    await batch.commit();
    showToast(`✓ Approved ${email} (${role})`);
    await loadPendingRequests();
    await loadAllUsers();
  } catch (e) { showToast('Error: ' + e.message); }
}

async function rejectRequest(uid) {
  try {
    await db.collection('access_requests').doc(uid).update({ status: 'rejected' });
    showToast('Request rejected');
    await loadPendingRequests();
  } catch (e) { showToast('Error: ' + e.message); }
}

async function loadAllUsers() {
  const container = document.getElementById('admin-users-list');
  if (!container) return;
  container.innerHTML = '<span class="empty-inline">Loading…</span>';
  try {
    const snap = await db.collection('user_roles').get();
    if (snap.empty) { container.innerHTML = '<span class="empty-inline">No users yet</span>'; return; }
    const rows = snap.docs.map(doc => {
      const d       = doc.data();
      const isSelf  = d.uid === state.user?.uid;
      const roleCell = isSelf
        ? `<strong style="color:var(--lime)">Admin</strong>`
        : `<select id="user-role-${d.uid}">
            <option value="timesheet"${d.role==='timesheet'?' selected':''}>Timesheet only</option>
            <option value="diet"${d.role==='diet'?' selected':''}>Diet only</option>
            <option value="both"${d.role==='both'?' selected':''}>Both</option>
          </select>`;
      const actionCell = isSelf
        ? `<span style="font-size:12px;color:var(--muted)">—</span>`
        : `<button class="btn-secondary admin-btn" onclick="saveUserRoleAdmin('${d.uid}','${escHtml(d.email)}','${escHtml(d.displayName||'')}')">Save</button>
           <button class="admin-remove-btn" onclick="removeUser('${d.uid}','${escHtml(d.email)}')" title="Remove user">✕</button>`;
      return `<tr id="user-row-${d.uid}">
        <td>${escHtml(d.displayName || '—')}</td>
        <td>${escHtml(d.email)}</td>
        <td>${roleCell}</td>
        <td>${actionCell}</td>
      </tr>`;
    }).join('');
    container.innerHTML = `<div class="table-scroll"><table class="data-table admin-table">
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Action</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  } catch (e) {
    container.innerHTML = `<span class="empty-inline" style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

async function saveUserRoleAdmin(uid, email, displayName) {
  const roleEl = document.getElementById(`user-role-${uid}`);
  const role   = roleEl?.value || 'both';
  try {
    await db.collection('user_roles').doc(uid).set({ uid, email, displayName, role });
    showToast('Role saved');
  } catch (e) { showToast('Error: ' + e.message); }
}

async function removeUser(uid, email) {
  if (!confirm(`Remove ${email}?\nThey will lose access and need to request again.`)) return;
  try {
    const batch = db.batch();
    batch.delete(db.collection('user_roles').doc(uid));
    // Reset request status so they can re-request
    const reqRef = db.collection('access_requests').doc(uid);
    const reqDoc = await reqRef.get();
    if (reqDoc.exists) batch.delete(reqRef);
    await batch.commit();
    showToast(`Removed ${email}`);
    document.getElementById(`user-row-${uid}`)?.remove();
    const tbody = document.querySelector('#admin-users-list tbody');
    if (tbody && !tbody.children.length) {
      document.getElementById('admin-users-list').innerHTML = '<span class="empty-inline">No users yet</span>';
    }
  } catch (e) { showToast('Error: ' + e.message); }
}

// ══════════════════════════════════════════════════════════════════════════
//  WEIGHT LOG (Diet tab)
// ══════════════════════════════════════════════════════════════════════════
// Weights by date. Stored under summary_data, where the old Summary tab kept it.

function summaryWeightRef() {
  return db.collection('users').doc(state.user.uid).collection('summary_data').doc('weight');
}

async function getWeightEntries() {
  if (state.weightEntries) return state.weightEntries;
  const doc  = await summaryWeightRef().get();
  const data = doc.exists ? doc.data() : {};
  state.weightEntries  = data.entries  || {};
  state.weightCalories = data.calories || {};
  return state.weightEntries;
}

async function saveWeightEntry(dateStr, value) {
  const num = parseFloat(value);
  if (!dateStr || isNaN(num) || num <= 0) { showToast('Enter a valid date and weight'); return; }
  await summaryWeightRef().set({ entries: { [dateStr]: num } }, { merge: true });
  const entries = await getWeightEntries();
  entries[dateStr] = num;
  showToast('Weight saved');
  await renderWeightViews();
}

async function deleteWeightEntry(dateStr) {
  await summaryWeightRef().update({ [`entries.${dateStr}`]: firebase.firestore.FieldValue.delete() });
  const entries = await getWeightEntries();
  delete entries[dateStr];
  await renderWeightViews();
}

async function addWeightEntry() {
  const dateEl = document.getElementById('summary-weight-date');
  const valEl  = document.getElementById('summary-weight-input');
  await saveWeightEntry(dateEl.value, valEl.value);
  valEl.value = '';
}

// Everything on the Diet tab that depends on weight and calories
async function renderWeightViews() {
  try {
    await renderRegCharts();
    await renderWeightSection();
  } catch (e) { console.error('Weight render failed', e); }
}

async function renderWeightSection() {
  const entries = await getWeightEntries();
  const tbody   = document.getElementById('summary-weight-tbody');
  const dates   = Object.keys(entries).sort().reverse();
  tbody.innerHTML = dates.length ? dates.map(d => `
    <tr>
      <td>${formatDate(d)}</td>
      <td><strong>${entries[d]}</strong></td>
      <td><button class="btn-danger" onclick="deleteWeightEntry('${d}')">✕</button></td>
    </tr>`).join('') : '<tr><td colspan="3" class="empty">No entries yet</td></tr>';
}

// ══════════════════════════════════════════════════════════════════════════
//  BLOOD PRESSURE LOG (Diet tab)
// ══════════════════════════════════════════════════════════════════════════

async function loadHealthLogs() {
  document.getElementById('health-bp-date').value = todayStr();
  const ud = await getUserData();
  renderBpTable(ud.bpLog || []);
  document.getElementById('summary-weight-date').value = todayStr();
}

function renderBpTable(log) {
  const tbody = document.getElementById('health-bp-tbody');
  if (!log.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="empty">No entries yet</td></tr>';
    return;
  }
  const sorted = [...log].sort((a, b) => b.date.localeCompare(a.date));
  tbody.innerHTML = sorted.map(e => `
    <tr>
      <td>${formatDate(e.date)}</td>
      <td><strong>${escHtml(e.bp)}</strong></td>
      <td><button class="btn-danger" onclick="deleteBpEntry('${e.id}')">✕</button></td>
    </tr>`).join('');
}

async function addBpEntry() {
  const date = document.getElementById('health-bp-date').value;
  const bp   = document.getElementById('health-bp-value').value.trim();
  if (!date) { showToast('Select a date'); return; }
  if (!bp)   { showToast('Enter a BP reading'); return; }
  const ud = await getUserData();
  const bpLog = ud.bpLog || [];
  bpLog.push({ id: pId(), date, bp });
  await saveUserData({ bpLog });
  document.getElementById('health-bp-value').value = '';
  renderBpTable(bpLog);
  showToast('BP entry saved');
}

async function deleteBpEntry(id) {
  const ud    = await getUserData();
  const bpLog = (ud.bpLog || []).filter(e => e.id !== id);
  await saveUserData({ bpLog });
  renderBpTable(bpLog);
}

// ONE-TIME SEED — button passes pi+bi directly; fallback searches by name
async function seedSivanthiyappanStatus(pi, bi) {
  const ROWS = [
    ['1',  'One Line Generation', 'Done'],
    ['2',  'Thinking Around the One Line', 'Done'],
    ['3',  'Getting a Rough Plot - Permutations, Combinations, Thinking and Bringing a Rough Plot', 'Done'],
    ['4',  'Tell Others and Get Feedback', 'Done'],
    ['5',  'Write the Rough Plot Version - Rough Version - All Notes in General', 'Done'],
    ['6',  'Prepare Excel with Scene List - Columns Needed: Scene No, Location, Day/Night, Scene Description, Rough Version Points to improve, All Other Notes (Fill Till This Column), Draft1 status, Draft 1 points to improve, Draft 2 Status, Draft 2 points to improve, Draft 3 status, Draft 3 points to improve, Final Draft without any Correction status, Future check and Additions, Actors, Properties, Costumes, Background Stuffs BP, BPR, BA, BS', 'Done'],
    ['7',  'Fill the rough Notes / Corrections Across all Scenes', 'Done'],
    ['8',  'Character Sketch - Do Character Study and Do research and Build Character arc and all. We should know how the character behaves, his speaking style', 'Done'],
    ['9',  'Write Draft 1: Go through Each Scene and Make Corrections and Check previous improvement Area and Note future improvements as Draft 1 Improvements list. Once All Improvement Areas are Completed, Check Rough Version Improvement Area. Once Each Version is Completed, Take Print out of the Version. Count the Completion % with number of Pages in Rough Document', 'Done'],
    ['10', 'Work on Draft 1.5', 'Done'],
    ['11', 'Discuss 1.5 with People and Note Improvements Needed', 'Done'],
    ['12', 'Draft 2: Complete Draft 2 - Complete Scene by Scene and Note Improvements / Note: When ever Free, you can do it', ''],
    ['13', 'Draft 2.5: Fix improvements Noted in Draft 2', ''],
    ['11', 'Draft 2 - get review from People Needed and Correct it and Lock it', ''],
    ['12', 'Draft 3 - Put the whole script in Proper own english and dialogues in tanglish. Proper Numbering of Each Scenes, Sub Scenes, Montages. Update the Excel for Scene, Sub Scene List. Proper Neat Script', ''],
    ['13', 'Draft 4: Background Sounds - Fill the Column - Visualize the scene and check if it is Needed, Ambience, songs audio in background like radio etc. Note - background items for SS refer scam 1992, Even in the scene with advocate they had crow sounds. In room planning scene near kitchen we can use near by dog sound, click sound in any one room, Based on this sound the Scene might be Improvised too', ''],
    ['14', 'Draft 5: Scene Improvisation - Go through Each Scene and See any Improvisations Can be done. If so please do it', ''],
    ['16', 'Dialogue Preresearch: 1. Create a List for finding the slang and choice of words and ideology of the characters, Research on how they talk, check with Relevant people for this - Get the Overall Locked Script. 2. Go through Vetrimaran movie / Ranjith / Other directors - Maniratnam, Mahendran and understand the dialogues pattern whichever Relevant to the Scenes', ''],
    ['17', 'Draft 7: Write Dialogues or Coordinate with Someone and Write dialogues', ''],
    ['18', 'Draft 8 - Do a study on the music and note where u need music and what type of music, this might tune the tune too, based on the music you can do changes/Correction to the scene too. This should be the last draft. If any improvement areas are there, note it and proceed with the next steps. (Learn Music - Nuances from Internet. For music Reference check, For background music refer Girl with Dragon Tattoo): Do After dialogues', ''],
    ['20', 'Draft 9: Final Proof Reading and Lock the Script', ''],
    ['21', 'Location Hunt and Finalise', ''],
    ['22', 'Draft 10: Based on Location, Do final Changes', ''],
    ['23', 'Prepare Excel Sheets for Actors and Associated Scenes List Along with their Costumes and Update the Costumes (Watch Wolf of Wall Street to understand the dressing behaviour, drinking behaviour, stylish drinking shots of rich people.)', ''],
    ['24', 'Prepare Excel Sheets for Scene List with Properties Needed', ''],
    ['25', 'Camera PreResearch: Godwin Shots (Unique Specific to Theme), Myskin Workshop shots, Internet Reference Shots, Favourite Dir Shots, ChatGPT Shots Finalize, Slowmotion Areas Note and why. (Have it only if it is necessary): Note: For shot Reference u can check few directors ideology. List the Directors and analyse it. (Slow Motion Wherever Necessary)', ''],
    ['26', 'Camera PreResearch: Godwin Lighting Pattern (Unique Specific to Theme), Lighting Workshop Related shots, Internet Reference Shots, Favourite Dir Shots, ChatGPT Shots Finalize', ''],
    ['27', 'Camera PreResearch: Godwin DI Pattern, Internet Reference Shots, ChatGPT Shots Finalize', ''],
    ['26', 'Camera Draft 1: Discuss Shots, Lighting pattern, DI Pattern with Dhana and finalise and Note the Shot Divisions', ''],
    ['27', 'Fix Body Language, Voice Tone (It can be a Rough One - don\'t Spend Much Time, Later we can finalize after sitting with the Actors)', ''],
    ['28', 'Actors Hunt and Finalise - Actor Look Test and Confirm and Fix Them', ''],
    ['29', 'Acting Rehearsal - Before this we need to speak with Actors and finalise the body language, speaking style, modulation and then Script Reading (Get Ebinesar Help on this)', ''],
    ['30', 'Production Planning and Finalise - Location, costume, Actors etc', ''],
    ['31', 'Others', ''],
    ['32', 'Shoot', ''],
    ['33', 'Post Production (Tamil)', ''],
    ['34', 'Sales, Promotions, Release (Meanwhile Work on Dubbing: Options: Hindi, Malayalam Based on Market)', ''],
  ];

  if (pi == null || bi == null) {
    pi = state.planners.findIndex(p => /film/i.test(p.name));
    if (pi === -1) { showToast('Filmmaking planner not found'); return; }
    bi = state.planners[pi].blocks.findIndex(b => /sivanthiyappan.*status/i.test(b.header));
    if (bi === -1) { showToast('Sivanthiyappan Status block not found'); return; }
  }

  const block = state.planners[pi].blocks[bi];
  if (!block) { showToast('Block not found'); return; }
  delete block.taskTable;
  delete block.taskRows;
  delete block.checklistType;
  block.cols = ['S.', 'Task', 'Status'];
  block.rows = ROWS.map(([s, task, status]) => ({ c0: s, c1: task, c2: status }));

  await saveUserData({ planners: state.planners });
  renderPlannerTab();
  showToast('Sivanthiyappan Status seeded!');
}

// ══════════════════════════════════════════════════════════════════════════
//  EXPENSES — reads and writes the Google Sheet through expenses-apps-script.gs
// ══════════════════════════════════════════════════════════════════════════

// Row blocks in the sheet: top is the first sheet row, left the first column (0 = A).
// Adding, editing and deleting move rows only inside the block, so formulas elsewhere stay put.
const EXP_BLOCKS = {
  icici:    { sheet: 'sync', top: 4,  left: 0,  width: 2, height: 17 },              // A4:B20  item, amount
  variable: { sheet: 'sync', top: 8,  left: 5,  width: 4, height: 200, dateCol: 0 }, // F8:I207  date, mode, item, amount
  shop:     { sheet: 'sync', top: 3,  left: 10, width: 2, height: 298 },             // K3:L300  item, amount, with Day rows
  card:     { sheet: 'sync', top: 23, left: 0,  width: 3, height: 200, dateCol: 0 }, // A23:C222 date, item, amount
  deal:     { sheet: 'deal', top: 2,  left: 0,  width: 3, height: 999, dateCol: 0 },// Deal Later tab
};
const EXP_FIELDS = {
  icici:    ['item', 'amount'],
  variable: ['date', 'mode', 'item', 'amount'],
  shop:     ['item', 'amount'],
  card:     ['date', 'item', 'amount'],
  deal:     ['date', 'item', 'amount'],
};
const EXP_NAMES = { icici: 'ICICI expense', variable: 'variable expense', shop: 'shopping item', card: 'card expense', deal: 'Deal Later entry' };
const EXP_MODES = ['HDFC', 'Cash'];

state.exp = { tab: 'icici', data: null, cfg: null, busy: false, form: null };

const expCol   = c => String.fromCharCode(65 + c);
const expRange = b => `${expCol(b.left)}${b.top}:${expCol(b.left + b.width - 1)}${b.top + b.height - 1}`;
const inr      = n => '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN');

function expCell(sheet, row, col) {
  const src = sheet === 'deal' ? state.exp.data.deal : state.exp.data.sync;
  const shown = src.shown[row - 1]?.[col] ?? '';
  return {
    shown: String(shown).trim(),
    value: src.values ? src.values[row - 1]?.[col] : shown,
    formula: src.formulas?.[row - 1]?.[col] || '',
  };
}

function expNum(c) {
  if (typeof c.value === 'number') return c.value;
  const n = parseFloat(String(c.shown).replace(/[^\d.-]/g, ''));
  return isNaN(n) ? 0 : n;
}

// Rows of a block that have anything in them, with their place inside the block
function expRows(key) {
  const b = EXP_BLOCKS[key];
  const rows = [];
  for (let i = 0; i < b.height; i++) {
    const cells = Array.from({ length: b.width }, (_, j) => expCell(b.sheet, b.top + i, b.left + j));
    if (cells.some(c => c.shown !== '')) rows.push({ index: i, cells, match: cells.map(c => c.shown).join('|') });
  }
  return rows;
}

function expYmd(c) {
  const v = c.value;
  const d = typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : new Date(c.shown);
  if (!c.shown || isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function expDateLabel(ymd, fallback) {
  if (!ymd) return fallback || 'No date';
  const today = todayStr();
  const y = new Date(Date.now() - 864e5);
  const yest = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  if (ymd === today) return 'Today';
  if (ymd === yest)  return 'Yesterday';
  const [yy, mm, dd] = ymd.split('-').map(Number);
  return new Date(yy, mm - 1, dd).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Amount as shown in a list; formula cells get a small ƒ
function expAmt(c) {
  if (c.shown === '') return '';
  if (typeof c.value !== 'number' && !/^[₹\d,.\s-]+$/.test(c.shown)) return escHtml(c.shown);
  return inr(expNum(c)) + (c.formula ? '<i class="exp-fx" title="Formula in the sheet">ƒ</i>' : '');
}

// ── Talking to the sheet ─────────────────────────────────────────────────────

async function expCall(ops = []) {
  const { url, key } = state.exp.cfg;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key, ops }),
  });
  let data;
  try { data = await res.json(); } catch (e) { throw new Error('The sheet did not answer. Check the web app URL.'); }
  if (data.error) throw new Error(data.error);
  state.exp.data = data;
  try { localStorage.setItem('expCache', JSON.stringify(data)); } catch (e) {}
  return data;
}

async function expRun(ops, okMsg) {
  if (state.exp.busy) { showToast('Still saving, one moment'); return false; }
  state.exp.busy = true;
  expSetStatus('Saving…');
  try {
    await expCall(ops);
    showToast(okMsg || 'Saved to sheet');
    return true;
  } catch (e) {
    showToast(e.message, 4500);
    try { await expCall([]); } catch (_) {}
    return false;
  } finally {
    state.exp.busy = false;
    renderExpenses();
  }
}

async function expRefresh() {
  if (state.exp.busy) return;
  state.exp.busy = true;
  expSetStatus('Syncing…');
  try { await expCall([]); }
  catch (e) { showToast(e.message, 4500); }
  finally { state.exp.busy = false; renderExpenses(); }
}

function expSetStatus(text) {
  const el = document.getElementById('exp-status');
  if (el) el.textContent = text;
}

// ── Tab, setup and layout ────────────────────────────────────────────────────

async function loadExpensesTab() {
  if (!state.exp.cfg) {
    const ud = await getUserData();
    if (ud.expensesUrl && ud.expensesKey) state.exp.cfg = { url: ud.expensesUrl, key: ud.expensesKey };
  }
  if (!state.exp.cfg) { expShowSetup(); return; }
  if (!state.exp.data) {
    try { state.exp.data = JSON.parse(localStorage.getItem('expCache')); } catch (e) {}
  }
  renderExpenses();
  expRefresh();
}

function expShowSetup() {
  document.getElementById('exp-app').hidden = true;
  document.getElementById('exp-setup').hidden = false;
  document.getElementById('exp-url').value = state.exp.cfg?.url || '';
  document.getElementById('exp-key').value = state.exp.cfg?.key || '';
  document.getElementById('exp-setup-cancel').hidden = !state.exp.cfg;
}

async function expCopyScript() {
  try {
    const text = await (await fetch('expenses-apps-script.gs', { cache: 'no-store' })).text();
    await navigator.clipboard.writeText(text);
    showToast('Script copied');
  } catch (e) { showToast('Could not copy the script'); }
}

async function expConnect() {
  const url = document.getElementById('exp-url').value.trim();
  const key = document.getElementById('exp-key').value.trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { showToast('Paste the Web app URL from Apps Script'); return; }
  if (!key) { showToast('Enter the secret key'); return; }
  const prev = state.exp.cfg;
  state.exp.cfg = { url, key };
  showToast('Connecting…');
  try {
    await expCall([]);
  } catch (e) {
    state.exp.cfg = prev;
    showToast(e.message, 4500);
    return;
  }
  await saveUserData({ expensesUrl: url, expensesKey: key });
  showToast('Connected');
  renderExpenses();
}

function expTab(tab) {
  state.exp.tab = tab;
  renderExpenses();
}

function renderExpenses() {
  if (!state.exp.cfg) return;
  document.getElementById('exp-setup').hidden = true;
  document.getElementById('exp-app').hidden = false;
  document.querySelectorAll('.exp-subtab').forEach(b => {
    b.classList.toggle('active', b.dataset.exp === state.exp.tab);
    if (b.dataset.exp === state.exp.tab) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const d = state.exp.data;
  expSetStatus(state.exp.busy ? 'Syncing…'
    : d ? 'Synced ' + new Date(d.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');
  const box = document.getElementById('exp-body');
  if (!d) { box.innerHTML = '<div class="exp-empty">Loading from the sheet…</div>'; return; }
  box.innerHTML = { icici: expViewIcici, variable: expViewVariable, card: expViewCard, deal: expViewDeal }[state.exp.tab]();
}

function expStat(label, value, { cls = '', edit = '', fx = false } = {}) {
  const attrs = edit ? ` role="button" tabindex="0" onclick="${edit}"` : '';
  return `<div class="exp-stat ${cls}${edit ? ' editable' : ''}"${attrs}>
    <span>${label}${fx ? ' <i class="exp-fx">ƒ</i>' : ''}${edit ? ' <i class="exp-pen">✎</i>' : ''}</span>
    <b>${value}</b></div>`;
}

function expRowHtml(title, amount, onclick, sub = '') {
  return `<button class="exp-row" onclick="${onclick}">
    <span class="exp-row-main"><span class="exp-row-title">${escHtml(title) || '<i>No name</i>'}</span>${sub ? `<span class="exp-row-sub">${escHtml(sub)}</span>` : ''}</span>
    <span class="exp-row-amt">${amount}</span></button>`;
}

const expEmpty = text => `<div class="exp-empty">${text}</div>`;
const expAddBtn = (key, label) => `<button class="exp-add" onclick="expForm('${key}')">+ ${label}</button>`;

// List of dated rows, newest day first, with a total per day
function expDatedList(key, mapRow) {
  const rows = expRows(key).map(r => ({ ...r, ymd: expYmd(r.cells[0]) }));
  if (!rows.length) return expEmpty('Nothing added yet');
  rows.sort((a, b) => (b.ymd || '').localeCompare(a.ymd || '') || b.index - a.index);
  const amountCol = EXP_FIELDS[key].indexOf('amount');
  let html = '';
  let current = null;
  rows.forEach(r => {
    if (r.ymd !== current) {
      if (current !== null) html += '</div>';
      current = r.ymd;
      const dayTotal = rows.filter(x => x.ymd === r.ymd).reduce((s, x) => s + expNum(x.cells[amountCol]), 0);
      html += `<div class="exp-day"><div class="exp-day-head"><span>${expDateLabel(r.ymd, r.cells[0].shown)}</span><span>${inr(dayTotal)}</span></div>`;
    }
    html += mapRow(r);
  });
  return html + '</div>';
}

// ── ICICI ────────────────────────────────────────────────────────────────────

function expIciciAvailable() {
  const head = expCell('sync', 3, 0);
  const m = head.shown.match(/\d[\d,]*(\.\d+)?/);
  return { head, value: m ? parseFloat(m[0].replace(/,/g, '')) : 0 };
}

function expViewIcici() {
  const avail = expIciciAvailable().value;
  const rows = expRows('icici');
  const planned = rows.reduce((s, r) => s + expNum(r.cells[1]), 0);
  const left = avail - planned;
  return `<div class="exp-stats">
      ${expStat('Available in ICICI', inr(avail), { edit: 'expEditIciciAvailable()' })}
      ${expStat('Planned', inr(planned))}
      ${expStat('Left', inr(left), { cls: left < 0 ? 'neg' : 'pos' })}
    </div>
    ${expAddBtn('icici', 'Add ICICI expense')}
    <div class="exp-list">${rows.length
      ? rows.map(r => expRowHtml(r.cells[0].shown, expAmt(r.cells[1]), `expForm('icici',${r.index})`)).join('')
      : expEmpty('Nothing added yet')}</div>`;
}

function expEditIciciAvailable() {
  const { head, value } = expIciciAvailable();
  expOpenForm({
    title: 'Available in ICICI',
    fields: [{ name: 'amount', label: 'Amount', type: 'number', value }],
    save: v => {
      const text = /\d/.test(head.shown) ? head.shown.replace(/\d[\d,]*(\.\d+)?/, v.amount) : `Available in ICICI : ${v.amount}`;
      return [{ sheet: 'sync', type: 'set', a1: 'A3', v: text }];
    },
  });
}

// ── Variable ─────────────────────────────────────────────────────────────────

function expViewVariable() {
  const budget = expCell('sync', 2, 6);
  const spent  = expCell('sync', 6, 8);
  const rows   = expRows('variable');
  const left   = expNum(budget) - expNum(spent);
  // Days left in this month, counting today
  const [ty, tm, td] = todayStr().split('-').map(Number);
  const daysLeft = new Date(ty, tm, 0).getDate() - td + 1;
  const bar =(label, a1, row, re) => {
    const allotted = expNum(expCell('sync', row, 6));
    const used = rows.filter(r => re.test(r.cells[1].shown)).reduce((s, r) => s + expNum(r.cells[3]), 0);
    const pct = allotted ? Math.min(100, used / allotted * 100) : 0;
    return `<div class="exp-mode" role="button" tabindex="0" onclick="expEditNumber('${a1}', '${label} allotted')">
      <div class="exp-mode-top"><span>${label} <i class="exp-pen">✎</i></span><span>${inr(used)} of ${inr(allotted)}</span></div>
      <div class="exp-bar"><i class="${used > allotted ? 'over' : ''}" style="width:${pct}%"></i></div>
      <div class="exp-mode-left ${allotted - used < 0 ? 'neg' : ''}">${inr(allotted - used)} left</div></div>`;
  };
  return `<div class="exp-stats four">
      ${expStat('Budget', inr(expNum(budget)), { edit: "expEditNumber('G2','Variable budget')" })}
      ${expStat('Spent', inr(expNum(spent)), { fx: !!spent.formula })}
      ${expStat('Left', inr(left), { cls: left < 0 ? 'neg' : 'pos' })}
      ${expStat('Days left', `${daysLeft} <small>${left > 0 ? inr(Math.floor(left / daysLeft)) + '/day' : ''}</small>`)}
    </div>
    <div class="exp-modes">${bar('HDFC', 'G3', 3, /hdfc/i)}${bar('Cash', 'G4', 4, /cash/i)}</div>
    ${expAddBtn('variable', 'Add variable expense')}
    <div class="exp-list">${expDatedList('variable', r =>
      expRowHtml(r.cells[2].shown, expAmt(r.cells[3]), `expForm('variable',${r.index})`, r.cells[1].shown))}</div>`;
}

function expEditNumber(a1, title) {
  const m = a1.match(/^([A-Z])(\d+)$/);
  const cell = expCell('sync', +m[2], m[1].charCodeAt(0) - 65);
  expOpenForm({
    title,
    fields: [{ name: 'amount', label: 'Amount', type: 'number', value: expNum(cell) }],
    save: v => [{ sheet: 'sync', type: 'set', a1, v: v.amount }],
  });
}

// ── Credit card ──────────────────────────────────────────────────────────────

const expIsDayRow = r => r.cells[1].shown === '';

function expViewCard() {
  const billsTotal = expCell('sync', 2, 14);
  const cardTotal  = expCell('sync', 11, 14);
  const shopRows   = expRows('shop');
  const shopTotal  = shopRows.filter(r => !expIsDayRow(r)).reduce((s, r) => s + expNum(r.cells[1]), 0);
  const title = (row, col, fallback) => escHtml(expCell('sync', row, col).shown || fallback);

  // Shopping grouped under its Day rows
  let shop = '';
  let open = false;
  shopRows.forEach((r, i) => {
    if (expIsDayRow(r)) {
      if (open) shop += '</div>';
      const items = [];
      for (let j = i + 1; j < shopRows.length && !expIsDayRow(shopRows[j]); j++) items.push(shopRows[j]);
      shop += `<div class="exp-day"><div class="exp-day-head"><span role="button" onclick="expForm('shop',${r.index})">${escHtml(r.cells[0].shown)} <i class="exp-pen">✎</i></span><span>${inr(items.reduce((s, x) => s + expNum(x.cells[1]), 0))}</span></div>`;
      open = true;
    } else {
      shop += expRowHtml(r.cells[0].shown, expAmt(r.cells[1]), `expForm('shop',${r.index})`);
    }
  });
  if (open) shop += '</div>';

  // Bills are fixed rows N4:O20; P4 adds up the first group
  let bills = '';
  for (let row = 4; row <= 20; row++) {
    const name = expCell('sync', row, 13), amt = expCell('sync', row, 14);
    if (name.shown || amt.shown) bills += expRowHtml(name.shown, expAmt(amt), `expEditBill(${row})`);
    if (row === 8 && expCell('sync', 4, 15).shown) {
      bills += `<div class="exp-subtotal"><span>Subtotal of the rows above</span><span>${expAmt(expCell('sync', 4, 15))}</span></div>`;
    }
  }

  return `<div class="exp-stats">
      ${expStat('Card bills', inr(expNum(billsTotal)), { fx: !!billsTotal.formula })}
      ${expStat('Card spends', inr(expNum(cardTotal)), { fx: !!cardTotal.formula })}
      ${expStat('Shopping', inr(shopTotal))}
    </div>
    <h4 class="exp-sec">${title(21, 0, 'Credit card expenses')}</h4>
    ${expAddBtn('card', 'Add card expense')}
    <div class="exp-list">${expDatedList('card', r =>
      expRowHtml(r.cells[1].shown, expAmt(r.cells[2]), `expForm('card',${r.index})`))}</div>
    <h4 class="exp-sec">${title(2, 10, 'Shopping paid via credit card')}</h4>
    ${expAddBtn('shop', 'Add shopping item')}
    <div class="exp-list">${shop || expEmpty('Nothing added yet')}</div>
    <h4 class="exp-sec">${title(2, 13, 'Credit card bills')} <span class="exp-sec-total">${expAmt(billsTotal)}</span></h4>
    <div class="exp-list">${bills || expEmpty('No bills in the sheet')}</div>`;
}

function expEditBill(row) {
  const name = expCell('sync', row, 13), amt = expCell('sync', row, 14);
  expOpenForm({
    title: 'Edit bill',
    fields: [
      { name: 'item', label: 'Bill', type: 'text', value: name.shown },
      amt.formula
        ? { name: 'amount', label: 'Amount', type: 'formula', value: amt.shown, formula: amt.formula }
        : { name: 'amount', label: 'Amount', type: 'number', value: amt.shown === '' ? '' : expNum(amt) },
    ],
    save: v => [
      { sheet: 'sync', type: 'set', a1: 'N' + row, v: v.item },
      ...(amt.formula ? [] : [{ sheet: 'sync', type: 'set', a1: 'O' + row, v: v.amount }]),
    ],
  });
}

// ── Deal Later ───────────────────────────────────────────────────────────────

function expViewDeal() {
  const rows = expRows('deal');
  const total = rows.reduce((s, r) => s + expNum(r.cells[2]), 0);
  return `<div class="exp-stats">
      ${expStat('To deal later', inr(total))}
      ${expStat('Entries', rows.length)}
    </div>
    ${expAddBtn('deal', 'Add Deal Later entry')}
    <div class="exp-list">${expDatedList('deal', r =>
      expRowHtml(r.cells[1].shown, expAmt(r.cells[2]), `expForm('deal',${r.index})`))}</div>`;
}

// ── Add / edit form ──────────────────────────────────────────────────────────

const EXP_LABELS = { date: 'Date', mode: 'Paid by', item: 'Item', amount: 'Amount' };

function expForm(key, index) {
  const b = EXP_BLOCKS[key];
  const row = index === undefined ? null : expRows(key).find(r => r.index === index);
  const isDay = key === 'shop' && row && expIsDayRow(row);
  const names = isDay ? ['item'] : EXP_FIELDS[key];
  const fields = names.map(name => {
    const j = EXP_FIELDS[key].indexOf(name);
    const cell = row?.cells[j];
    const f = { name, label: isDay ? 'Day name' : EXP_LABELS[name], col: j };
    if (cell?.formula) return { ...f, type: 'formula', value: cell.shown, formula: cell.formula };
    if (name === 'date')   return { ...f, type: 'date', value: row ? expYmd(cell) : todayStr() };
    if (name === 'amount') return { ...f, type: 'number', value: row && cell.shown !== '' ? expNum(cell) : '' };
    if (name === 'mode') {
      let last = EXP_MODES[0];
      try { last = localStorage.getItem('expMode') || last; } catch (e) {}
      const options = row && cell.shown && !EXP_MODES.includes(cell.shown) ? [...EXP_MODES, cell.shown] : EXP_MODES;
      return { ...f, type: 'choice', options, value: row ? cell.shown || last : last };
    }
    return { ...f, type: 'text', value: row ? cell.shown : '' };
  });

  // New shopping items go under a day
  if (key === 'shop' && !row) {
    const days = expRows('shop').filter(expIsDayRow);
    const next = `Day ${days.length + 1}`;
    fields.push({ name: 'day', label: 'Under', type: 'choice',
      options: [...days.map(d => d.cells[0].shown), next], value: days.length ? days[days.length - 1].cells[0].shown : next, newDay: next });
  }

  const toRow = v => EXP_FIELDS[key].map((name, j) => {
    const f = fields.find(x => x.col === j);
    if (!f || f.type === 'formula') return null;
    if (f.type === 'date') return v[name] ? { date: v[name] } : '';
    return v[name];
  });
  const base = { sheet: b.sheet, range: expRange(b), dateCol: b.dateCol };

  expOpenForm({
    title: row ? (isDay ? 'Rename day' : 'Edit ' + EXP_NAMES[key]) : 'Add ' + EXP_NAMES[key],
    fields,
    save: v => {
      if (row) return [{ ...base, type: 'update', index: row.index, match: row.match, row: toRow(v) }];
      if (key !== 'shop') return [{ ...base, type: 'append', row: toRow(v) }];
      const days = expRows('shop');
      const dayAt = days.findIndex(r => expIsDayRow(r) && r.cells[0].shown === v.day);
      if (dayAt < 0) return [{ ...base, type: 'append', row: [v.day, ''] }, { ...base, type: 'append', row: toRow(v) }];
      let end = dayAt;
      while (end + 1 < days.length && !expIsDayRow(days[end + 1])) end++;
      return [{ ...base, type: 'insert', index: days[end].index + 1, row: toRow(v) }];
    },
    del: row ? () => [{ ...base, type: 'delete', index: row.index, match: row.match }] : null,
    onSaved: v => { if (v.mode) try { localStorage.setItem('expMode', v.mode); } catch (e) {} },
  });
}

function expOpenForm(form) {
  state.exp.form = form;
  document.getElementById('exp-form-title').textContent = form.title;
  document.getElementById('exp-form-fields').innerHTML = form.fields.map(f => {
    const id = `exp-f-${f.name}`;
    let input;
    if (f.type === 'choice') {
      input = `<div class="exp-seg" id="${id}">${f.options.map(o =>
        `<button type="button" class="${o === f.value ? 'active' : ''}" data-v="${escHtml(o)}"
          onclick="this.parentNode.querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===this))">${escHtml(o === f.newDay ? '+ ' + o : o)}</button>`).join('')}</div>`;
    } else if (f.type === 'formula') {
      input = `<div class="exp-formula">${escHtml(f.value)} <small>Formula ${escHtml(f.formula)}, edit it in the sheet</small></div>`;
    } else if (f.type === 'number') {
      input = `<input id="${id}" type="number" inputmode="decimal" step="any" value="${f.value}" placeholder="0">`;
    } else {
      input = `<input id="${id}" type="${f.type}" value="${escHtml(f.value)}"${f.name === 'item' ? ' autocomplete="off"' : ''}>`;
    }
    return `<label class="exp-field"><span>${f.label}</span>${input}</label>`;
  }).join('');
  const del = document.getElementById('exp-form-del');
  del.hidden = !form.del;
  del.textContent = 'Delete';
  del.classList.remove('confirm');
  document.getElementById('exp-modal').hidden = false;
  const first = form.fields.find(f => f.name === 'item' || f.name === 'amount');
  if (first && !form.del) setTimeout(() => document.getElementById(`exp-f-${first.name}`)?.focus(), 50);
}

function expCloseForm() {
  document.getElementById('exp-modal').hidden = true;
  state.exp.form = null;
}

async function expSaveForm() {
  const form = state.exp.form;
  if (!form) return;
  const v = {};
  for (const f of form.fields) {
    if (f.type === 'formula') continue;
    if (f.type === 'choice') {
      v[f.name] = document.querySelector(`#exp-f-${f.name} button.active`)?.dataset.v || f.options[0];
      continue;
    }
    const raw = document.getElementById(`exp-f-${f.name}`).value.trim();
    if (f.type === 'number') {
      if (raw === '' || isNaN(parseFloat(raw))) { showToast('Enter an amount'); return; }
      v[f.name] = parseFloat(raw);
    } else {
      if (f.name === 'item' && !raw) { showToast('Enter what it was for'); return; }
      v[f.name] = raw;
    }
  }
  const ops = form.save(v);
  expCloseForm();
  if (await expRun(ops)) form.onSaved?.(v);
}

async function expDeleteForm() {
  const form = state.exp.form;
  const btn = document.getElementById('exp-form-del');
  if (!form?.del) return;
  // Second tap deletes
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = 'Tap again to delete';
    return;
  }
  const ops = form.del();
  expCloseForm();
  await expRun(ops, 'Deleted from sheet');
}
