import { app, auth, db, isFirebaseConfigured, authApi, storeApi } from './firebase-client.js';
const { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged } = authApi;
const firebaseAppApi = isFirebaseConfigured
  ? await import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js')
  : null;

// Every database call shows a "Saving / Loading…" bar and blocks double taps
// (helps on a slow mobile connection).
let busyCount = 0;
function setBusy(delta) {
  busyCount += delta;
  let bar = document.getElementById('busyBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'busyBar'; bar.setAttribute('role','status'); bar.textContent = 'Working… please wait, keep this page open'; document.body.append(bar); }
  bar.classList.toggle('on', busyCount > 0);
}
const track = fn => fn ? async (...args) => { setBusy(1); try { return await fn(...args); } finally { setBusy(-1); } } : fn;
const S = storeApi;
const { collection, doc, query, where, orderBy, serverTimestamp, Timestamp } = S;
const getDoc = track(S.getDoc), getDocs = track(S.getDocs), setDoc = track(S.setDoc), updateDoc = track(S.updateDoc), deleteDoc = track(S.deleteDoc), runTransaction = track(S.runTransaction);
const commitBatch = async ops => { const b = S.writeBatch(db); ops(b); setBusy(1); try { await b.commit(); } finally { setBusy(-1); } };
document.addEventListener('click', e => {
  if (busyCount > 0 && e.target.closest('#app button, #app a.button-link')) { e.preventDefault(); e.stopPropagation(); }
}, true);
function showConnection(isOnline) {
  let bar = document.getElementById('offlineBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'offlineBar'; bar.textContent = 'You are offline. Changes will not save until your internet is back.'; document.body.append(bar); }
  bar.classList.toggle('on', !isOnline);
}
// navigator.onLine can report false even when the app can reach Firebase. Avoid
// showing a false warning at startup; respond only to actual connectivity events.
addEventListener('online', () => showConnection(true));
addEventListener('offline', () => showConnection(false));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

import { CENTRE_DEFAULT, buildPayrollSheets, nextMonthFirst, slipHeading, money, getTime, istDay, istMonth, calculatePayroll, paidMinutes, rupeesInWords, currentMonth, payPeriod, upiPayLink } from './logic.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const state = { user: null, profile: null, users: [], privateTeachers: [], sessions: [], live: null, corrections: [], payroll: [], settings: {}, tab: 'Overview', month: currentMonth(), preview: false, suppressAuth: false };

function notice(message, type = 'info') {
  let host = $('#toastHost');
  if (!host) { host = document.createElement('div'); host.id = 'toastHost'; document.body.append(host); }
  const item = document.createElement('div'); item.className = `toast ${type}`; item.textContent = message; host.append(item);
  setTimeout(() => item.remove(), 4200);
}
const safePhoto = u => { const p = u?.photo; return typeof p === 'string' && p.startsWith('data:image/') ? p : ''; };
function avatarHtml(user, cls = '') {
  const photo = safePhoto(user);
  return `<span class="avatar ${cls}">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initials(user?.name))}</span>`;
}
function initials(name) { return String(name || '?').trim().split(/\s+/).slice(0,2).map(x => x[0]).join('').toUpperCase(); }
function dateLabel(value, options = {}) {
  const date = getTime(value); if (!date || Number.isNaN(date.valueOf())) return '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...options }).format(date);
}
function timeLabel(value) {
  const date = getTime(value); if (!date || Number.isNaN(date.valueOf())) return '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(date);
}
function durationLabel(minutes) { const n = Math.max(0, Math.round(minutes || 0)); return `${Math.floor(n/60)}h ${String(n%60).padStart(2,'0')}m`; }
function todaySessions() { const day = istDay(new Date()); return state.sessions.filter(s => istDay(s.startedAt) === day); }


const istInputValue = date => new Date(date.getTime() + 330*60000).toISOString().slice(0,16);
const DAY_NAMES = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
function formDialog({ eyebrow = '', title, intro = '', fields, submit = 'Save' }) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog'); dlg.className = 'upi-dialog form-dialog';
    const field = f => {
      const v = f.value ?? '';
      if (f.type === 'days') return `<fieldset class="day-picks"><legend>${esc(f.label)}</legend>${DAY_NAMES.map((d,i)=>`<label class="day-pick"><input type="checkbox" name="${esc(f.name)}" value="${i+1}" ${(f.value||[]).includes(i+1)?'checked':''}><span>${d}</span></label>`).join('')}</fieldset>`;
      if (f.type === 'checkbox') return `<label class="check-line"><input type="checkbox" name="${esc(f.name)}" ${f.value?'checked':''}><span>${esc(f.label)}</span></label>`;
      if (f.type === 'select') return `<label>${esc(f.label)}<select name="${esc(f.name)}">${f.options.map(o=>`<option value="${esc(o[0])}" ${o[0]===f.value?'selected':''}>${esc(o[1])}</option>`).join('')}</select></label>`;
      return `<label>${esc(f.label)}<input name="${esc(f.name)}" type="${f.type||'text'}" value="${esc(v)}" ${f.required?'required':''} ${f.min!=null?`min="${f.min}"`:''} ${f.step?`step="${f.step}"`:''} ${f.placeholder?`placeholder="${esc(f.placeholder)}"`:''}>${f.hint?`<small class="field-hint">${esc(f.hint)}</small>`:''}</label>`;
    };
    dlg.innerHTML = `<div class="dialog-close"><button type="button" aria-label="Close">×</button></div><div class="eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2>${intro?`<p class="muted">${esc(intro)}</p>`:''}<form class="form-stack">${fields.map(field).join('')}<button class="primary full-width" type="submit">${esc(submit)}</button></form>`;
    document.body.append(dlg); dlg.showModal();
    let result = null;
    $('.dialog-close button', dlg).onclick = () => dlg.close();
    $('form', dlg).onsubmit = event => {
      event.preventDefault(); const fd = new FormData(event.currentTarget); const out = {};
      for (const f of fields) {
        if (f.type === 'days') out[f.name] = fd.getAll(f.name).map(Number).sort();
        else if (f.type === 'checkbox') out[f.name] = fd.get(f.name) === 'on';
        else if (f.type === 'number') out[f.name] = Number(fd.get(f.name));
        else out[f.name] = String(fd.get(f.name) ?? '').trim();
      }
      result = out; dlg.close();
    };
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
  });
}
const teacherFields = (t = {}, privateRow = {}, includeActive = false) => [
  { name:'rate', label:'Hourly rate (₹)', type:'number', value:t.rate ?? state.settings.defaultRate ?? 150, min:1, step:1, required:true },
  { name:'defaultHours', label:'Usual class hours per day', type:'number', value:t.defaultHours ?? 3, min:0.5, step:0.5, required:true },
  { name:'shiftStart', label:'Usual class start time', type:'time', value:t.shiftStart || '09:00', required:true },
  { name:'workDays', label:'Usual teaching days', type:'days', value:t.workDays || [1,2,3,4,5,6] },
  { name:'employeeId', label:'Employee ID', value:t.employeeId || '', placeholder:'ICFLB-009' },
  { name:'designation', label:'Designation', value:t.designation || 'Teacher' },
  { name:'joinDate', label:'Date of joining', type:'date', value:t.joinDate || '' },
  { name:'department', label:'Subject / department', value:t.department || '' },
  { name:'phone', label:'Phone number (only the admin can see this)', type:'tel', value:privateRow.phone || '', placeholder:'98765 43210' },
  { name:'upiId', label:'UPI ID (only the admin can see this)', value:privateRow.upiId || '', placeholder:'name@upi' },
  ...(includeActive ? [{ name:'active', label:'Teacher can sign in (untick to disable access)', type:'checkbox', value:t.active !== false }] : [])
];
function renderConnect() {
  $('#app').innerHTML = `<main class="connect"><section class="connect-card"><img class="brand-logo" src="icon-192.png" alt=""><div class="eyebrow">Your centre workspace</div><h1>Integrity Center <span>For Teachers</span></h1><p class="muted">Hours, approvals and salary slips, together.</p><div class="setup-note"><strong>One-time Firebase connection needed</strong><p>This project is ready for Firebase Hosting and Firestore. Add the web app settings in <code>firebase-config.js</code>, then publish it. The quick-start guide shows the exact clicks.</p><a class="button-link secondary" href="README.md" target="_blank">Open setup guide</a></div><p class="small">The demo opens with sample data stored only in this browser.</p><button id="demoButton" class="primary">Preview the app</button></section></main>`;
  $('#demoButton').onclick = () => { state.preview = true; renderDemoLogin(); };
}
function loginScreen(kind = 'teacher') {
  const admin = kind === 'admin';
  $('#app').innerHTML = `<main class="login-shell"><aside class="login-art"><div class="brand"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></div><div class="art-copy"><span class="eyebrow">INTEGRITY · LEARNING · GROWTH</span><h1>Good work,<br>beautifully organised.</h1><p>Teaching hours and monthly payroll, without the spreadsheet scramble.</p></div><div class="art-foot">Made for small learning centres · ₹ INR</div></aside><section class="login-main"><div class="login-top"><a href="./" class="brand compact"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></a><button id="demoSwitch" class="text-button">${state.preview ? 'Demo mode' : ''}</button></div><div class="auth-card"><div class="eyebrow">SECURE WORKSPACE</div><h2>${admin ? 'Admin sign in' : 'Teacher sign in'}</h2><p class="muted">${admin ? 'Manage your centre and review the month.' : 'Submit your class hours and check your history.'}</p><div class="role-switch"><button class="${!admin?'selected':''}" data-role="teacher">Teacher</button><button class="${admin?'selected':''}" data-role="admin">Admin</button></div><form id="loginForm" class="form-stack"><label>Email<input name="email" type="email" autocomplete="username" required placeholder="you@example.com"></label><label>Password<input name="password" type="password" autocomplete="current-password" required minlength="8" placeholder="Your password"></label><button class="primary" type="submit">Sign in <span>→</span></button><p id="authError" class="error-text" aria-live="polite"></p></form>${!admin ? `<div class="signup-separator"><span>First time here?</span></div><button id="requestAccess" class="secondary full-width">Request teacher access</button><p class="tiny muted center">Your account stays pending until the admin approves it.</p>` : `<p class="tiny muted center">Admin accounts are created during setup. No public admin sign-up.</p>`}</div><div class="login-legal">Your records are private to your centre.</div></section></main>`;
  $$('.role-switch button').forEach(b => b.onclick = () => loginScreen(b.dataset.role));
  $('#loginForm').onsubmit = async event => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const credential = await signInWithEmailAndPassword(auth, data.email.trim().toLowerCase(), data.password);
      const snap = await getDoc(doc(db, 'users', credential.user.uid));
      if (!snap.exists()) { await signOut(auth); throw new Error('Your account is not set up yet. Ask your admin for access.'); }
      const profile = snap.data();
      if (!profile.active || profile.role === 'pending') { await signOut(auth); throw new Error('Your access is waiting for admin approval.'); }
      if ((admin && profile.role !== 'admin') || (!admin && profile.role === 'admin')) {
        await signOut(auth); throw new Error(admin ? 'This account is not an admin account.' : 'Please use the Admin sign-in screen for this account.');
      }
      state.user = credential.user; state.profile = profile; await loadWorkspace();
    } catch (error) { $('#authError').textContent = friendlyError(error); }
  };
  if ($('#requestAccess')) $('#requestAccess').onclick = registerTeacher;
  if ($('#demoSwitch')) $('#demoSwitch').onclick = () => { if (state.preview) renderDemoLogin(); };
}
function friendlyError(error) {
  const code = error?.code || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Email or password didn’t match.';
  if (code.includes('email-already-in-use')) return 'An account already exists for this email. Try signing in.';
  if (code.includes('weak-password')) return 'Choose a password with at least 8 characters.';
  if (code.includes('network-request-failed')) return 'You appear to be offline. Check your connection and try again.';
  if (code.includes('permission-denied')) return 'This action is not allowed for your account.';
  return error?.message || 'Something went wrong. Please try again.';
}
async function registerTeacher() {
  const name = prompt('Your full name'); if (!name?.trim()) return;
  const phone = (prompt('Your phone number (the admin may call you)') || '').replace(/[^\d+ ]/g, '').trim().slice(0, 20);
  if (!phone) { notice('A phone number is needed so the admin can reach you.', 'error'); return; }
  const email = prompt('Your email address'); if (!email?.trim()) return;
  const password = prompt('Create a password (at least 8 characters)'); if (!password) return;
  state.suppressAuth = true;
  try {
    const normalizedEmail=email.trim().toLowerCase();
    const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
    await setDoc(doc(db, 'users', credential.user.uid), {
      uid: credential.user.uid, name: name.trim(), email: normalizedEmail, role: 'pending', active: false, phone, createdAt: serverTimestamp()
    });
    await signOut(auth);
    notice('Access request sent. The admin must approve it before you can use TuitionOS.', 'success');
  } catch (error) { if(auth.currentUser)await signOut(auth); notice(friendlyError(error), 'error'); }
  finally { state.suppressAuth = false; }
}

async function loadWorkspace() {
  const profileSnap = await getDoc(doc(db, 'users', state.user.uid));
  if (!profileSnap.exists()) { await signOut(auth); loginScreen('teacher'); return; }
  state.profile = profileSnap.data();
  if (!state.profile.active || state.profile.role === 'pending') { renderPending(); return; }
  if (state.profile.role === 'teacher') {
    state.settings = { centreName:CENTRE_DEFAULT.name, defaultRate:150 };
    const active = await getDoc(doc(db, 'activeSessions', state.user.uid)); state.live = active.exists() ? { id: active.data().sessionId, ...active.data() } : null;
    const sessions = await getDocs(query(collection(db, 'sessions'), where('teacherId', '==', state.user.uid)));
    state.sessions = sessions.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>getTime(b.startedAt)-getTime(a.startedAt));
    const pays = await getDocs(query(collection(db, 'payroll'), where('teacherId', '==', state.user.uid)));
    state.payroll = pays.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>String(b.month).localeCompare(a.month));
    const reqs = await getDocs(query(collection(db, 'correctionRequests'), where('teacherId', '==', state.user.uid)));
    state.corrections = reqs.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>getTime(b.createdAt)-getTime(a.createdAt));
  } else {
    const [users, sessions, live, corrections, pays, config] = await Promise.all([
      getDocs(collection(db, 'users')), getDocs(query(collection(db, 'sessions'), orderBy('startedAt', 'desc'))),
      getDocs(collection(db, 'activeSessions')), getDocs(query(collection(db, 'correctionRequests'), orderBy('createdAt', 'desc'))),
      getDocs(query(collection(db, 'payroll'), orderBy('month', 'desc'))), getDoc(doc(db, 'settings', 'centre'))
    ]);
    state.users = users.docs.map(d => ({ uid: d.id, ...d.data() }));
    state.sessions = sessions.docs.map(d => ({ id: d.id, ...d.data() }));
    state.live = live.docs.map(d => ({ id: d.id, ...d.data() }));
    state.corrections = corrections.docs.map(d => ({ id: d.id, ...d.data() }));
    state.payroll = pays.docs.map(d => ({ id: d.id, ...d.data() }));
    state.settings = config.exists() ? config.data() : { centreName: CENTRE_DEFAULT.name, defaultRate: 150 };
    if (state.profile.role === 'admin') {
      const privateRows = await getDocs(collection(db, 'teacherPrivate'));
      state.privateTeachers = privateRows.docs.map(d => ({ uid: d.id, ...d.data() }));
    } else state.privateTeachers = [];
  }
  renderWorkspace();
}
function renderPending() {
  $('#app').innerHTML = `<main class="pending-shell"><section class="pending-card"><img class="brand-logo" src="icon-192.png" alt=""><div class="eyebrow">ACCESS REQUEST RECEIVED</div>${state.profile.role==='rejected'?'<h1>Request declined.</h1><p class="muted">The admin did not approve this request. Please contact the centre if you think this is a mistake.</p>':'<h1>You’re on the list.</h1><p class="muted">Your admin needs to approve your account before you can enter hours or see centre records.</p>'}<div class="profile-chip">${avatarHtml(state.profile,'')}<span><b>${esc(state.profile.name)}</b><small>${esc(state.profile.email)}</small></span><span class="pill amber">${state.profile.role==='rejected'?'Declined':'Waiting'}</span></div><button id="pendingOut" class="secondary full-width">Sign out</button>${state.profile.role==='rejected'?'':'<p class="tiny muted center">This page will update when the admin activates your account.</p>'}</section></main>`;
  $('#pendingOut').onclick = () => signOut(auth);
}

function renderWorkspace() { state.profile.role === 'teacher' ? renderTeacher() : renderAdmin(); }
function shell(content, title = 'Overview') {
  const admin = state.profile.role === 'admin';
  const tabs = admin ? ['Overview','Approvals','Team','Payroll','Settings'] : state.profile.role === 'accountant' ? ['Overview','Payroll'] : ['My hours','My payslips'];
  const navItems=tabs.map((t,i)=>`<button class="nav-item ${(t===title)?'active':''}" data-tab="${esc(t)}"><span class="nav-icon">${['◫','◷','♙','₹','⚙'][i] || '◫'}</span><span>${esc(t)}</span>${t==='Approvals'&&state.sessions.filter(s=>s.status==='pending').length?`<i class="nav-count">${state.sessions.filter(s=>s.status==='pending').length}</i>`:''}</button>`).join('');
  $('#app').innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="brand" href="#"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></a><div class="centre-chip"><span class="centre-dot"></span>${esc(state.settings.centreName || 'Integrity Centre')}</div><nav class="nav">${navItems}</nav><div class="sidebar-bottom"><div class="user-mini" id="editProfile" role="button" tabindex="0" title="Change my photo">${avatarHtml(state.profile,'')}<span><b>${esc(state.profile.name)}</b><small>${state.profile.role==='admin'?'Centre admin':state.profile.role==='accountant'?'Accountant':'Teacher'}</small></span></div><button id="signOut" class="signout">↪ <span>Sign out</span></button></div></aside><main class="main"><header class="mobile-header"><a class="brand compact" href="#"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></a><span class="mobile-actions"><button id="mobileProfile" class="text-button" aria-label="Change my photo">${avatarHtml(state.profile,'tiny-avatar')}</button><button id="mobileSignOut" class="text-button">Sign out</button></span></header><div class="content">${content}</div><nav class="mobile-nav">${navItems}</nav></main></div>`;
  $('#signOut').onclick = $('#mobileSignOut').onclick = async () => { await signOut(auth); state.profile = null; loginScreen('teacher'); };
  $('#editProfile').onclick = $('#mobileProfile').onclick = editMyPhoto;
  $('#editProfile').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editMyPhoto(); } };
  $$('.nav-item').forEach(button => button.onclick = () => { state.tab = button.dataset.tab; renderWorkspace(); });
  if (state.preview) {
    document.querySelectorAll('.demo-banner').forEach(x=>x.remove());const banner=document.createElement('div');banner.className='demo-banner';banner.innerHTML='DEMO PREVIEW · Sample data only <button id="exitDemo">Exit demo</button>';
    document.body.append(banner);$('#exitDemo').onclick=()=>{state.preview=false;document.querySelector('.demo-banner')?.remove();renderDemoLogin();};
  }
}

function renderTeacher() {
  if (state.tab === 'My payslips') {
    shell(renderTeacherPayslips(), 'My payslips');
    $$('.teacher-slip').forEach(b=>b.onclick=()=>printSlip(state.user.uid,state.payroll.find(p=>p.id===b.dataset.id)));
    return;
  }
  const profile = state.profile;
  const history = state.sessions.slice(0, 12);
  const today = todaySessions();
  const hasToday = today.length > 0 || Boolean(state.live);
  const localNow = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).format(new Date());
  const weekdayName = new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Kolkata',weekday:'short'}).format(new Date());
  const weekday = ({Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6,Sun:7})[weekdayName];
  const workDays = profile.workDays || [1,2,3,4,5,6];
  const shouldRemind = !hasToday && workDays.includes(weekday) && localNow >= (profile.shiftStart || '09:00');
  const liveMins = state.live ? Math.max(0, Math.floor((Date.now() - getTime(state.live.startedAt).getTime())/60000)) : 0;
  const runLong = Boolean(state.live) && liveMins > Number(profile.defaultHours||3)*60 + 30;
  const historyRows = history.map(s => `<tr><td>${dateLabel(s.startedAt,{year:'numeric'})}</td><td><span class="type-pill ${s.sessionType}">${s.sessionType==='extra'?'Extra class':'Regular'}</span></td><td>${timeLabel(s.startedAt)} – ${timeLabel(s.endedAt)}${s.timeEdited?'<small class="table-sub">time entered by you</small>':''}</td><td>${durationLabel(sessionMinutesSafe(s))}<small class="table-sub">counts as ${durationLabel(paidMinutes(s))}</small></td><td><span class="status ${esc(s.status)}">${statusLabel(s.status)}</span></td><td>${s.status==='rejected'?`<button class="table-action request-correction" data-id="${esc(s.id)}">Ask admin</button>`:''}</td></tr>`).join('');
  const content = `<div class="page-head"><div><div class="eyebrow">${dateLabel(new Date(),{weekday:'long',month:'long',day:'numeric'})}</div><h1>Good ${greeting()}, ${esc(profile.name.split(' ')[0])}</h1><p class="muted">Your hours are reviewed by the centre admin before they count toward payroll.</p></div><span class="pill soft">₹${Number(profile.rate||150).toLocaleString('en-IN')} / hour</span></div>
  ${runLong?`<div class="reminder amber-reminder"><span class="reminder-icon">!</span><div><b>Your class timer is still running</b><p>It has been running ${durationLabel(liveMins)}, longer than your usual ${Number(profile.defaultHours||3)} h. If you have finished, tap “I’ve left class”. If you left earlier, tap “I left earlier” and enter your real end time.</p></div></div>`:''}
  ${shouldRemind?`<div class="reminder"<span class="reminder-icon">◷</span><div><b>Haven’t logged today’s class yet?</b><p>Your usual start time is ${esc(profile.shiftStart || '09:00')}. Start your timer when your class begins.</p></div></div>`:''}
  <div class="teacher-grid"><section class="panel timer-panel"><div class="panel-top"><div><div class="eyebrow">TODAY’S CLASS TIME</div><h2>${state.live?'Your class is in progress':'Ready when you are'}</h2></div><span class="live-dot ${state.live?'on':''}"></span></div>${state.live?`<div class="timer-display" id="timerDisplay">${durationLabel(liveMins)}</div><p class="muted">Started ${timeLabel(state.live.startedAt)} · ${state.live.sessionType==='extra'?'Extra class':'Regular hours'}</p><button id="endClass" class="danger full-width">I’ve left class <span>↗</span></button><p class="tiny muted center">Your end time will be recorded now and sent for review.</p><button id="fixEnd" class="text-button full-width" type="button">I left earlier. Set my end time</button>`:`<div class="timer-icon">◷</div><p class="muted">Tap when you enter class. TuitionOS will time the session for you.</p><label class="field-label">What are you teaching?<select id="sessionType"><option value="regular">Regular class</option><option value="extra">Extra class</option></select></label><label class="field-label">Class note <span class="optional">optional</span><input id="sessionNote" maxlength="120" placeholder="e.g. Grade 9 Mathematics"></label><button id="startClass" class="primary full-width">I’m in class now <span>→</span></button><button id="forgotStart" class="text-button full-width" type="button">I forgot to start earlier</button>`}</section>
  <section class="panel today-panel"><div class="eyebrow">THIS MONTH</div><h2>Your hours at a glance</h2><div class="stats-row"><div><strong>${today.length}</strong><small>sessions today</small></div><div><strong>${state.sessions.filter(s=>s.status==='pending').length}</strong><small>waiting review</small></div><div><strong>${state.payroll.find(p=>p.status==='approved')?money(state.payroll.find(p=>p.status==='approved').netSalary):'—'}</strong><small>latest approved pay</small></div></div><div class="tip-box"><span>✦</span><p>Submitted sessions are locked. If something looks wrong, ask the admin to correct it.</p></div><div class="tip-box"><span>☎</span><p>Tip: add this page to your phone’s home screen (browser menu → Add to Home screen) so you can open it like an app.</p></div></section></div>
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">YOUR RECORD</div><h2>Recent class sessions</h2></div><span class="quiet">${state.sessions.length} total</span></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Time</th><th>Duration</th><th>Status</th><th></th></tr></thead><tbody>${historyRows||'<tr><td colspan="6" class="empty-row">Your submitted sessions will show here.</td></tr>'}</tbody></table></div></section>
  ${state.corrections.length?`<section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">FOLLOW-UP</div><h2>Correction requests</h2></div></div>${state.corrections.slice(0,5).map(c=>`<div class="list-row"><span>${esc(c.reason)}</span><span class="status ${esc(c.status||'pending')}">${statusLabel(c.status||'pending')}</span></div>`).join('')}</section>`:''}`;
  shell(content, 'My hours');
  if (state.live) {
    $('#endClass').onclick = () => endClass();
    $('#fixEnd').onclick = () => endClass(true);
    const timer = setInterval(() => { if (!$('#timerDisplay')) return clearInterval(timer); $('#timerDisplay').textContent = durationLabel(Math.floor((Date.now()-getTime(state.live.startedAt).getTime())/60000)); }, 15000);
  } else { $('#startClass').onclick = startClass; $('#forgotStart').onclick = forgotStart; }
  $$('.request-correction').forEach(button => button.onclick = () => requestCorrection(button.dataset.id));
  if(state.preview)bindDemoTeacherControls();
}
function greeting() { const h = Number(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date())); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; }
function sessionMinutesSafe(session) { return Math.max(0, Math.round((getTime(session.endedAt) - getTime(session.startedAt)) / 60000)); }
function statusLabel(status) { return ({pending:'Waiting review',approved:'Approved',rejected:'Needs correction',draft:'Draft',paid:'Paid',inactive:'Inactive'})[status] || status || 'Pending'; }

const MAX_BACK_MS = 2 * 86400000; // teachers may correct up to 2 days back
const nowGuess = () => istInputValue(new Date());
const parseIst = v => new Date(v + ':00+05:30');

async function startClass() {
  const type = $('#sessionType').value; const note = $('#sessionNote').value.trim();
  if (type === 'extra' && note.length < 3) { notice('Add a short note for the extra class first.', 'error'); $('#sessionNote').focus(); return; }
  await startClassAt(type, note, null);
}
async function startClassAt(type, note, backdate) {
  const sessionRef = doc(collection(db, 'sessions'));
  try {
    await runTransaction(db, async tx => {
      const activeRef = doc(db, 'activeSessions', state.user.uid); const active = await tx.get(activeRef);
      if (active.exists()) throw new Error('You already have a class timer running. End it before starting another.');
      const data = { teacherId: state.user.uid, teacherName: state.profile.name, sessionId: sessionRef.id, sessionType: type, note, startedAt: backdate ? Timestamp.fromDate(backdate) : serverTimestamp() };
      if (backdate) data.backdated = true;
      tx.set(activeRef, data);
    });
    await loadWorkspace(); notice(backdate ? 'Timer started from the time you entered.' : 'Class timer started. Tap “I’ve left class” when you finish.', 'success');
    return true;
  } catch (error) { notice(friendlyError(error), 'error'); return false; }
}
async function forgotStart() {
  if (state.preview) { notice('This is available in the connected app.'); return; }
  const dh = Number(state.profile.defaultHours || 3);
  const v = await formDialog({ eyebrow:'FORGOT TO START', title:'Enter your class time', intro:'Enter when your class really began. If it has already finished, also enter when it ended. The admin will see that you entered the time and must approve it.', fields:[
    { name:'type', label:'What did you teach?', type:'select', value:'regular', options:[['regular','Regular class'],['extra','Extra class']] },
    { name:'note', label:'Class note (needed for extra class)', placeholder:'e.g. Grade 9 Mathematics' },
    { name:'startedAt', label:'Class started at (India time)', type:'datetime-local', value:istInputValue(new Date(Date.now() - dh*3600000)), required:true },
    { name:'endedAt', label:'Class ended at (leave empty if still in class)', type:'datetime-local', value:istInputValue(new Date()) } ], submit:'Save' });
  if (!v) return;
  if (v.type === 'extra' && v.note.length < 3) { notice('Add a short note for the extra class.', 'error'); return; }
  const start = parseIst(v.startedAt); const now = Date.now();
  if (!(start.getTime() <= now)) { notice('Start time cannot be in the future.', 'error'); return; }
  if (now - start.getTime() > MAX_BACK_MS - 60000) { notice('You can enter a time up to 2 days back. Ask the admin for older days.', 'error'); return; }
  const end = v.endedAt ? parseIst(v.endedAt) : null;
  if (end && (!(end > start) || end.getTime() > now + 60000)) { notice('End time must be after the start and not in the future.', 'error'); return; }
  const ok = await startClassAt(v.type, v.note, now - start.getTime() < 120000 ? null : start);
  if (ok && end) await endClassAt(end.getTime() > now - 120000 ? null : end);
}
async function endClass(askTime) {
  if (state.preview) { notice('This is available in the connected app.'); return; }
  const start = getTime(state.live?.startedAt); const dh = Number(state.profile.defaultHours || 3);
  const veryLong = start && (Date.now() - start.getTime()) > dh*3600000 + 2*3600000;
  if (!askTime && !veryLong) return endClassAt(null);
  const guess = veryLong ? new Date(Math.min(Date.now(), start.getTime() + dh*3600000)) : new Date();
  const v = await formDialog({ eyebrow:'END TIME', title:'When did your class end?', intro: veryLong ? 'Your timer has been running a long time. Enter when you really left. The admin will review it.' : 'Enter the time you really left class. The admin will see that you entered it.', fields:[
    { name:'endedAt', label:'Class ended at (India time)', type:'datetime-local', value:istInputValue(guess), required:true } ], submit:'Submit' });
  if (!v) return;
  const end = parseIst(v.endedAt); const now = Date.now();
  if (!start || !(end > start) || end.getTime() > now + 60000) { notice('End time must be after the start and not in the future.', 'error'); return; }
  if (now - end.getTime() > MAX_BACK_MS - 60000) { notice('You can enter a time up to 2 days back. Ask the admin for older days.', 'error'); return; }
  return endClassAt(now - end.getTime() < 120000 ? null : end);
}
async function endClassAt(end) {
  const activeRef = doc(db, 'activeSessions', state.user.uid);
  try {
    await runTransaction(db, async tx => {
      const active = await tx.get(activeRef); if (!active.exists()) throw new Error('No active class timer was found.');
      const s = active.data(); const sessionRef = doc(db, 'sessions', s.sessionId);
      const data = { id:s.sessionId, teacherId:state.user.uid, teacherName:state.profile.name, sessionType:s.sessionType, note:s.note||'', startedAt:s.startedAt, endedAt:end ? Timestamp.fromDate(end) : serverTimestamp(), submittedAt:serverTimestamp(), status:'pending' };
      if (end || s.backdated) data.timeEdited = true;
      tx.set(sessionRef, data);
      tx.delete(activeRef);
    });
    await loadWorkspace(); notice('Time submitted for admin review. Your history is now locked.', 'success');
  } catch (error) { notice(friendlyError(error), 'error'); }
}
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const size = 220, c = document.createElement('canvas'); c.width = c.height = size;
      const side = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      let q = 0.85, out = c.toDataURL('image/jpeg', q);
      while (out.length > 60000 && q > 0.3) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
      out.length > 70000 ? reject(new Error('That photo is too big. Try another one.')) : resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture. Choose a photo.')); };
    img.src = url;
  });
}
function editMyPhoto() {
  const dlg = document.createElement('dialog'); dlg.className = 'upi-dialog form-dialog';
  let chosen = null;
  dlg.innerHTML = `<div class="dialog-close"><button type="button" aria-label="Close">×</button></div><div class="eyebrow">MY PROFILE</div><h2>${esc(state.profile.name)}</h2><p class="muted">Choose a clear photo of your face. It shows in the app and on your salary slip.</p><div class="photo-edit"><span id="photoPreview">${avatarHtml(state.profile,'big-avatar')}</span></div><form class="form-stack"><label>Photo<input id="photoFile" type="file" accept="image/*"></label><button class="primary full-width" id="photoSave" type="submit" disabled>Save photo</button>${safePhoto(state.profile)?'<button class="secondary full-width" id="photoRemove" type="button">Remove photo</button>':''}<p id="photoErr" class="error-text" aria-live="polite"></p></form>`;
  document.body.append(dlg); dlg.showModal();
  $('.dialog-close button', dlg).onclick = () => dlg.close();
  dlg.addEventListener('close', () => dlg.remove());
  const save = async photo => {
    if (state.preview) { state.profile.photo = photo; const u = (state.users||[]).find(x=>x.uid===state.profile.uid); if (u) u.photo = photo; dlg.close(); renderWorkspace(); return; }
    try {
      await updateDoc(doc(db,'users',state.profile.uid),{ photo });
      state.profile.photo = photo; const u = (state.users||[]).find(x=>x.uid===state.profile.uid); if (u) u.photo = photo;
      dlg.close(); renderWorkspace(); notice(photo ? 'Photo saved.' : 'Photo removed.', 'success');
    } catch (e) { $('#photoErr', dlg).textContent = friendlyError(e); }
  };
  $('#photoFile', dlg).onchange = async e => {
    const f = e.target.files[0]; $('#photoErr', dlg).textContent = ''; if (!f) return;
    try { chosen = await shrinkPhoto(f); $('#photoPreview', dlg).innerHTML = avatarHtml({ name: state.profile.name, photo: chosen }, 'big-avatar'); $('#photoSave', dlg).disabled = false; }
    catch (err) { chosen = null; $('#photoSave', dlg).disabled = true; $('#photoErr', dlg).textContent = err.message; }
  };
  $('form', dlg).onsubmit = ev => { ev.preventDefault(); if (chosen) save(chosen); };
  if ($('#photoRemove', dlg)) $('#photoRemove', dlg).onclick = () => save('');
}
async function requestCorrection(sessionId) {
  const reason = prompt('What needs correcting? Your admin will review the request.'); if (!reason?.trim()) return;
  try { await setDoc(doc(collection(db,'correctionRequests')), { teacherId:state.user.uid, sessionId, reason:reason.trim(), createdAt:serverTimestamp(), status:'pending' }); await loadWorkspace(); notice('Correction request sent.', 'success'); }
  catch (error) { notice(friendlyError(error), 'error'); }
}

function renderAdmin() {
  const role = state.profile.role; const isAdmin = role === 'admin';
  const users = state.users || [];
  const staff = users.filter(u => u.role === 'teacher' || u.role === 'accountant');
  const teachers = staff.filter(u => u.role === 'teacher');
  const pendingProfiles = users.filter(u => u.role === 'pending');
  const declinedProfiles = users.filter(u => u.role === 'rejected');
  const pendingSessions = state.sessions.filter(s => s.status === 'pending');
  const monthPayroll = state.payroll.filter(p => p.month === state.month);
  const approvedMonth = state.sessions.filter(s => s.status === 'approved' && istMonth(s.startedAt) === state.month);
  const monthPreview = teachers.filter(t => t.active).map(t => ({ teacher:t, values:calculatePayroll({ sessions:state.sessions, rate:t.rate||150, month:state.month, ...adjustmentFor(t.uid) }) }));
  let content = '';
  if (state.tab === 'Overview' || state.tab === 'Dashboard') {
    const activeTimers = state.live || [];
    content = `<div class="page-head"><div><div class="eyebrow">${esc(dateLabel(new Date(),{weekday:'long',month:'long',day:'numeric'}))} · ${esc(state.settings.centreName||'Your centre')}</div><h1>${isAdmin?'Your centre, at a glance':'Payroll workspace'}</h1><p class="muted">${isAdmin?'A calm overview of classes, approvals and the month ahead.':'Review records and prepare the monthly payroll draft.'}</p></div><button class="quiet-button" data-jumpto="Payroll">${esc(state.month)} payroll →</button></div>
    ${backupBannerHtml(isAdmin)}<div class="metric-grid"><section class="metric-card"><span class="metric-icon purple">◷</span><small>Needs your review</small><strong>${pendingSessions.length}</strong><span>${pendingProfiles.length} account requests</span></section><section class="metric-card"><span class="metric-icon blue">♙</span><small>Active teachers</small><strong>${teachers.filter(t=>t.active).length}</strong><span>${teachers.length} teacher accounts</span></section><section class="metric-card"><span class="metric-icon orange">◉</span><small>Live class timers</small><strong>${activeTimers.length}</strong><span>In progress right now</span></section><section class="metric-card"><span class="metric-icon green">₹</span><small>Approved hours this month</small><strong>${(approvedMonth.reduce((a,s)=>a+sessionMinutesSafe(s),0)/60).toFixed(2)}h</strong><span>Regular and extra classes</span></section></div>
    ${liveHtml(isAdmin)}<div class="overview-grid"><section class="panel"><div class="panel-heading"><div><div class="eyebrow">QUICK ACTIONS</div><h2>What needs attention</h2></div><button class="table-action" data-jumpto="Approvals">See all →</button></div>${pendingSessions.slice(0,5).map(s=>`<div class="list-row">${avatarHtml(userById(s.teacherId)||{name:s.teacherName},'tiny-avatar')}<span class="list-main"><b>${esc(s.teacherName)}</b><small>${s.sessionType==='extra'?'Extra class':'Regular class'} · ${dateLabel(s.startedAt)} · ${durationLabel(sessionMinutesSafe(s))} (counts as ${durationLabel(paidMinutes(s))})</small></span><button class="outline-button approve-session" data-id="${esc(s.id)}">Review</button></div>`).join('')||'<div class="empty-card">All caught up. No class sessions need review.</div>'}</section><section class="panel"><div class="panel-heading"><div><div class="eyebrow">MONTHLY PAYROLL</div><h2>${esc(state.month)}</h2></div><button class="table-action" data-jumpto="Payroll">Open →</button></div>${monthPreview.slice(0,5).map(x=>`<div class="payroll-mini"><span>${esc(x.teacher.name)}</span><b>${money(x.values.netSalary)}</b></div>`).join('')||'<div class="empty-card">Approve class hours to preview payroll.</div>'}<div class="quiet-total"><span>Estimated net payroll</span><strong>${money(monthPreview.reduce((sum,x)=>sum+x.values.netSalary,0))}</strong></div></section></div>`;
  } else if (state.tab === 'Approvals') {
    content = `<div class="page-head"><div><div class="eyebrow">REVIEW INBOX</div><h1>Approvals</h1><p class="muted">Check each submitted timer before it counts toward the teacher’s pay.</p></div><span class="pill amber">${pendingSessions.length} waiting</span></div><section class="panel table-panel"><div class="panel-heading"><div><h2>Class sessions</h2><p class="muted">Start and end times are recorded by TuitionOS. Submitted entries are locked for teachers.</p></div>${isAdmin?bulkHtml(pendingSessions):''}</div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Date</th><th>Class</th><th>Started</th><th>Ended</th><th>Hours</th><th>Note</th><th></th></tr></thead><tbody>${pendingSessions.map(s=>{const person=userById(s.teacherId);const mins=sessionMinutesSafe(s);return `<tr><td><b>${esc(s.teacherName)}</b></td><td>${dateLabel(s.startedAt,{year:'numeric'})}</td><td><span class="type-pill ${s.sessionType}">${s.sessionType==='extra'?'Extra class':'Regular'}</span></td><td>${timeLabel(s.startedAt)}</td><td>${timeLabel(s.endedAt)}</td><td><b>${durationLabel(mins)}</b><small class="table-sub">counts as ${durationLabel(paidMinutes(s))}</small>${s.sessionType==='regular'?`<small class="table-sub">Usual: ${Number(person?.defaultHours||3)} h</small>`:''}${mins>720?'<small class="table-alert">Over 12 hours</small>':''}${flagHtml(s,person,mins)}</td><td>${esc(s.note||'—')}</td><td>${isAdmin?`<div class="row-actions"><button class="mini-approve approve-session" data-id="${esc(s.id)}">Approve</button><button class="mini-reject reject-session" data-id="${esc(s.id)}">Reject</button></div>`:'Read only'}</td></tr>`}).join('')||'<tr><td colspan="8" class="empty-row">No sessions are waiting for approval.</td></tr>'}</tbody></table></div></section>
    <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">TEACHER FOLLOW-UPS</div><h2>Correction requests</h2></div></div>${state.corrections.filter(c=>c.status==='pending').map(c=>`<div class="list-row"><span class="list-main"><b>${esc(userById(c.teacherId)?.name||'Teacher')}</b><small>Session ${esc(c.sessionId)} · ${esc(c.reason)}</small></span><button class="outline-button resolve-request" data-id="${esc(c.id)}">Mark reviewed</button></div>`).join('')||'<div class="empty-card">No correction requests.</div>'}</section>`;
  } else if (state.tab === 'Team') {
    content = `<div class="page-head"><div><div class="eyebrow">PEOPLE & ACCESS</div><h1>Your team</h1><p class="muted">Approve account requests, set schedules and rates, and keep access current.</p></div><div class="row-actions">${isAdmin?'<button id="addTeacher" class="primary">Add teacher</button>':''}<span class="pill soft">${teachers.filter(t=>t.active).length} active teachers</span></div></div>
    ${isAdmin&&pendingProfiles.length?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">NEW REQUESTS</div><h2>Waiting for approval <span class="count-bubble">${pendingProfiles.length}</span></h2></div></div>${pendingProfiles.map(u=>`<div class="request-row">${avatarHtml(u,'')}<span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)} · requested ${dateLabel(u.createdAt)}${u.phone?` · ${esc(u.phone)}`:' · no phone given'}</small></span>${u.phone?`<a class="outline-button small-button call-link" href="tel:${esc(String(u.phone).replace(/[^\d+]/g,''))}">📞 Call</a>`:''}<select class="request-role" data-id="${esc(u.uid)}"><option value="teacher">Teacher</option><option value="accountant">Accountant</option></select><button class="danger small-button reject-user" data-id="${esc(u.uid)}">Reject</button><button class="primary small-button approve-user" data-id="${esc(u.uid)}">Approve access</button></div>`).join('')}</section>`:''}
    ${isAdmin&&declinedProfiles.length?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">DECLINED</div><h2>Rejected requests <span class="count-bubble">${declinedProfiles.length}</span></h2></div></div>${declinedProfiles.map(u=>`<div class="request-row">${avatarHtml(u,'')}<span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)}${u.phone?` · ${esc(u.phone)}`:''}</small></span>${u.phone?`<a class="outline-button small-button call-link" href="tel:${esc(String(u.phone).replace(/[^\d+]/g,''))}">📞 Call</a>`:''}<button class="secondary small-button reopen-user" data-id="${esc(u.uid)}">Reconsider</button><button class="danger small-button remove-user" data-id="${esc(u.uid)}">Remove</button></div>`).join('')}</section>`:''}
    <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">STAFF DIRECTORY</div><h2>Teacher profiles</h2></div></div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Department</th><th>Usual hours</th><th>Hourly rate</th><th>Usual start</th><th>Phone</th><th>UPI ID</th><th>Access</th></tr></thead><tbody>${teachers.map(t=>`<tr><td><span class="teacher-cell">${avatarHtml(t,'tiny-avatar')}<span><b>${esc(t.name)}</b><small>${esc(t.email)}</small></span></span></td><td>${esc(t.department||'—')}</td><td>${Number(t.defaultHours||3)} h</td><td>${money(t.rate||150)}/h</td><td>${esc(t.shiftStart||'09:00')}</td><td>${(()=>{const ph=state.privateTeachers.find(p=>p.uid===t.uid)?.phone||t.phone;return ph?`<a href="tel:${esc(String(ph).replace(/[^\d+]/g,''))}">${esc(ph)}</a>`:'Not added'})()}</td><td>${esc(state.privateTeachers.find(p=>p.uid===t.uid)?.upiId||'Not added')}</td><td><span class="status ${t.active?'approved':'inactive'}">${t.active?'Active':'Disabled'}</span>${isAdmin?` <button class="table-action edit-teacher" data-id="${esc(t.uid)}">Edit</button> <button class="table-action delete-teacher" data-id="${esc(t.uid)}" style="color:var(--red)">Delete</button>`:''}</td></tr>`).join('')||'<tr><td colspan="8" class="empty-row">No teacher accounts have been approved yet.</td></tr>'}</tbody></table></div></section>
    ${staff.some(u=>u.role==='accountant')?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">PAYROLL ACCESS</div><h2>Accountants</h2></div></div>${staff.filter(u=>u.role==='accountant').map(u=>`<div class="list-row"><span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)}</small></span><span class="status ${u.active?'approved':'inactive'}">${u.active?'Active':'Disabled'}</span></div>`).join('')}</section>`:''}`;
  } else if (state.tab === 'Payroll') content = renderPayroll(teachers, isAdmin);
  else if (state.tab === 'Settings') content = renderSettings(isAdmin);
  else if (state.tab === 'My payslips') content = renderTeacherPayslips();
  shell(content, state.tab);
  bindAdminActions(isAdmin);
  if(state.preview)bindDemoControls();
}
function userById(uid) { return (state.users||[]).find(u=>u.uid===uid); }

function adjustmentFor(uid) {
  const row = state.payroll.find(p => p.month === state.month && p.teacherId === uid);
  return row ? { incentive:row.incentive||0, otherEarnings:row.otherEarnings||0, leaveWithoutPay:row.leaveWithoutPay||0, otherDeductions:row.otherDeductions||0 } : {};
}
function renderPayroll(teachers, isAdmin) {
  const activeTeachers = teachers.filter(t=>t.active);
  const rows = activeTeachers.map(t=>{
    const values=calculatePayroll({sessions:state.sessions,rate:t.rate||150,month:state.month,...adjustmentFor(t.uid)});
    const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
    return `<tr><td><span class="teacher-cell">${avatarHtml(t,'tiny-avatar')}<span><b>${esc(t.name)}</b><small>${esc(t.employeeId||t.department||'Teacher')}</small></span></span></td><td>${values.regularHours.toFixed(2)} h</td><td>${values.extraHours.toFixed(2)} h</td><td>${money(values.basicSalary+values.extraClassEarnings)}</td><td>${money(values.netSalary)}</td><td><span class="status ${esc(saved?.status||'draft')}">${statusLabel(saved?.status||'draft')}</span></td><td><div class="row-actions"><button class="table-action slip-button" data-id="${esc(t.uid)}">Payslip</button>${isAdmin&&saved?.status==='approved'?`<button class="table-action upi-button" data-id="${esc(t.uid)}">Pay UPI</button>`:''}</div></td></tr>`;
  }).join('');
  const editableRows = activeTeachers.map(t=>{
    const v=calculatePayroll({sessions:state.sessions,rate:t.rate||150,month:state.month,...adjustmentFor(t.uid)});
    const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
    const disabled=!isAdmin||saved?.status==='approved';
    return `<div class="adjust-card" data-teacher="${esc(t.uid)}"><div class="adjust-head"><span><b>${esc(t.name)}</b><small>${v.regularHours.toFixed(2)} regular h · ${v.extraHours.toFixed(2)} extra h</small></span><strong>${money(v.netSalary)}</strong></div><div class="adjust-grid"><label>Performance incentive<input data-adjust="incentive" type="number" min="0" step="1" value="${v.incentive}" ${disabled?'disabled':''}></label><label>Other earnings<input data-adjust="otherEarnings" type="number" min="0" step="1" value="${v.otherEarnings}" ${disabled?'disabled':''}></label><label>Leave without pay<input data-adjust="leaveWithoutPay" type="number" min="0" step="1" value="${v.leaveWithoutPay}" ${disabled?'disabled':''}></label><label>Other deductions<input data-adjust="otherDeductions" type="number" min="0" step="1" value="${v.otherDeductions}" ${disabled?'disabled':''}></label></div><div class="adjust-foot"><span class="muted">Regular ${money(v.basicSalary)} + extra ${money(v.extraClassEarnings)} · Net ${rupeesInWords(v.netSalary)}</span>${isAdmin&&saved?.status==='approved'?`<button class="outline-button slip-button" data-id="${esc(t.uid)}">View slip</button>`:''}</div></div>`;
  }).join('');
  const pending = state.sessions.filter(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month).length;
  const approved = state.sessions.filter(s=>s.status==='approved'&&istMonth(s.startedAt)===state.month).length;
  return `<div class="page-head"><div><div class="eyebrow">PAYROLL STUDIO</div><h1>Monthly payroll</h1><p class="muted">Only approved class time is counted. Extra classes are shown separately.</p></div><label class="month-picker">Pay month<input id="payMonth" type="month" value="${esc(state.month)}"></label></div>
  <div class="payroll-status-bar"><span><i class="status-dot"></i>${approved} approved sessions</span><span><i class="status-dot amber-dot"></i>${pending} waiting for review</span><span>Rate varies by teacher · INR</span></div>
  ${pending?`<div class="reminder amber-reminder"><span>!</span><div><b>${pending} submitted session${pending===1?'':'s'} still need review</b><p>Review them before finalising this month’s salary.</p></div><button class="table-action" data-jumpto="Approvals">Review now →</button></div>`:''}
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">SUMMARY</div><h2>${esc(payPeriod(state.month))}</h2></div><div class="row-actions"><button id="exportExcel" class="secondary">Download Excel</button><button id="preparePayroll" class="primary" ${pending?'disabled title="Review pending sessions first"':''}>${state.payroll.some(p=>p.month===state.month&&p.status==='approved')?'Refresh drafts':'Save payroll drafts'}</button>${isAdmin?`<button id="approvePayroll" class="primary" ${pending?'disabled':''}>Approve salaries</button>`:''}</div></div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Regular</th><th>Extra classes</th><th>Gross earnings</th><th>Net salary</th><th>Status</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="7" class="empty-row">Approve teacher accounts to prepare payroll.</td></tr>'}</tbody></table></div><div class="table-note">Pay is calculated from approved hours × each teacher’s rate. Extra-class pay is listed separately. Admin approval locks the month’s salary figures.</div></section>
  <section class="panel"><div class="panel-heading"><div><div class="eyebrow">REVIEW & ADJUST</div><h2>Salary details</h2><p class="muted">Add incentives or deductions from the payslip before approval.</p></div></div><div class="adjust-list">${editableRows||'<div class="empty-card">No active teachers yet.</div>'}</div></section>
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">PAYMENT TRACKER</div><h2>Approved salaries</h2></div></div>${state.payroll.filter(p=>p.month===state.month&&p.status==='approved').map(p=>{const t=userById(p.teacherId)||teachers.find(x=>x.uid===p.teacherId);const vpa=state.privateTeachers.find(x=>x.uid===p.teacherId)?.upiId||'';return `<div class="list-row"><span class="list-main"><b>${esc(t?.name||p.teacherName)}</b><small>${esc(vpa||'Add a teacher UPI ID in Team settings')}</small></span><strong>${money(p.netSalary)}</strong>${p.paid?`<span class="status paid">Paid</span><small>${esc(p.utr||'')}</small>`:`${isAdmin?`<button class="outline-button upi-button" data-id="${esc(p.teacherId)}">Pay by UPI</button><button class="table-action mark-paid" data-id="${esc(p.teacherId)}">Mark paid</button>`:'<span class="status approved">Approved</span>'}`}</div>`}).join('')||'<div class="empty-card">Approve the salary month to start payment tracking.</div>'}</section>`;
}
function renderSettings(isAdmin) {
  return `<div class="page-head"><div><div class="eyebrow">CENTRE PREFERENCES</div><h1>Settings</h1><p class="muted">A few details to make TuitionOS yours.</p></div></div><div class="settings-grid"><section class="panel"><div class="eyebrow">CENTRE</div><h2>Centre details</h2><form id="centreForm" class="form-stack"><label>Centre name<input name="centreName" value="${esc(state.settings.centreName||CENTRE_DEFAULT.name)}"></label><label>Address on salary slips<input name="centreAddress" value="${esc(state.settings.centreAddress??CENTRE_DEFAULT.address)}"></label><label>Phone on slips<input name="centrePhone" value="${esc(state.settings.centrePhone??CENTRE_DEFAULT.phone)}"></label><label>Email on slips<input name="centreEmail" type="email" value="${esc(state.settings.centreEmail??CENTRE_DEFAULT.email)}"></label><label>Default hourly rate<input name="defaultRate" type="number" min="1" value="${Number(state.settings.defaultRate||150)}"></label><button class="primary" ${isAdmin?'':'disabled'}>Save settings</button></form></section><section class="panel"><div class="eyebrow">ACCESS</div><h2>Admin login</h2><p class="muted">Admin email: ${esc(state.profile.email)}. Change it through Firebase account security so the new address is verified.</p><p class="small">Only this admin role can approve teacher access, class hours, salaries and UPI payments.</p></section><section class="panel"><div class="eyebrow">SAFETY COPY</div><h2>Download records</h2><p class="muted">Keep your own copy of the current month’s Excel summary in a safe place. ${state.settings.lastBackupAt?`Last backup: ${dateLabel(state.settings.lastBackupAt,{year:'numeric'})}.`:'No backup downloaded yet.'}</p><button id="settingsExport" class="secondary">Download monthly Excel</button></section></div><div class="build-foot">Currency: Indian rupees · Time zone: India Standard Time · Version 1.0</div>`;
}
function renderTeacherPayslips() {
  const rows = state.payroll.filter(p=>p.status==='approved').map(p=>`<div class="list-row"><span class="list-main"><b>${esc(p.month)}</b><small>${money(p.netSalary)} net salary</small></span><button class="outline-button teacher-slip" data-id="${esc(p.id)}">View payslip</button></div>`).join('');
  return `<div class="page-head"><div><div class="eyebrow">YOUR PAY RECORDS</div><h1>Payslips</h1><p class="muted">Only admin-approved salaries appear here.</p></div></div><section class="panel">${rows||'<div class="empty-card">Your approved payslips will appear here.</div>'}</section>`;
}

function bindAdminActions(isAdmin) {
  $$('.approve-session').forEach(b=>b.onclick=()=>reviewSession(b.dataset.id,'approved'));
  $$('.reject-session').forEach(b=>b.onclick=()=>reviewSession(b.dataset.id,'rejected'));
  $$('[data-jumpto]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.jumpto;renderWorkspace();});
  if ($('#payMonth')) $('#payMonth').onchange=()=>{state.month=$('#payMonth').value||currentMonth();renderWorkspace();};
  if ($('#approve-user')) $('#approve-user').onclick=approveProfile;
  if ($('#addTeacher')) $('#addTeacher').onclick=addTeacherFromAdmin;
  $$('.approve-user').forEach(b=>b.onclick=()=>approveProfile(b.dataset.id));
  $$('.reject-user').forEach(b=>b.onclick=()=>rejectProfile(b.dataset.id));
  $$('.reopen-user').forEach(b=>b.onclick=()=>reopenProfile(b.dataset.id));
  $$('.remove-user').forEach(b=>b.onclick=()=>removeProfile(b.dataset.id));
  $$('.edit-teacher').forEach(b=>b.onclick=()=>editTeacher(b.dataset.id));
  $$('.delete-teacher').forEach(b=>b.onclick=()=>deleteTeacher(b.dataset.id));
  $$('.resolve-request').forEach(b=>b.onclick=async()=>{try{await updateDoc(doc(db,'correctionRequests',b.dataset.id),{status:'reviewed',reviewedAt:serverTimestamp(),reviewedBy:state.user.uid});await loadWorkspace();}catch(e){notice(friendlyError(e),'error')}});
  if ($('#preparePayroll')) $('#preparePayroll').onclick=savePayrollDrafts;
  if ($('#approvePayroll')) $('#approvePayroll').onclick=approvePayrolls;
  if ($('#exportExcel')) $('#exportExcel').onclick=()=>exportWorkbook(state.month);
  if ($('#settingsExport')) $('#settingsExport').onclick=()=>exportWorkbook(state.month);
  $$('.slip-button').forEach(b=>b.onclick=()=>printSlip(b.dataset.id));
  $$('.teacher-slip').forEach(b=>b.onclick=()=>printSlip(state.user.uid,state.payroll.find(p=>p.id===b.dataset.id)));
  $$('.upi-button').forEach(b=>b.onclick=()=>payTeacher(b.dataset.id));
  $$('.mark-paid').forEach(b=>b.onclick=()=>markPaid(b.dataset.id));
  $$('[data-adjust]').forEach(input=>input.oninput=()=>updateEstimate(input.closest('.adjust-card')));
  if ($('#centreForm')) $('#centreForm').onsubmit=saveSettings;
  $$('.close-timer').forEach(b=>b.onclick=()=>closeTimer(b.dataset.id));
  $$('.approve-bulk').forEach(b=>b.onclick=()=>approveMany(b.dataset.ids.split(','),b.dataset.label));
  if ($('#backupNow')) $('#backupNow').onclick=()=>exportWorkbook(state.month);
}
async function deleteTeacher(uid) {
  const t = userById(uid); if (!t) return;
  if (state.preview) { notice('Deleting is available in the connected app.'); return; }
  if (t.uid === state.user.uid) { notice('You cannot delete your own account.', 'error'); return; }
  try {
    const q = col => getDocs(query(collection(db, col), where('teacherId', '==', uid)));
    const [sess, pay, corr] = await Promise.all([q('sessions'), q('payroll'), q('correctionRequests')]);
    if (pay.docs.some(d => d.data().status === 'approved')) {
      notice(`${t.name} has approved salary records, so they can't be deleted. Use Edit and untick "Teacher can sign in" to switch their access off instead.`, 'error'); return;
    }
    const msg = `Delete ${t.name} for good?\n\nThis also deletes ${sess.size} session(s), ${pay.size} payroll draft(s), ${corr.size} correction request(s) and their private details. It cannot be undone.\n\nType DELETE to confirm.`;
    if ((prompt(msg) || '').trim() !== 'DELETE') { notice('Nothing was deleted.'); return; }
    await Promise.all([...sess.docs, ...pay.docs, ...corr.docs].map(d => deleteDoc(d.ref)));
    await deleteDoc(doc(db, 'activeSessions', uid)).catch(() => {});
    await deleteDoc(doc(db, 'teacherPrivate', uid)).catch(() => {});
    await deleteDoc(doc(db, 'users', uid));
    await loadWorkspace(); notice(`${t.name} deleted. Their login still exists in Firebase Authentication. Delete it there if you want it gone.`, 'success');
  } catch (e) { notice(friendlyError(e), 'error'); }
}
async function rejectProfile(uid) {
  const user = userById(uid); if (!user) return;
  if (!confirm(`Reject ${user.name}'s request?\n\nThey will see that the request was declined. You can reconsider it later.`)) return;
  try { await updateDoc(doc(db,'users',uid),{ role:'rejected', active:false, rejectedAt:serverTimestamp(), rejectedBy:state.user.uid }); await loadWorkspace(); notice('Request rejected.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function reopenProfile(uid) {
  try { await updateDoc(doc(db,'users',uid),{ role:'pending', active:false }); await loadWorkspace(); notice('Moved back to waiting for approval.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function removeProfile(uid) {
  const user = userById(uid); if (!user) return;
  if (!confirm(`Remove ${user.name}'s request completely?\n\nTheir login (${user.email}) stays in Firebase Authentication until you delete it there.`)) return;
  try { await deleteDoc(doc(db,'users',uid)); await loadWorkspace(); notice('Removed.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function approveProfile(uid) {
  const user = userById(uid); if (!user) return;
  const role = $(`.request-role[data-id="${CSS.escape(uid)}"]`)?.value || 'teacher';
  const v = await formDialog({ eyebrow:'APPROVE ACCESS', title:`Set up ${user.name}`, intro: role==='teacher' ? 'These details decide pay and reminders.' : 'Accountants can view records and prepare payroll drafts.', fields: role==='teacher' ? teacherFields({}, { phone:user.phone||'' }, false) : [{ name:'rate', label:'Hourly rate (₹)', type:'number', value:state.settings.defaultRate||150, min:1, required:true }], submit:'Approve access' });
  if (!v) return;
  const teacher = role === 'teacher';
  try {
    await updateDoc(doc(db,'users',uid),{ role, active:true, rate:Math.round(v.rate), defaultHours:teacher?v.defaultHours:null, shiftStart:teacher?v.shiftStart:null, workDays:teacher?(v.workDays.length?v.workDays:[1,2,3,4,5,6]):null, department:teacher?v.department:'', employeeId:teacher?v.employeeId:'', joinDate:teacher?v.joinDate:'', designation:teacher?(v.designation||'Teacher'):'Accountant', approvedAt:serverTimestamp(), approvedBy:state.user.uid });
    if (teacher && (v.upiId || v.phone)) await setDoc(doc(db,'teacherPrivate',uid),{ upiId:v.upiId||'', phone:v.phone||'', updatedAt:serverTimestamp(), updatedBy:state.user.uid },{ merge:true });
    await loadWorkspace(); notice(`${user.name} can now sign in.`, 'success');
  } catch(e){ notice(friendlyError(e),'error'); }
}
async function addTeacherFromAdmin() {
  if (state.preview) { notice('Teacher invitations are available after Firebase is connected.'); return; }
  if (state.profile?.role !== 'admin' || !app || !isFirebaseConfigured) return;
  const v = await formDialog({
    eyebrow:'NEW TEACHER',
    title:'Add a teacher',
    intro:'Enter their name and email. You can set an initial TuitionOS password here, or leave it blank to email them a setup link. They can sign in without a separate approval.',
    fields:[
      { name:'name', label:'Full name', required:true },
      { name:'email', label:'Email or Gmail address', type:'email', required:true },
      { name:'password', label:'Initial TuitionOS password (optional)', type:'password', placeholder:'At least 8 characters', hint:'Leave blank to send a password setup email.' },
      { name:'phone', label:'Phone number (optional)', type:'tel', placeholder:'98765 43210' }
    ],
    submit:'Create teacher account'
  });
  if (!v) return;
  const name=v.name.trim(), email=v.email.trim().toLowerCase();
  if (!name || !email) { notice('Enter the teacher’s name and email.', 'error'); return; }
  if (v.password && v.password.length < 8) { notice('Use a TuitionOS password with at least 8 characters.', 'error'); return; }

  let inviteApp=null, inviteAuth=null, createdUser=null, profileCreated=false, teacherActivated=false;
  try {
    // Use an isolated Firebase app so creating the teacher never signs out the admin.
    inviteApp=firebaseAppApi.initializeApp(app.options, `teacher-invite-${crypto.randomUUID()}`);
    inviteAuth=authApi.getAuth(inviteApp);
    const inviteDb=storeApi.getFirestore(inviteApp);
    const temporaryPassword=v.password || Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
    const credential=await createUserWithEmailAndPassword(inviteAuth,email,temporaryPassword);
    createdUser=credential.user;
    await storeApi.setDoc(storeApi.doc(inviteDb,'users',createdUser.uid),{
      uid:createdUser.uid, name, email, role:'pending', active:false,
      phone:v.phone.trim().slice(0,20), createdAt:storeApi.serverTimestamp()
    });
    profileCreated=true;
    if (!v.password) await authApi.sendPasswordResetEmail(inviteAuth,email);
    await updateDoc(doc(db,'users',createdUser.uid),{
      role:'teacher', active:true,
      rate:Math.round(Number(state.settings.defaultRate)||150),
      defaultHours:3, shiftStart:'09:00', workDays:[1,2,3,4,5,6],
      department:'', employeeId:'', joinDate:'', designation:'Teacher',
      approvedAt:serverTimestamp(), approvedBy:state.user.uid
    });
    teacherActivated=true;
    await loadWorkspace();
    notice(v.password
      ? `Account created for ${name}. It is active and ready for them to sign in.`
      : `Account created for ${name}. Their setup link is on the way; they can sign in after setting their TuitionOS password.`, 'success');
  } catch (error) {
    if (createdUser && !teacherActivated) {
      if (profileCreated) await deleteDoc(doc(db,'users',createdUser.uid)).catch(()=>{});
      await authApi.deleteUser(createdUser).catch(()=>{});
    }
    if (teacherActivated) await loadWorkspace().catch(()=>{});
    notice(teacherActivated
      ? `The account for ${name} is active, but its setup email could not be sent. Check Firebase Authentication email settings and send them a password reset link.`
      : friendlyError(error), 'error');
  } finally {
    if (inviteAuth?.currentUser) await authApi.signOut(inviteAuth).catch(()=>{});
    if (inviteApp) await firebaseAppApi.deleteApp(inviteApp).catch(()=>{});
  }
}
async function editTeacher(uid) {
  const t = userById(uid); if (!t) return;
  const priv = state.privateTeachers.find(p=>p.uid===uid) || {};
  const v = await formDialog({ eyebrow:'TEACHER SETTINGS', title:t.name, fields:teacherFields(t, priv, true), submit:'Save changes' });
  if (!v) return;
  if (state.preview) { Object.assign(t,{ rate:v.rate, defaultHours:v.defaultHours, shiftStart:v.shiftStart, workDays:v.workDays, department:v.department, employeeId:v.employeeId, designation:v.designation||'Teacher', joinDate:v.joinDate, active:v.active }); renderAdmin(); notice('Saved (demo).','success'); return; }
  try {
    await updateDoc(doc(db,'users',uid),{ rate:Math.round(v.rate), defaultHours:v.defaultHours, shiftStart:v.shiftStart, workDays:v.workDays.length?v.workDays:[1,2,3,4,5,6], department:v.department, employeeId:v.employeeId, designation:v.designation||'Teacher', joinDate:v.joinDate, active:v.active, updatedAt:serverTimestamp(), updatedBy:state.user.uid });
    await setDoc(doc(db,'teacherPrivate',uid),{ upiId:v.upiId, phone:v.phone||'', updatedAt:serverTimestamp(), updatedBy:state.user.uid },{ merge:true });
    await loadWorkspace(); notice('Teacher settings saved.','success');
  } catch(e){ notice(friendlyError(e),'error'); }
}

// ----- Admin: forgotten timers, bulk approval, backup nudges -----
function backupBannerHtml(isAdmin) {
  if (!isAdmin || !state.sessions.length) return '';
  const last = state.settings.lastBackupAt ? getTime(state.settings.lastBackupAt) : null;
  const days = last ? Math.floor((Date.now() - last.getTime()) / 86400000) : null;
  if (last && days < 30) return '';
  return `<div class="reminder amber-reminder"><span class="reminder-icon">!</span><div><b>${last ? `Your last Excel backup was ${days} days ago` : 'You have not downloaded a backup yet'}</b><p>The free Firebase plan has no automatic backups. Download this month’s Excel file and keep it somewhere safe.</p></div><button class="table-action" id="backupNow">Download backup →</button></div>`;
}
function liveHtml(isAdmin) {
  const live = state.live || []; if (!live.length) return '';
  const rows = live.map(l => {
    const t = userById(l.teacherId); const mins = Math.max(0, Math.floor((Date.now() - getTime(l.startedAt).getTime()) / 60000));
    const long = mins > Number(t?.defaultHours || 3) * 60 + 30;
    return `<div class="list-row">${avatarHtml(userById(l.teacherId)||{name:l.teacherName},'tiny-avatar')}<span class="list-main"><b>${esc(l.teacherName)}</b><small>${l.sessionType==='extra'?'Extra class':'Regular'} · started ${timeLabel(l.startedAt)} · running ${durationLabel(mins)}${long?' · <span class="table-alert">longer than usual, may have forgotten to tap “I’ve left”</span>':''}</small></span>${isAdmin?`<button class="outline-button close-timer" data-id="${esc(l.teacherId)}">Close timer</button>`:''}</div>`;
  }).join('');
  return `<section class="panel live-panel"><div class="panel-heading"><div><div class="eyebrow">RIGHT NOW</div><h2>Classes in progress</h2></div></div>${rows}</section>`;
}
function flagHtml(s, person, mins) {
  const usual = Number(person?.defaultHours || 3) * 60; const bits = [];
  if (s.sessionType === 'regular' && mins > usual + 15) bits.push(`<small class="table-alert">${durationLabel(mins - usual)} over usual</small>`);
  if (s.sessionType === 'extra') bits.push('<small class="table-sub">Extra hours: check the note</small>');
  if (s.timeEdited) bits.push('<small class="table-alert">Time entered by teacher</small>');
  if (s.closedByAdmin) bits.push(`<small class="table-alert">Closed by admin${s.adminNote?': '+esc(s.adminNote):''}</small>`);
  return bits.join('');
}
function withinUsual(s) {
  const t = userById(s.teacherId); const mins = sessionMinutesSafe(s);
  return s.sessionType === 'regular' && !s.closedByAdmin && mins > 0 && mins <= Number(t?.defaultHours || 3) * 60 + 15;
}
function bulkHtml(pending) {
  const ok = pending.filter(withinUsual);
  if (!pending.length) return '';
  return `<div class="row-actions">${ok.length?`<button class="outline-button approve-bulk" data-ids="${esc(ok.map(s=>s.id).join(','))}" data-label="${ok.length} regular session(s) within each teacher’s usual hours">Approve ${ok.length} within usual hours</button>`:''}<button class="outline-button approve-bulk" data-ids="${esc(pending.map(s=>s.id).join(','))}" data-label="ALL ${pending.length} waiting session(s), including extra classes and long ones">Approve all ${pending.length}</button></div>`;
}
async function approveMany(ids, label) {
  if (!ids.length) return;
  if (!confirm(`Approve ${label}?\n\nThis counts the hours towards pay.`)) return;
  if (state.preview) { ids.forEach(id => { const x = state.sessions.find(q=>q.id===id); if (x) x.status = 'approved'; }); renderAdmin(); notice('Approved (demo).', 'success'); return; }
  try {
    for (let i = 0; i < ids.length; i += 400) {
      const part = ids.slice(i, i + 400);
      await commitBatch(b => part.forEach(id => b.update(doc(db,'sessions',id),{ status:'approved', reviewedAt:serverTimestamp(), reviewedBy:state.user.uid, reviewNote:'' })));
    }
    await loadWorkspace(); notice(`${ids.length} session(s) approved.`, 'success');
  } catch(e){ notice(friendlyError(e),'error'); }
}
async function closeTimer(teacherId) {
  const live = (state.live||[]).find(x=>x.teacherId===teacherId); if (!live) return;
  const t = userById(teacherId); const start = getTime(live.startedAt);
  const guess = new Date(Math.min(Date.now(), start.getTime() + Number(t?.defaultHours||3)*3600000));
  const v = await formDialog({ eyebrow:'CLOSE FORGOTTEN TIMER', title:`Close ${live.teacherName}’s class`, intro:`Started ${dateLabel(start)} at ${timeLabel(start)}. Choose when the class really ended. It goes to Approvals marked “closed by admin”.`, fields:[
    { name:'endedAt', label:'Class ended at (India time)', type:'datetime-local', value:istInputValue(guess), required:true },
    { name:'adminNote', label:'Reason', value:'Teacher forgot to tap I’ve left', required:true } ], submit:'Close timer' });
  if (!v) return;
  const end = new Date(v.endedAt + ':00+05:30');
  if (!(end > start) || end > new Date(Date.now() + 60000)) { notice('End time must be after the start and not in the future.','error'); return; }
  if (state.preview) {
    state.sessions.unshift({ id:`demo-${Date.now()}`, teacherId, teacherName:live.teacherName, sessionType:live.sessionType, note:live.note||'', startedAt:start, endedAt:end, status:'pending', closedByAdmin:true, adminNote:v.adminNote });
    state.live = state.live.filter(x=>x.teacherId!==teacherId); renderAdmin(); notice('Timer closed (demo).','success'); return;
  }
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db,'activeSessions',teacherId); const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('That timer was already closed.');
      const a = snap.data();
      tx.set(doc(db,'sessions',a.sessionId), { id:a.sessionId, teacherId, teacherName:a.teacherName, sessionType:a.sessionType, note:a.note||'', startedAt:a.startedAt, endedAt:Timestamp.fromDate(end), submittedAt:serverTimestamp(), status:'pending', closedByAdmin:true, adminNote:v.adminNote, closedBy:state.user.uid });
      tx.delete(ref);
    });
    await loadWorkspace(); notice('Timer closed. Review it under Approvals.','success');
  } catch(e){ notice(friendlyError(e),'error'); }
}
async function reviewSession(id, status) {
  const s=state.sessions.find(x=>x.id===id); if(!s)return;
  const reason=status==='rejected'?prompt('Why does this entry need correcting?'):'';
  if(status==='rejected'&&!reason?.trim())return;
  const extra={};
  if(status==='approved'){
    const actual=sessionMinutesSafe(s), suggested=paidMinutes(s)/60;
    const ans=prompt(`Actual time: ${Math.floor(actual/60)}h ${actual%60}m.\nHours to pay for this session (e.g. 3 or 2.5):`, String(suggested));
    if(ans===null)return;
    const h=Number(String(ans).replace(',','.'));
    if(!Number.isFinite(h)||h<0||h>24){notice('Enter hours between 0 and 24, like 3 or 2.5.','error');return;}
    extra.paidMinutes=Math.round(h*60);
  }
  try { await updateDoc(doc(db,'sessions',id),{status,reviewedAt:serverTimestamp(),reviewedBy:state.user.uid,reviewNote:reason?.trim()||'',...extra}); await loadWorkspace(); notice(status==='approved'?'Session approved.':'Session sent back for correction.','success'); }
  catch(e){notice(friendlyError(e),'error')}
}
async function saveSettings(event) {
  event.preventDefault(); if(state.profile.role!=='admin')return;
  const data=Object.fromEntries(new FormData(event.currentTarget));
  try{await setDoc(doc(db,'settings','centre'),{centreName:data.centreName.trim(),centreAddress:data.centreAddress.trim(),centrePhone:data.centrePhone.trim(),centreEmail:data.centreEmail.trim(),defaultRate:Number(data.defaultRate)||150,updatedAt:serverTimestamp(),updatedBy:state.user.uid},{merge:true});state.settings={...state.settings,centreName:data.centreName.trim(),centreAddress:data.centreAddress.trim(),centrePhone:data.centrePhone.trim(),centreEmail:data.centreEmail.trim(),defaultRate:Number(data.defaultRate)||150};renderWorkspace();notice('Centre settings saved.','success')}
  catch(e){notice(friendlyError(e),'error')}
}
function updateEstimate(card) {
  if(!card)return;
  const uid=card.dataset.teacher, teacher=userById(uid); if(!teacher)return;
  const changes=Object.fromEntries($$('[data-adjust]',card).map(input=>[input.dataset.adjust,Number(input.value)||0]));
  const calc=calculatePayroll({sessions:state.sessions,rate:teacher.rate||150,month:state.month,...changes});
  const strong=$('strong',card); if(strong)strong.textContent=money(calc.netSalary);
  const foot=$('.adjust-foot .muted',card); if(foot)foot.textContent=`Regular ${money(calc.basicSalary)} + extra ${money(calc.extraClassEarnings)} · Net ${rupeesInWords(calc.netSalary)}`;
}
async function savePayrollDrafts() {
  if(state.sessions.some(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month)){notice('Review all submitted sessions for this month first.','error');return;}
  const teachers=state.users.filter(u=>u.active&&u.role==='teacher');
  try {
    for(const t of teachers){
      const card=$(`.adjust-card[data-teacher="${CSS.escape(t.uid)}"]`);
      const adjustments=card?Object.fromEntries($$('[data-adjust]',card).map(input=>[input.dataset.adjust,Number(input.value)||0])):adjustmentFor(t.uid);
      const value=calculatePayroll({sessions:state.sessions,rate:t.rate||150,month:state.month,...adjustments});
      const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
      if(saved?.status==='approved')continue;
      await setDoc(doc(db,'payroll',`${state.month}_${t.uid}`),{...value,teacherId:t.uid,teacherName:t.name,employeeId:t.employeeId||'',department:t.department||'',designation:t.designation||'Teacher',rate:t.rate||150,month:state.month,period:payPeriod(state.month),status:'draft',paid:false,calculatedAt:serverTimestamp(),calculatedBy:state.user.uid},{merge:true});
    }
    await loadWorkspace();notice('Payroll drafts saved. Review each amount before approval.','success');
  }catch(e){notice(friendlyError(e),'error')}
}
async function approvePayrolls() {
  if(state.profile.role!=='admin')return;
  if(state.sessions.some(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month)){notice('Review all submitted sessions for this month first.','error');return;}
  if(!confirm(`Approve salary figures for ${state.month}? Approved figures will be locked.`))return;
  const docs=state.payroll.filter(p=>p.month===state.month&&p.status==='draft');
  if(!docs.length){notice('Save payroll drafts first.');return;}
  try{for(const p of docs)await updateDoc(doc(db,'payroll',p.id),{status:'approved',approvedAt:serverTimestamp(),approvedBy:state.user.uid});await loadWorkspace();notice('Monthly salaries approved and locked.','success')}
  catch(e){notice(friendlyError(e),'error')}
}
function payTeacher(uid) {
  const teacher=userById(uid); const payroll=state.payroll.find(p=>p.month===state.month&&p.teacherId===uid&&p.status==='approved');
  const vpa=state.privateTeachers.find(p=>p.uid===uid)?.upiId||'';
  if(!vpa){notice('Add this teacher’s UPI ID in Team settings first.','error');return;}
  const name=payroll?.teacherName||teacher?.name||'Teacher'; const amount=Number(payroll?.netSalary||0);
  const uri=upiPayLink(vpa,name,amount,state.month);
  const dialog=document.createElement('dialog');dialog.className='upi-dialog';dialog.innerHTML=`<form method="dialog" class="dialog-close"><button aria-label="Close">×</button></form><div class="eyebrow">UPI PAYMENT</div><h2>Pay ${esc(name)}</h2><div class="pay-amount">${money(amount)}</div><div class="payee-card"><small>Teacher UPI ID</small><b id="displayVpa">${esc(vpa)}</b></div><p class="muted">Check the payee and amount in your UPI app before confirming the transfer.</p><a class="primary full-width button-link" href="${esc(uri)}">Open UPI app <span>↗</span></a><button id="copyVpa" class="secondary full-width">Copy UPI ID</button><p class="tiny muted">TuitionOS does not see your UPI PIN or confirm the bank transfer. Mark it paid after you see success in your UPI app.</p></dialog>`;
  document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove());$('#copyVpa',dialog).onclick=async()=>{try{await navigator.clipboard.writeText(vpa);notice('UPI ID copied.','success')}catch{notice(`UPI ID: ${vpa}`)}};
}
async function markPaid(uid) {
  const p=state.payroll.find(x=>x.month===state.month&&x.teacherId===uid&&x.status==='approved'); if(!p)return;
  const utr=prompt('Enter the UPI transaction reference (optional):',''); if(utr===null)return;
  try{await updateDoc(doc(db,'payroll',p.id),{paid:true,paidAt:serverTimestamp(),markedPaidBy:state.user.uid,utr:utr.trim()});await loadWorkspace();notice('Payment marked as completed.','success')}
  catch(e){notice(friendlyError(e),'error')}
}

function centreInfo() {
  return { name: state.settings.centreName || CENTRE_DEFAULT.name, address: state.settings.centreAddress ?? CENTRE_DEFAULT.address, phone: state.settings.centrePhone ?? CENTRE_DEFAULT.phone, email: state.settings.centreEmail ?? CENTRE_DEFAULT.email };
}
function paymentDateIso(payroll) { return payroll.paidAt ? istDay(payroll.paidAt) : nextMonthFirst(payroll.month); }
function dmy(iso) { if (!iso) return '—'; const [y,m,d]=String(iso).slice(0,10).split('-').map(Number); return new Intl.DateTimeFormat('en-IN',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric'}).format(new Date(Date.UTC(y,m-1,d))); }
function buildSlip(teacher, payroll, sessions = state.sessions) {
  const approved=sessions.filter(s=>s.teacherId===teacher.uid&&s.status==='approved'&&istMonth(s.startedAt)===payroll.month);
  const days=payroll.presentDays ?? new Set(approved.filter(s=>s.sessionType==='regular').map(s=>istDay(s.startedAt))).size;
  const c = centreInfo(); const [l1,l2] = slipHeading(c.name);
  const other = (payroll.extraClassEarnings||0) + (payroll.otherEarnings||0);
  const line = (label, value) => `<div class="slip-line"><span>${label}</span><b>${money(value)}</b></div>`;
  const meta = (label, value) => `<div><small>${label}</small><b>${esc(value)}</b></div>`;
  return `<article class="salary-slip"><header><div class="slip-brand">${esc(l1)}<br><b>${esc(l2)}</b></div><div class="slip-centre">${esc(c.address)}<br><span>☎ ${esc(c.phone)} &nbsp;|&nbsp; ✉ ${esc(c.email)}</span></div></header><div class="slip-title"><div><h1>SALARY SLIP</h1><span>For the Month of: ${esc(payroll.period||payPeriod(payroll.month))}</span></div>${safePhoto(teacher)?`<img class="slip-photo" src="${esc(safePhoto(teacher))}" alt="">`:''}</div>
  <div class="slip-meta">${meta('EMPLOYEE NAME',teacher.name||payroll.teacherName)}${meta('DATE OF JOINING',dmy(teacher.joinDate))}${meta('EMPLOYEE ID',teacher.employeeId||payroll.employeeId||'—')}${meta('TOTAL WORKING HRS',Number(payroll.regularHours||0).toFixed(2))}${meta('DEPARTMENT',teacher.department||payroll.department||'—')}${meta('PRESENT DAYS',days)}${meta('DESIGNATION',teacher.designation||payroll.designation||'Teacher')}${meta('PAYMENT DATE',dmy(paymentDateIso(payroll)))}${meta('PAY SCALE / HR',money(payroll.rate||teacher.rate))}</div>
  <div class="slip-columns"><section><h3>EARNINGS</h3>${line('Basic Salary',payroll.basicSalary)}${line('Performance Incentive',payroll.incentive)}${line('Other Earnings'+((payroll.extraHours||0)?` (incl. ${Number(payroll.extraHours).toFixed(2)} h extra classes)`:''),other)}<div class="slip-total"><span>TOTAL EARNINGS</span><b>${money(payroll.totalEarnings)}</b></div></section><section><h3>DEDUCTIONS</h3>${line('Leave Without Pay',payroll.leaveWithoutPay)}${line('Other Deductions',payroll.otherDeductions)}<div class="slip-total"><span>TOTAL DEDUCTIONS</span><b>${money(payroll.totalDeductions)}</b></div></section></div>
  <div class="net-salary"><span>NET SALARY</span><strong>${money(payroll.netSalary)}</strong></div><p class="words"><b>Net Salary in Words:</b> ${esc(rupeesInWords(payroll.netSalary).replace(/ Rupees Only$/,'').replace(/(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)/g,'$1-$2'))} only</p>
  <div class="slip-columns"><section><h3>DETAILED SUMMARY</h3>${line('Gross Salary',payroll.totalEarnings)}${line('Total Deductions',payroll.totalDeductions)}${line('Net Salary',payroll.netSalary)}</section><section></section></div>
  <footer><span>Employee Signature ____________________</span><span>Date ____________</span><span>Authorised Signature ____________________</span></footer><p class="slip-generated">This is a computer generated payslip.</p></article>`;
}
function printSlip(uid, selected) {
  const teacher=userById(uid)||state.profile;
  const payroll=selected||state.payroll.find(p=>p.month===state.month&&p.teacherId===uid)||{
    ...calculatePayroll({sessions:state.sessions,rate:teacher.rate||150,month:state.month,...adjustmentFor(uid)}),
    teacherId:uid,teacherName:teacher.name,rate:teacher.rate||150,month:state.month,period:payPeriod(state.month)
  };
  if(!payroll){notice('Save the payroll draft first.');return;}
  $('#printArea').innerHTML=buildSlip(teacher,payroll);
  window.print();
}

async function stampBackup() {
  if (state.preview || state.profile?.role !== 'admin') return;
  try { await setDoc(doc(db,'settings','centre'),{ lastBackupAt:serverTimestamp() },{ merge:true }); state.settings.lastBackupAt = new Date(); } catch {}
}
function exportWorkbook(month) {
  const teachers=state.users.filter(u=>u.active&&u.role==='teacher');
  if(!teachers.length){notice('There are no approved teachers yet.');return;}
  const rows=teachers.map(t=>{
    const saved=state.payroll.find(x=>x.month===month&&x.teacherId===t.uid);
    const p=saved||{...calculatePayroll({sessions:state.sessions,rate:t.rate||150,month,...adjustmentFor(t.uid)}),period:payPeriod(month),month};
    return {teacher:t,payroll:{...p,period:p.period||payPeriod(month),month},paymentDate:paymentDateIso({...p,month})};
  });
  const sessRows=[['Teacher','Date','Type','Started','Ended','Hours','Status','Note','Closed by admin']];
  for(const x of state.sessions.filter(q=>istMonth(q.startedAt)===month))sessRows.push([x.teacherName,dateLabel(x.startedAt,{year:'numeric'}),x.sessionType==='extra'?'Extra class':'Regular',timeLabel(x.startedAt),timeLabel(x.endedAt),Number((sessionMinutesSafe(x)/60).toFixed(2)),statusLabel(x.status),x.note||'',x.closedByAdmin?'Yes':'']);
  const built=buildPayrollSheets({rows,month,centre:centreInfo()});
  const toSheet=sh=>{const ws={};let maxR=1,maxC=0;for(const [addr,cell] of Object.entries(sh.cells)){ws[addr]=cell;const d=XLSX.utils.decode_cell(addr);maxR=Math.max(maxR,d.r);maxC=Math.max(maxC,d.c);}ws['!ref']=XLSX.utils.encode_range({s:{r:0,c:0},e:{r:maxR,c:maxC}});ws['!cols']=sh.cols.map(w=>({wch:w}));if(sh.merges?.length)ws['!merges']=sh.merges.map(m=>XLSX.utils.decode_range(m));return ws;};
  if(!window.XLSX){
    const header=Object.keys(built.sheet1.cells).filter(a=>/^[A-Z]1$/.test(a)).map(a=>built.sheet1.cells[a].v);
    const data=[header];rows.forEach((_,i)=>data.push(header.map((_,c)=>{const cell=built.sheet1.cells[String.fromCharCode(65+c)+(i+2)];return cell?.z?.includes('yy')?dmy(new Date(Math.round((cell.v-25569)*86400000)).toISOString().slice(0,10)):cell?.v??''})));
    const csv=r=>r.map(row=>row.map(c=>`"${String(c??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const blob=new Blob(['﻿'+csv(data)+'\r\n\r\n'+csv(sessRows)],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`TuitionOS-Payroll-${month}.csv`;a.click();
    notice('Excel could not load (no internet), so a CSV backup was downloaded. It opens in Excel too.','success');stampBackup();return;
  }
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,toSheet(built.sheet1),'Sheet1');
  for(const slip of built.slips)XLSX.utils.book_append_sheet(wb,toSheet(slip),slip.name);
  const sessSheet=XLSX.utils.aoa_to_sheet(sessRows);sessSheet['!cols']=[{wch:26},{wch:14},{wch:13},{wch:10},{wch:10},{wch:8},{wch:17},{wch:28},{wch:14}];XLSX.utils.book_append_sheet(wb,sessSheet,'All sessions');
  XLSX.writeFile(wb,`TuitionOS-Payroll-${month}.xlsx`); notice('Excel workbook downloaded (same layout as your salary-slip file).','success'); stampBackup();
}

function renderDemoLogin() {
  $('#app').innerHTML=`<main class="login-shell"><aside class="login-art"><div class="brand"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></div><div class="art-copy"><span class="eyebrow">DEMO PREVIEW</span><h1>Good work,<br>beautifully organised.</h1><p>Explore the teacher and admin experience with sample records.</p></div><div class="art-foot">Sample data stays in this browser.</div></aside><section class="login-main"><div class="login-top"><span class="brand compact"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Center<small>For Teachers</small></span></span><button id="backConnect" class="text-button">Back</button></div><div class="auth-card"><div class="eyebrow">INTERACTIVE PREVIEW</div><h2>Choose a demo view</h2><p class="muted">No account is needed. This preview does not save real staff records.</p><button id="demoAdmin" class="primary full-width">Open admin workspace →</button><button id="demoTeacher" class="secondary full-width">Open teacher workspace</button><p class="tiny muted center">Demo data is for preview only, not connected to Firebase.</p></div></section></main>`;
  $('#backConnect').onclick=renderConnect;
  $('#demoAdmin').onclick=()=>{setupDemo('admin');renderAdmin();};
  $('#demoTeacher').onclick=()=>{setupDemo('teacher');renderTeacher();};
}
function setupDemo(role) {
  state.preview=true;state.tab=role==='admin'?'Overview':'My hours';state.month=currentMonth();
  state.profile={uid:'demo-'+role,name:role==='admin'?'Centre Admin':'Pallavi P. Muley',email:`${role}@demo.tuitionos`,role,active:true,rate:150,defaultHours:3,shiftStart:'09:00',department:'Mathematics'};
  state.user={uid:state.profile.uid};state.settings={centreName:CENTRE_DEFAULT.name,defaultRate:150};
  const t0=Date.now(); const mk=(id,days,hours,type,status='approved')=>({id,teacherId:'demo-teacher',teacherName:'Pallavi P. Muley',sessionType:type,status,note:type==='extra'?'Extra revision class':'Grade 8 Mathematics',startedAt:new Date(t0-days*86400000-hours*3600000),endedAt:new Date(t0-days*86400000),});
  state.sessions=[mk('s1',1,3,'regular'),mk('s2',2,2.5,'regular'),mk('s3',3,1.5,'extra'),mk('s4',4,3,'regular'),mk('s5',0,2,'extra','pending')];
  state.users=[{uid:'demo-teacher',name:'Pallavi P. Muley',email:'pallavi@example.test',role:'teacher',active:true,rate:150,defaultHours:3,shiftStart:'09:00',department:'Mathematics',employeeId:'ICFLB-002'},{uid:'demo-teacher-2',name:'Nikhil S. Yadav',email:'nikhil@example.test',role:'teacher',active:true,rate:150,defaultHours:3,shiftStart:'10:00',department:'Science',employeeId:'ICFLB-003'}];
  state.privateTeachers=[{uid:'demo-teacher',upiId:'pallavi@upi'},{uid:'demo-teacher-2',upiId:'nikhil@upi'}];
  state.live=role==='admin'?[{teacherId:'demo-teacher-2',teacherName:'Nikhil S. Yadav',sessionId:'live-demo',sessionType:'regular',startedAt:new Date(t0-250*60000),note:'Science'}]:null;
  state.corrections=[];state.payroll=[];
}

if (!isFirebaseConfigured) renderConnect();
else onAuthStateChanged(auth, async user => {
  if(state.suppressAuth)return;
  if (!user) { state.user=null; state.profile=null; loginScreen('teacher'); return; }
  state.user=user;
  try { await loadWorkspace(); }
  catch(error) { $('#app').innerHTML=`<main class="connect"><section class="connect-card"><h1>Can’t load your workspace</h1><p class="muted">${esc(friendlyError(error))}</p><button id="retry" class="primary">Try again</button><button id="signOutProblem" class="secondary">Sign out</button></section></main>`;$('#retry').onclick=()=>loadWorkspace().catch(e=>notice(friendlyError(e),'error'));$('#signOutProblem').onclick=()=>signOut(auth); }
});

// Local preview reuses the same role views with safe sample records. Firebase remains disconnected.
function bindDemoControls(){
  $$('.approve-session').forEach(b=>b.onclick=()=>{const s=state.sessions.find(x=>x.id===b.dataset.id);if(s)s.status='approved';renderAdmin()});
  $$('.reject-session').forEach(b=>b.onclick=()=>{const s=state.sessions.find(x=>x.id===b.dataset.id);if(s)s.status='rejected';renderAdmin()});
  if($('#exportExcel'))$('#exportExcel').onclick=()=>notice('Excel export is available after Firebase is connected.');
  if($('#preparePayroll'))$('#preparePayroll').onclick=()=>notice('Payroll drafts are saved in the connected Firebase app.');
  if($('#approvePayroll'))$('#approvePayroll').onclick=()=>notice('Payroll approval is available in the connected app.');
  $$('.approve-user').forEach(b=>b.onclick=()=>notice('Account approval is available in the connected app.'));
  $$('[data-jumpto]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.jumpto;renderAdmin()});
}
function bindDemoTeacherControls(){
  if($('#startClass'))$('#startClass').onclick=()=>{state.live={id:'demo-live',teacherId:state.user.uid,teacherName:state.profile.name,sessionId:'demo-live',sessionType:$('#sessionType').value,note:$('#sessionNote').value,startedAt:new Date()};renderTeacher();};
  if($('#endClass'))$('#endClass').onclick=()=>{const s=state.live;state.sessions.unshift({id:`demo-${Date.now()}`,teacherId:state.user.uid,teacherName:state.profile.name,sessionType:s.sessionType,note:s.note,startedAt:s.startedAt,endedAt:new Date(),status:'pending'});state.live=null;renderTeacher();notice('Demo session submitted and locked.','success')};
}

