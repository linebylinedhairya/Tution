import { app, auth, db, isFirebaseConfigured, authApi, storeApi } from './firebase-client.js';
const { createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } = authApi;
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
const { collection, doc, query, where, orderBy, limit, serverTimestamp, Timestamp } = S;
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

import { CENTRE_DEFAULT, buildPayrollSheets, nextMonthFirst, slipHeading, money, getTime, istDay, istMonth, calculatePayroll, paidMinutes, rupeesInWords, currentMonth, payPeriod, upiPayLink, parseSlots, slotsFor, slotMinutes, timetableMinutes } from './logic.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const state = { user: null, profile: null, users: [], privateTeachers: [], teacherRates: [], sessions: [], live: null, corrections: [], payroll: [], auditLogs: [], leaves: [], advances: [], settings: {}, tab: 'Overview', month: currentMonth(), preview: false, suppressAuth: false };
const TERMS_VERSION = '2026-12-recordkeeping-v1';

function notice(message, type = 'info') {
  let host = $('#toastHost');
  if (!host) { host = document.createElement('div'); host.id = 'toastHost'; document.body.append(host); }
  const item = document.createElement('div'); item.className = `toast ${type}`; item.textContent = message; host.append(item);
  setTimeout(() => item.remove(), 4200);
}
function auditPayload(event) {
  const subjectUid=event.subjectUid||state.user?.uid||'';
  const subject=event.subjectName||state.users?.find(u=>u.uid===subjectUid)?.name||(subjectUid===state.user?.uid?state.profile?.name:'');
  return {action:String(event.action||'record.updated'),entityType:String(event.entityType||'record'),entityId:String(event.entityId||'').slice(0,160),actorUid:state.user?.uid||'',actorName:String(state.profile?.name||'').slice(0,100),actorRole:String(state.profile?.role||''),subjectUid,subjectName:String(subject||'').slice(0,100),summary:String(event.summary||'').slice(0,240),details:event.details&&typeof event.details==='object'?event.details:{},createdAt:serverTimestamp()};
}
function addAuditToBatch(batch,event) { batch.set(doc(collection(db,'auditLogs')),auditPayload(event)); }
function appendTeacherRate(batch, teacher, rate, effectiveFrom) {
  const row={teacherId:teacher.uid,teacherName:teacher.name,rate:Math.round(Number(rate)),effectiveFrom,createdBy:state.user.uid,createdAt:serverTimestamp()};
  batch.set(doc(collection(db,'teacherRates')),row);
  return row;
}
function teacherRateRows(teacher, oldRate, newRate, effectiveFrom) {
  const history=state.teacherRates.filter(r=>r.teacherId===teacher.uid);
  const rows=[];
  if(!history.length){
    const firstSession=state.sessions.filter(s=>s.teacherId===teacher.uid).map(s=>istDay(s.startedAt)).filter(Boolean).sort()[0];
    const baseline=firstSession||todayInIndia();
    if(baseline<effectiveFrom)rows.push({teacherId:teacher.uid,teacherName:teacher.name,rate:Math.round(Number(oldRate)||150),effectiveFrom:baseline});
  }
  rows.push({teacherId:teacher.uid,teacherName:teacher.name,rate:Math.round(Number(newRate)),effectiveFrom});
  return rows;
}
async function recordAudit(event) {
  if(state.preview){state.auditLogs.unshift({id:`demo-audit-${Date.now()}-${Math.random()}`,...event,actorUid:state.user?.uid,actorName:state.profile?.name,actorRole:state.profile?.role,subjectUid:event.subjectUid||state.user?.uid,subjectName:event.subjectName||state.profile?.name,createdAt:new Date()});return;}
  await setDoc(doc(collection(db,'auditLogs')),auditPayload(event));
}
async function auditedUpdate(collectionName,id,changes,event) {
  await commitBatch(batch=>{batch.update(doc(db,collectionName,id),changes);addAuditToBatch(batch,event);});
}
async function auditedSet(collectionName,id,data,event,merge=true) {
  await commitBatch(batch=>{batch.set(doc(db,collectionName,id),data,{merge});addAuditToBatch(batch,event);});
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
const todayInIndia = () => istDay(new Date());
const DAY_NAMES = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const DEFAULT_CLASS_LEVELS = Array.from({length:12},(_,i)=>`${i+1}${i===0?'st':i===1?'nd':i===2?'rd':'th'} class`);
const DEFAULT_SUBJECTS = ['Mathematics','Science','English','Hindi','Marathi','Social Science','Computer','Physics','Chemistry','Biology','Accounts','Other'];
const subjectList = () => Array.isArray(state.settings.subjects) && state.settings.subjects.length ? state.settings.subjects : DEFAULT_SUBJECTS;
const subjectOptions = () => `<option value="">Choose a subject</option>${subjectList().map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('')}`;
const subjectTag = x => x?.subject ? ` · ${esc(x.subject)}` : '';
const classLevels = () => Array.isArray(state.settings.classLevels) && state.settings.classLevels.length ? state.settings.classLevels : DEFAULT_CLASS_LEVELS;
function formDialog({ eyebrow = '', title, intro = '', content = '', fields, submit = 'Save' }) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog'); dlg.className = 'upi-dialog form-dialog';
    const field = f => {
      const v = f.value ?? '';
      if (f.type === 'days') return `<fieldset class="day-picks"><legend>${esc(f.label)}</legend>${DAY_NAMES.map((d,i)=>`<label class="day-pick"><input type="checkbox" name="${esc(f.name)}" value="${i+1}" ${(f.value||[]).includes(i+1)?'checked':''}><span>${d}</span></label>`).join('')}</fieldset>`;
      if (f.type === 'checkbox') return `<label class="check-line"><input type="checkbox" name="${esc(f.name)}" ${f.value?'checked':''} ${f.required?'required':''}><span>${esc(f.label)}</span></label>`;
      if (f.type === 'select') return `<label>${esc(f.label)}<select name="${esc(f.name)}">${f.options.map(o=>`<option value="${esc(o[0])}" ${o[0]===f.value?'selected':''}>${esc(o[1])}</option>`).join('')}</select></label>`;
      if (f.type === 'textarea') return `<label>${esc(f.label)}<textarea name="${esc(f.name)}" rows="${Number(f.rows)||3}" ${f.required?'required':''} maxlength="${Number(f.maxlength)||500}" placeholder="${esc(f.placeholder||'')}">${esc(v)}</textarea>${f.hint?`<small class="field-hint">${esc(f.hint)}</small>`:''}</label>`;
      return `<label>${esc(f.label)}<input name="${esc(f.name)}" type="${f.type||'text'}" value="${esc(v)}" ${f.required?'required':''} ${f.min!=null?`min="${f.min}"`:''} ${f.max!=null?`max="${f.max}"`:''} ${f.step?`step="${f.step}"`:''} ${f.placeholder?`placeholder="${esc(f.placeholder)}"`:''}>${f.hint?`<small class="field-hint">${esc(f.hint)}</small>`:''}</label>`;
    };
    dlg.innerHTML = `<div class="dialog-close"><button type="button" aria-label="Close">×</button></div><div class="eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2>${intro?`<p class="muted">${esc(intro)}</p>`:''}${content}<form class="form-stack">${fields.map(field).join('')}<button class="primary full-width" type="submit">${esc(submit)}</button></form>`;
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
  { name:'rateEffectiveFrom', label:'Rate effective from', type:'date', value:todayInIndia(), required:true, hint:'This rate applies to approved classes on or after this date.' },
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
const termsClauses = [
  ['Class records and pay','Log only classes you actually taught. Record the correct class and times. Payroll uses hours recorded and verified by the centre, under your individual pay terms.'],
  ['Extra work','Obtain management approval in advance for additional classes, duties, or hours. Extra work is paid only when separately approved and recorded.'],
  ['Attendance and changes','Attend the assigned timetable, report delays or absences promptly, and do not cancel or arrange a substitute without prior approval. Raise mistakes through the correction request so changes remain traceable.'],
  ['Review history','The app records who submitted or changed a class, approval, rate, payroll, or payment status, and when. Teachers can see their own activity and actions affecting their records; admins can see centre activity.'],
  ['Privacy and safeguarding','Use staff and student information only for authorised centre work. Keep student and parent records confidential and follow the centre’s student-safety requirements.'],
  ['Existing appointment terms','This app acknowledgment explains digital recordkeeping. It does not replace or amend an individual signed appointment letter, applicable law, or other written agreement. It is not a release of legal rights or a promise that disputes cannot arise.']
];
const termsClausesHtml = () => `<ol class="terms-list">${termsClauses.map(([title,body])=>`<li><b>${esc(title)}</b><p>${esc(body)}</p></li>`).join('')}</ol>`;
async function acknowledgeTerms(mandatory = true) {
  const v=await formDialog({eyebrow:'RECORDKEEPING ACKNOWLEDGMENT',title:'Please read before continuing',intro:'Integrity Centre of Learning for Teachers uses this app to record assigned classes, review, and payroll actions. This acknowledgment is required to use the app.',content:termsClausesHtml(),fields:[{name:'acknowledged',label:'I have read and understand this app recordkeeping acknowledgment.',type:'checkbox',required:true}],submit:'Acknowledge and continue'});
  if(!v?.acknowledged){if(mandatory){if(auth?.currentUser)await signOut(auth);state.user=null;state.profile=null;loginScreen('teacher');notice('Sign in and acknowledge the recordkeeping terms to continue.');}return false;}
  if(state.preview){state.profile.termsVersion=TERMS_VERSION;state.profile.termsAcceptedAt=new Date();await recordAudit({action:'terms.acknowledged',entityType:'terms',entityId:TERMS_VERSION,summary:'Acknowledged the app recordkeeping terms.'});return true;}
  try{
    await commitBatch(batch=>{batch.update(doc(db,'users',state.user.uid),{termsVersion:TERMS_VERSION,termsAcceptedAt:serverTimestamp()});addAuditToBatch(batch,{action:'terms.acknowledged',entityType:'terms',entityId:TERMS_VERSION,summary:'Acknowledged the app recordkeeping terms.'});});
    state.profile.termsVersion=TERMS_VERSION;state.profile.termsAcceptedAt=new Date();return true;
  }catch(error){notice(`Could not save the acknowledgment. ${friendlyError(error)}`,'error');await signOut(auth);state.user=null;state.profile=null;loginScreen('teacher');return false;}
}
function renderAboutTerms() {
  const accepted=state.profile.termsVersion===TERMS_VERSION;
  return `<div class="page-head"><div><div class="eyebrow">CENTRE INFORMATION</div><h1>About &amp; Terms</h1><p class="muted">How Integrity Centre of Learning for Teachers records class time and pay actions.</p></div></div><section class="panel terms-panel"><div class="eyebrow">RECORDKEEPING ACKNOWLEDGMENT</div><h2>Class time, approvals and payroll</h2><p class="muted">These app rules reflect the appointment-letter requirements for attendance, approved extra work, recorded or verified teaching hours, confidentiality and student safety.</p>${termsClausesHtml()}<div class="terms-status"><span class="status ${accepted?'approved':'pending'}">${accepted?'Acknowledged':'Acknowledgment required'}</span>${accepted&&state.profile.termsAcceptedAt?`<small>Version ${esc(TERMS_VERSION)} · ${dateLabel(state.profile.termsAcceptedAt,{year:'numeric'})}</small>`:''}</div><button id="reviewTerms" class="secondary">Review and acknowledge</button></section><section class="panel"><div class="eyebrow">ABOUT THE ACTIVITY HISTORY</div><h2>Traceable record of changes</h2><p>History entries show the actor, action, related teacher or record, and time. The app does not provide buttons to edit or delete history entries. Teachers can view their activity and changes that affect their records; admins can review the centre history.</p><p class="small">Keep signed appointment letters and exported monthly records with your centre files. The activity history supports traceability; it is not a guarantee against disputes and does not replace applicable recordkeeping requirements.</p></section>`;
}
function auditActionLabel(action) {
  return ({'auth.sign_in':'Signed in','auth.sign_out':'Signed out','security.password_reset_requested':'Requested a password reset','terms.acknowledged':'Acknowledged app terms','session.started':'Started a class timer','session.submitted':'Submitted class time','session.approved':'Approved a class session','session.rejected':'Returned a class session for correction','correction.requested':'Requested a record correction','correction.reviewed':'Reviewed a correction request','leave.requested':'Asked for leave','advance.added':'Recorded a salary advance','advance.removed':'Removed a salary advance','leave.reviewed':'Answered a leave request','teacher.timetable_updated':'Changed a timetable','teacher.access_approved':'Approved teacher access','teacher.access_rejected':'Declined teacher access','teacher.access_reopened':'Reopened teacher access request','teacher.access_removed':'Removed teacher profile','teacher.profile_updated':'Updated teacher settings','teacher.access_disabled':'Disabled teacher access','teacher.rate_set':'Set an hourly rate','teacher.rate_updated':'Changed an hourly rate','payroll.draft_saved':'Saved a payroll draft','payroll.approved':'Approved monthly payroll','payroll.marked_paid':'Marked a payment paid','centre.settings_updated':'Updated centre settings','payroll.exported':'Downloaded a monthly payroll record','backup.downloaded':'Downloaded monthly backup','timer.closed_by_admin':'Closed a teacher class timer'})[action]||String(action||'Activity').replace(/[._]/g,' ');
}
function renderHistory() {
  const items=state.auditLogs||[];
  const rows=items.map(event=>`<article class="audit-row"><span class="audit-mark ${event.actorRole==='admin'?'admin-mark':event.actorRole==='teacher'?'teacher-mark':'neutral-mark'}" aria-hidden="true">${event.actorRole==='admin'?'A':event.actorRole==='teacher'?'T':'•'}</span><div class="audit-main"><div class="audit-top"><b>${esc(auditActionLabel(event.action))}</b><time>${dateLabel(event.createdAt,{year:'numeric'})} · ${timeLabel(event.createdAt)}</time></div><p>${esc(event.summary||'Record activity saved.')}</p><small>${esc(event.actorName||'Centre user')} · ${esc(event.actorRole||'user')}${event.subjectUid&&event.subjectUid!==event.actorUid&&event.subjectName?` · Affects ${esc(event.subjectName)}`:''}${event.entityType?` · ${esc(event.entityType)}`:''}</small></div></article>`).join('');
  return `<div class="page-head"><div><div class="eyebrow">APPEND-ONLY RECORD</div><h1>Activity history</h1><p class="muted">${state.profile.role==='admin'?'Review recent staff, class, payroll and payment actions for the centre.':'Review your class and pay activity, including admin actions that affect your records.'}</p></div><span class="pill soft">${items.length} recent entries</span></div><section class="panel audit-panel"><div class="panel-heading"><div><div class="eyebrow">WHO DID WHAT</div><h2>Recent activity</h2><p class="muted">Entries show the person, action, affected staff member, and recorded time.</p></div></div><div class="audit-list">${rows||'<div class="empty-card">No activity has been recorded yet.</div>'}</div><p class="table-note">App users cannot edit or delete activity history. Keep monthly exports and signed appointment records with your centre files.</p></section>`;
}
function renderConnect() {
  $('#app').innerHTML = `<main class="connect"><section class="connect-card"><img class="brand-logo" src="icon-192.png" alt=""><div class="eyebrow">Your centre workspace</div><h1>Integrity Centre of Learning <span>for Teachers</span></h1><p class="muted">Hours, approvals and salary slips, together.</p><div class="setup-note"><strong>One-time Firebase connection needed</strong><p>This project is ready for Firebase Hosting and Firestore. Add the web app settings in <code>firebase-config.js</code>, then publish it. The quick-start guide shows the exact clicks.</p><a class="button-link secondary" href="README.md" target="_blank">Open setup guide</a></div><p class="small">The demo opens with sample data stored only in this browser.</p><button id="demoButton" class="primary">Preview the app</button></section></main>`;
  $('#demoButton').onclick = () => { state.preview = true; renderDemoLogin(); };
}
function loginScreen(kind = 'teacher') {
  const admin = kind === 'admin';
  $('#app').innerHTML = `<main class="login-shell"><aside class="login-art"><div class="brand"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></div><div class="art-copy"><span class="eyebrow">INTEGRITY · LEARNING · GROWTH</span><h1>Good work,<br>beautifully organised.</h1><p>Teaching hours and monthly payroll, without the spreadsheet scramble.</p></div><div class="art-foot">Made for small learning centres · ₹ INR</div></aside><section class="login-main"><div class="login-top"><a href="./" class="brand compact"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></a><button id="demoSwitch" class="text-button">${state.preview ? 'Demo mode' : ''}</button></div><div class="auth-card"><div class="eyebrow">SECURE WORKSPACE</div><h2>${admin ? 'Admin sign in' : 'Teacher sign in'}</h2><p class="muted">${admin ? 'Manage your centre and review the month.' : 'Submit your class hours and check your history.'}</p><div class="role-switch"><button class="${!admin?'selected':''}" data-role="teacher">Teacher</button><button class="${admin?'selected':''}" data-role="admin">Admin</button></div><form id="loginForm" class="form-stack"><label>Email<input name="email" type="email" autocomplete="username" required placeholder="you@example.com"></label><label>Password<input name="password" type="password" autocomplete="current-password" required minlength="8" placeholder="Your password"></label><button id="forgotPassword" type="button" class="text-button">Forgot password?</button><button class="primary" type="submit">Sign in <span>→</span></button><p id="authError" class="error-text" aria-live="polite"></p></form>${!admin ? `<div class="signup-separator"><span>First time here?</span></div><button id="requestAccess" class="secondary full-width">Request teacher access</button><p class="tiny muted center">Your account stays pending until the admin approves it.</p>` : `<p class="tiny muted center">Admin accounts are created during setup. No public admin sign-up.</p>`}</div><div class="login-legal">Your records are private to your centre.</div></section></main>`;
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
      state.user = credential.user; state.profile = profile;
      await recordAudit({action:'auth.sign_in',entityType:'account',entityId:credential.user.uid,subjectUid:credential.user.uid,summary:'Signed in to the centre app.'});
      await loadWorkspace();
    } catch (error) { $('#authError').textContent = friendlyError(error); }
  };
  $('#forgotPassword').onclick = async () => {
    const email = $('input[name="email"]', $('#loginForm')).value.trim().toLowerCase();
    if (!email) { $('#authError').textContent = 'Enter your email above first.'; $('input[name="email"]', $('#loginForm')).focus(); return; }
    try { await sendPasswordResetEmail(auth, email); if(state.user)await recordAudit({action:'security.password_reset_requested',entityType:'account',entityId:state.user.uid,subjectUid:state.user.uid,summary:'Requested an account password reset.'}); notice('If an account exists for that email, a password reset link has been sent.', 'success'); }
    catch (error) { $('#authError').textContent = friendlyError(error); }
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

let workspaceLoading = null;
async function loadWorkspace() {
  if(workspaceLoading)return workspaceLoading;
  workspaceLoading=loadWorkspaceOnce();
  try{return await workspaceLoading;}finally{workspaceLoading=null;}
}
function applyPwaShortcut() {
  const url = new URL(location.href), shortcut = url.searchParams.get('shortcut');
  if (!shortcut) return;
  url.searchParams.delete('shortcut');
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  const role = state.profile?.role;
  if (shortcut === 'class-time') state.tab = role === 'teacher' ? 'My hours' : role === 'admin' ? 'Approvals' : 'Payroll';
  if (shortcut === 'payroll') state.tab = role === 'teacher' ? 'My payslips' : 'Payroll';
}
async function loadWorkspaceOnce() {
  const profileSnap = await getDoc(doc(db, 'users', state.user.uid));
  if (!profileSnap.exists()) { await signOut(auth); loginScreen('teacher'); return; }
  state.profile = profileSnap.data();
  if (!state.profile.active || state.profile.role === 'pending') { renderPending(); return; }
  if(state.profile.termsVersion!==TERMS_VERSION && !(await acknowledgeTerms(true)))return;
  if (state.profile.role === 'teacher') {
    const [active,sessions,pays,reqs,config,actorLogs,subjectLogs,rates] = await Promise.all([
      getDoc(doc(db,'activeSessions',state.user.uid)),
      getDocs(query(collection(db,'sessions'),where('teacherId','==',state.user.uid))),
      getDocs(query(collection(db,'payroll'),where('teacherId','==',state.user.uid))),
      getDocs(query(collection(db,'correctionRequests'),where('teacherId','==',state.user.uid))),
      getDoc(doc(db,'settings','centre')),
      getDocs(query(collection(db,'auditLogs'),where('actorUid','==',state.user.uid),limit(250))),
      getDocs(query(collection(db,'auditLogs'),where('subjectUid','==',state.user.uid),limit(250))),
      getDocs(query(collection(db,'teacherRates'),where('teacherId','==',state.user.uid)))
    ]);
    state.advances = await loadLeaves(query(collection(db,'advances'),where('teacherId','==',state.user.uid)));
    state.leaves = await loadLeaves(query(collection(db,'leaveRequests'),where('teacherId','==',state.user.uid)));
    state.live = active.exists() ? { id: active.data().sessionId, ...active.data() } : null;
    state.sessions = sessions.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>getTime(b.startedAt)-getTime(a.startedAt));
    state.payroll = pays.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>String(b.month).localeCompare(a.month));
    state.teacherRates = rates.docs.map(d => ({ id:d.id, ...d.data() }));
    state.corrections = reqs.docs.map(d => ({ id: d.id, ...d.data() })).sort((a,b)=>getTime(b.createdAt)-getTime(a.createdAt));
    state.settings=config.exists()?config.data():{centreName:CENTRE_DEFAULT.name,defaultRate:150};
    state.auditLogs=[...new Map([...actorLogs.docs,...subjectLogs.docs].map(d=>[d.id,{id:d.id,...d.data()}])).values()].sort((a,b)=>getTime(b.createdAt)-getTime(a.createdAt));
  } else {
    const [users, sessions, live, corrections, pays, config, audit, rates] = await Promise.all([
      getDocs(collection(db, 'users')), getDocs(query(collection(db, 'sessions'), orderBy('startedAt', 'desc'))),
      getDocs(collection(db, 'activeSessions')), getDocs(query(collection(db, 'correctionRequests'), orderBy('createdAt', 'desc'))),
      getDocs(query(collection(db, 'payroll'), orderBy('month', 'desc'))), getDoc(doc(db, 'settings', 'centre')),
      getDocs(query(collection(db,'auditLogs'),orderBy('createdAt','desc'),limit(400))),
      getDocs(collection(db,'teacherRates'))
    ]);
    state.leaves = await loadLeaves(collection(db,'leaveRequests'));
    state.advances = await loadLeaves(collection(db,'advances'));
    state.users = users.docs.map(d => ({ uid: d.id, ...d.data() }));
    state.sessions = sessions.docs.map(d => ({ id: d.id, ...d.data() }));
    state.live = live.docs.map(d => ({ id: d.id, ...d.data() }));
    state.corrections = corrections.docs.map(d => ({ id: d.id, ...d.data() }));
    state.payroll = pays.docs.map(d => ({ id: d.id, ...d.data() }));
    state.teacherRates = rates.docs.map(d => ({ id:d.id, ...d.data() }));
    state.auditLogs = audit.docs.map(d=>({id:d.id,...d.data()}));
    state.settings = config.exists() ? config.data() : { centreName: CENTRE_DEFAULT.name, defaultRate: 150 };
    if (state.profile.role === 'admin') {
      const privateRows = await getDocs(collection(db, 'teacherPrivate'));
      state.privateTeachers = privateRows.docs.map(d => ({ uid: d.id, ...d.data() }));
    } else state.privateTeachers = [];
  }
  applyPwaShortcut();
  renderWorkspace();
}
function renderPending() {
  $('#app').innerHTML = `<main class="pending-shell"><section class="pending-card"><img class="brand-logo" src="icon-192.png" alt=""><div class="eyebrow">ACCESS REQUEST RECEIVED</div>${state.profile.role==='rejected'?'<h1>Request declined.</h1><p class="muted">The admin did not approve this request. Please contact the centre if you think this is a mistake.</p>':'<h1>You’re on the list.</h1><p class="muted">Your admin needs to approve your account before you can enter hours or see centre records.</p>'}<div class="profile-chip">${avatarHtml(state.profile,'')}<span><b>${esc(state.profile.name)}</b><small>${esc(state.profile.email)}</small></span><span class="pill amber">${state.profile.role==='rejected'?'Declined':'Waiting'}</span></div><button id="pendingOut" class="secondary full-width">Sign out</button>${state.profile.role==='rejected'?'':'<p class="tiny muted center">This page will update when the admin activates your account.</p>'}</section></main>`;
  $('#pendingOut').onclick = () => signOut(auth);
}

function renderWorkspace() { state.profile.role === 'teacher' ? renderTeacher() : renderAdmin(); }
function shell(content, title = 'Overview') {
  const admin = state.profile.role === 'admin';
  const tabs = admin ? ['Overview','Approvals','Team','Timetable','Attendance','Teacher summaries','Payroll','History','Settings','About & Terms'] : state.profile.role === 'accountant' ? ['Overview','Payroll','History','About & Terms'] : ['My hours','Timetable','Attendance','My payslips','History','About & Terms'];
  const glyphs={'Timetable':'▦','Attendance':'▣','Teacher summaries':'▥','Overview':'▦','Approvals':'✓','Team':'♙','Payroll':'₹','History':'◷','Settings':'⚙','About & Terms':'ⓘ','My hours':'◷','My payslips':'₹'};
  const navItems=tabs.map(t=>`<button class="nav-item ${(t===title)?'active':''}" data-tab="${esc(t)}"><span class="nav-icon">${glyphs[t]||'◫'}</span><span>${esc(t)}</span>${t==='Approvals'&&state.sessions.filter(s=>s.status==='pending').length?`<i class="nav-count">${state.sessions.filter(s=>s.status==='pending').length}</i>`:''}</button>`).join('');
  $('#app').innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="brand" href="#"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></a><div class="centre-chip"><span class="centre-dot"></span>${esc(state.settings.centreName || 'Integrity Centre')}</div><nav class="nav">${navItems}</nav><div class="sidebar-bottom"><div class="user-mini" id="editProfile" role="button" tabindex="0" title="Change my photo">${avatarHtml(state.profile,'')}<span><b>${esc(state.profile.name)}</b><small>${state.profile.role==='admin'?'Centre admin':state.profile.role==='accountant'?'Accountant':'Teacher'}</small></span></div><button id="signOut" class="signout">↪ <span>Sign out</span></button></div></aside><main class="main"><header class="mobile-header"><a class="brand compact" href="#"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></a><span class="mobile-actions"><button id="mobileProfile" class="text-button" aria-label="Change my photo">${avatarHtml(state.profile,'tiny-avatar')}</button><button id="mobileSignOut" class="text-button">Sign out</button></span></header><div class="content">${content}</div><nav class="mobile-nav">${navItems}</nav></main></div>`;
  $$('.panel h2').forEach(h => {
    const label=h.textContent.toLowerCase();
    const [glyph,tone]=/payroll|salary|payment|payslip/.test(label)?['₹','green']:/teacher|accountant|team|profile|staff/.test(label)?['♙','blue']:/review|approval|session|class|timer/.test(label)?['◷','purple']:/backup|record|export/.test(label)?['↧','amber']:['▤','blue'];
    const mark=document.createElement('span');mark.className=`section-icon ${tone}`;mark.setAttribute('aria-hidden','true');mark.textContent=glyph;h.prepend(mark);h.classList.add('with-icon');
  });
  $('#signOut').onclick = $('#mobileSignOut').onclick = async () => { try{await recordAudit({action:'auth.sign_out',entityType:'account',entityId:state.user?.uid,subjectUid:state.user?.uid,summary:'Signed out of the centre app.'});}catch{} await signOut(auth); state.profile = null; loginScreen('teacher'); };
  $('#editProfile').onclick = $('#mobileProfile').onclick = editMyPhoto;
  $('#editProfile').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editMyPhoto(); } };
  $$('.nav-item').forEach(button => button.onclick = () => { state.tab = button.dataset.tab; renderWorkspace(); });
  if($('#reviewTerms'))$('#reviewTerms').onclick=async()=>{if(await acknowledgeTerms(false))await loadWorkspace();};
  if (state.preview) {
    document.querySelectorAll('.demo-banner').forEach(x=>x.remove());const banner=document.createElement('div');banner.className='demo-banner';banner.innerHTML='DEMO PREVIEW · Sample data only <button id="exitDemo">Exit demo</button>';
    document.body.append(banner);$('#exitDemo').onclick=()=>{state.preview=false;document.querySelector('.demo-banner')?.remove();renderDemoLogin();};
  }
  bindFeatureViews();
}

function renderTeacher() {
  if(state.tab==='Timetable'||state.tab==='Attendance'){shell(state.tab==='Timetable'?featureTimetable():featureAttendance(),state.tab);return;}
  if(state.tab==='History'){shell(renderHistory(),'History');return;}
  if(state.tab==='About & Terms'){shell(renderAboutTerms(),'About & Terms');return;}
  if (state.tab === 'My payslips') {
    shell(renderTeacherPayslips()+featureCalculator()+featureReceipts(), 'My payslips');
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
  const todaySlots = slotsFor(todayInIndia(), scheduleOf(profile));
  const firstClass = todaySlots.length ? clock(todaySlots[0][0]) : '';
  const shouldRemind = !hasToday && firstClass && localNow >= firstClass && !offToday(profile.uid || state.user.uid);
  const liveMins = state.live ? Math.max(0, Math.floor((Date.now() - getTime(state.live.startedAt).getTime())/60000)) : 0;
  const runLong = Boolean(state.live) && ranTooLong(state.live, profile);
  const historyRows = history.map(s => `<tr><td>${dateLabel(s.startedAt,{year:'numeric'})}</td><td><span class="type-pill ${s.sessionType}">${s.sessionType==='extra'?'Extra class':'Regular'}${s.classLevel?` · ${esc(s.classLevel)}`:''}${subjectTag(s)}</span></td><td>${timeLabel(s.startedAt)} – ${timeLabel(s.endedAt)}${s.timeEdited?'<small class="table-sub">time entered by you</small>':''}</td><td>${durationLabel(sessionMinutesSafe(s))}<small class="table-sub">counts as ${durationLabel(paidMinutes(s))}</small></td><td><span class="status ${esc(s.status)}">${statusLabel(s.status)}</span>${s.reviewNote?`<small class="table-sub">Admin: ${esc(s.reviewNote)}</small>`:''}</td><td>${s.status==='rejected'?`<button class="table-action request-correction" data-id="${esc(s.id)}">Ask admin</button>`:''}</td></tr>`).join('');
  const content = `<div class="page-head"><div><div class="eyebrow">${dateLabel(new Date(),{weekday:'long',month:'long',day:'numeric'})}</div><h1>Good ${greeting()}, ${esc(profile.name.split(' ')[0])}</h1><p class="muted">Your hours are reviewed by the centre admin before they count toward payroll.</p></div><span class="pill soft">₹${Number(profile.rate||150).toLocaleString('en-IN')} / hour</span></div>
  ${runLong?`<div class="reminder amber-reminder" id="longRun"><span class="reminder-icon">!</span><div><b>Your class timer is still running</b><p>It has been running ${durationLabel(liveMins)}, longer than your class time. If you have finished, tap “I’ve left class”. If you left earlier, tap “I left earlier” and enter your real end time.</p></div></div>`:''}
  ${shouldRemind?`<div class="reminder"><span class="reminder-icon">◷</span><div><b>Haven’t logged today’s class yet?</b><p>Your class today starts at ${esc(firstClass)}. Start your timer when your class begins.</p></div></div>`:''}
  ${runningPayHtml(profile)}
  <div class="teacher-grid"><section class="panel timer-panel"><div class="panel-top"><div><div class="eyebrow">TODAY’S CLASS TIME</div><h2>${state.live?'Your class is in progress':'Ready when you are'}</h2></div><span class="live-dot ${state.live?'on':''}"></span></div>${state.live?`<div class="timer-display" id="timerDisplay">${durationLabel(liveMins)}</div><p class="muted">Started ${timeLabel(state.live.startedAt)} · ${state.live.sessionType==='extra'?'Extra class':`Regular ${state.live.classLevel||'class'}`}${subjectTag(state.live)}</p><button id="endClass" class="danger full-width">I’ve left class <span>↗</span></button><p class="tiny muted center">Your end time will be recorded now and sent for review.</p><button id="fixEnd" class="text-button full-width" type="button">I left earlier. Set my end time</button>`:`<div class="timer-icon">◷</div><p class="muted">Tap when you enter class. TuitionOS will time the session for you.</p><label class="field-label">What are you teaching?<select id="sessionType"><option value="regular">Regular class</option><option value="extra">Extra class</option></select></label><label class="field-label" id="classLevelField">Which class?<select id="classLevel" required><option value="">Choose a class</option>${Array.from({length:12},(_,i)=>`<option value="${i+1}${['th','st','nd','rd'][i===0?1:i===1?2:i===2?3:0]} class">${i+1}${['th','st','nd','rd'][i===0?1:i===1?2:i===2?3:0]} class</option>`).join('')}</select></label><label class="field-label">Which subject?<select id="subject" required></select></label><label class="field-label">Class note <span class="optional">optional</span><input id="sessionNote" maxlength="120" placeholder="e.g. Mathematics"></label><button id="startClass" class="primary full-width">I’m in class now <span>→</span></button><button id="forgotStart" class="text-button full-width" type="button">I forgot to start earlier</button>`}</section>
  <section class="panel today-panel"><div class="eyebrow">THIS MONTH</div><h2>Your hours at a glance</h2><div class="stats-row"><div><strong>${today.length}</strong><small>sessions today</small></div><div><strong>${state.sessions.filter(s=>s.status==='pending').length}</strong><small>waiting review</small></div><div><strong>${state.payroll.find(p=>p.status==='approved')?money(state.payroll.find(p=>p.status==='approved').netSalary):'—'}</strong><small>latest approved pay</small></div></div><div class="tip-box"><span>✦</span><p>Submitted sessions are locked. If something looks wrong, ask the admin to correct it.</p></div><div class="tip-box"><span>☎</span><p>Tip: add this page to your phone’s home screen (browser menu → Add to Home screen) so you can open it like an app.</p></div></section></div>
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">YOUR RECORD</div><h2>Recent class sessions</h2></div><span class="quiet">${state.sessions.length} total</span></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Time</th><th>Duration</th><th>Status</th><th></th></tr></thead><tbody>${historyRows||'<tr><td colspan="6" class="empty-row">Your submitted sessions will show here.</td></tr>'}</tbody></table></div></section>
  ${state.corrections.length?`<section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">FOLLOW-UP</div><h2>Correction requests</h2></div></div>${state.corrections.slice(0,5).map(c=>`<div class="list-row"><span>${esc(c.reason)}</span><span class="status ${esc(c.status||'pending')}">${statusLabel(c.status||'pending')}</span></div>`).join('')}</section>`:''}`;
  shell(noticeBoardHtml(false) + substituteHtml(false) + content + advanceHtml(false) + leaveHtml(false) + holidayHtml(false), 'My hours');
  bindExtras();
  if ($('#classLevel')) $('#classLevel').innerHTML = `<option value="">Choose a class</option>${classLevels().map(level=>`<option value="${esc(level)}">${esc(level)}</option>`).join('')}`;
  if ($('#subject')) $('#subject').innerHTML = subjectOptions();
  if (state.live) {
    $('#endClass').onclick = () => endClass();
    $('#fixEnd').onclick = () => endClass(true);
    const timer = setInterval(() => { if (!$('#timerDisplay') || !state.live) return clearInterval(timer); if (!$('#longRun') && !document.querySelector('dialog[open]') && ranTooLong(state.live, state.profile)) { clearInterval(timer); return renderTeacher(); } $('#timerDisplay').textContent = durationLabel(Math.floor((Date.now()-getTime(state.live.startedAt).getTime())/60000)); }, 15000);
  } else { $('#startClass').onclick = startClass; $('#forgotStart').onclick = forgotStart; $('#sessionType').onchange = () => { $('#classLevelField').hidden = $('#sessionType').value !== 'regular'; }; }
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
  const classLevel = type === 'regular' ? $('#classLevel').value : '';
  if (type === 'regular' && !classLevel) { notice('Choose the class before starting the timer.', 'error'); $('#classLevel').focus(); return; }
  const subject = $('#subject').value;
  if (!subject) { notice('Choose the subject before starting the timer.', 'error'); $('#subject').focus(); return; }
  if (type === 'extra' && note.length < 3) { notice('Add a short note for the extra class first.', 'error'); $('#sessionNote').focus(); return; }
  await startClassAt(type, note, null, classLevel, subject);
}
async function startClassAt(type, note, backdate, classLevel = '', subject = '') {
  const sessionRef = doc(collection(db, 'sessions'));
  const auditRef=doc(collection(db,'auditLogs'));
  try {
    await runTransaction(db, async tx => {
      const activeRef = doc(db, 'activeSessions', state.user.uid); const active = await tx.get(activeRef);
      if (active.exists()) throw new Error('You already have a class timer running. End it before starting another.');
      const data = { teacherId: state.user.uid, teacherName: state.profile.name, sessionId: sessionRef.id, sessionType: type, classLevel, subject, note, startedAt: backdate ? Timestamp.fromDate(backdate) : serverTimestamp() };
      if (backdate) data.backdated = true;
      tx.set(activeRef, data);
      tx.set(auditRef,auditPayload({action:'session.started',entityType:'class session',entityId:sessionRef.id,subjectUid:state.user.uid,summary:`Started ${type==='extra'?'an extra':'a regular'} class${classLevel?` (${classLevel})`:''}${backdate?' using a corrected start time':''}.`,details:{sessionType:type,classLevel,backdated:Boolean(backdate)}}));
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
      { name:'classLevel', label:'Which class?', type:'select', value:'', options:[['','Choose a class'],...classLevels().map(level=>[level,level])] },
     { name:'subject', label:'Which subject?', type:'select', value:'', options:[['','Choose a subject'],...subjectList().map(x=>[x,x])] },
     { name:'note', label:'Class note (needed for extra class)', placeholder:'e.g. Mathematics' },
    { name:'startedAt', label:'Class started at (India time)', type:'datetime-local', value:istInputValue(new Date(Date.now() - dh*3600000)), required:true },
    { name:'endedAt', label:'Class ended at (leave empty if still in class)', type:'datetime-local', value:istInputValue(new Date()) } ], submit:'Save' });
  if (!v) return;
  if (v.type === 'regular' && !v.classLevel) { notice('Choose the class.', 'error'); return; }
  if (!v.subject) { notice('Choose the subject.', 'error'); return; }
  if (v.type === 'extra' && v.note.length < 3) { notice('Add a short note for the extra class.', 'error'); return; }
  const start = parseIst(v.startedAt); const now = Date.now();
  if (!(start.getTime() <= now)) { notice('Start time cannot be in the future.', 'error'); return; }
  if (now - start.getTime() > MAX_BACK_MS - 60000) { notice('You can enter a time up to 2 days back. Ask the admin for older days.', 'error'); return; }
  const end = v.endedAt ? parseIst(v.endedAt) : null;
  if (end && (!(end > start) || end.getTime() > now + 60000)) { notice('End time must be after the start and not in the future.', 'error'); return; }
  const ok = await startClassAt(v.type, v.note, now - start.getTime() < 120000 ? null : start, v.classLevel, v.subject);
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
  const auditRef=doc(collection(db,'auditLogs'));
  try {
    await runTransaction(db, async tx => {
      const active = await tx.get(activeRef); if (!active.exists()) throw new Error('No active class timer was found.');
      const s = active.data(); const sessionRef = doc(db, 'sessions', s.sessionId);
      const data = { id:s.sessionId, teacherId:state.user.uid, teacherName:state.profile.name, sessionType:s.sessionType, classLevel:s.classLevel||'', subject:s.subject||'', note:s.note||'', startedAt:s.startedAt, endedAt:end ? Timestamp.fromDate(end) : serverTimestamp(), submittedAt:serverTimestamp(), status:'pending' };
      if (end || s.backdated) data.timeEdited = true;
      tx.set(sessionRef, data);
      tx.delete(activeRef);
      tx.set(auditRef,auditPayload({action:'session.submitted',entityType:'class session',entityId:s.sessionId,subjectUid:state.user.uid,summary:`Submitted ${s.sessionType==='extra'?'extra':'regular'} class time${s.classLevel?` (${s.classLevel})`:''} for approval.`,details:{sessionType:s.sessionType,classLevel:s.classLevel||'',timeEdited:Boolean(end||s.backdated)}}));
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
  dlg.innerHTML = `<div class="dialog-close"><button type="button" aria-label="Close">×</button></div><div class="eyebrow">MY PROFILE</div><h2>${esc(state.profile.name)}</h2><p class="muted">Choose a clear photo of your face. It shows in the app only.</p><div class="photo-edit"><span id="photoPreview">${avatarHtml(state.profile,'big-avatar')}</span></div><form class="form-stack"><label>Photo<input id="photoFile" type="file" accept="image/*"></label><button class="primary full-width" id="photoSave" type="submit" disabled>Save photo</button>${safePhoto(state.profile)?'<button class="secondary full-width" id="photoRemove" type="button">Remove photo</button>':''}<p id="photoErr" class="error-text" aria-live="polite"></p></form>`;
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
  const v=await formDialog({eyebrow:'SESSION FOLLOW-UP',title:'Request a correction',intro:'Tell the centre admin what needs changing. They will review your request.',fields:[{name:'reason',label:'What needs correcting?',type:'textarea',required:true,placeholder:'Describe the date, time, or other detail'}],submit:'Send correction request'}); if(!v?.reason)return;
  if(state.preview){state.corrections.unshift({id:`demo-${Date.now()}`,teacherId:state.user.uid,sessionId,reason:v.reason,status:'pending',createdAt:new Date()});renderTeacher();notice('Correction request added (demo).','success');return;}
  try { const ref=doc(collection(db,'correctionRequests'));await commitBatch(batch=>{batch.set(ref,{teacherId:state.user.uid,sessionId,reason:v.reason,createdAt:serverTimestamp(),status:'pending'});addAuditToBatch(batch,{action:'correction.requested',entityType:'class session',entityId:sessionId,subjectUid:state.user.uid,summary:'Requested a correction to a class record.',details:{reason:v.reason}});});await loadWorkspace(); notice('Correction request sent.', 'success'); }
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
  const monthPreview = teachers.filter(t => t.active).map(t => ({ teacher:t, values:payrollValues(t,state.month,adjustmentFor(t.uid)) }));
  let content = '';
  if (state.tab === 'Overview' || state.tab === 'Dashboard') {
    const activeTimers = state.live || [];
    content = `<div class="page-head"><div><div class="eyebrow">${esc(dateLabel(new Date(),{weekday:'long',month:'long',day:'numeric'}))} · ${esc(state.settings.centreName||'Your centre')}</div><h1>${isAdmin?'Your centre, at a glance':'Payroll workspace'}</h1><p class="muted">${isAdmin?'A calm overview of classes, approvals and the month ahead.':'Review records and prepare the monthly payroll draft.'}</p></div><button class="quiet-button" data-jumpto="Payroll">${esc(state.month)} payroll →</button></div>
    ${backupBannerHtml(isAdmin)}<div class="metric-grid"><section class="metric-card"><span class="metric-icon purple">◷</span><small>Needs your review</small><strong>${pendingSessions.length}</strong><span>${pendingProfiles.length} account requests</span></section><section class="metric-card"><span class="metric-icon blue">♙</span><small>Active teachers</small><strong>${teachers.filter(t=>t.active).length}</strong><span>${teachers.length} teacher accounts</span></section><section class="metric-card"><span class="metric-icon orange">◉</span><small>Live class timers</small><strong>${activeTimers.length}</strong><span>In progress right now</span></section><section class="metric-card"><span class="metric-icon green">₹</span><small>Approved hours this month</small><strong>${(approvedMonth.reduce((a,s)=>a+sessionMinutesSafe(s),0)/60).toFixed(2)}h</strong><span>Regular and extra classes</span></section></div>
    ${liveHtml(isAdmin)}<div class="overview-grid"><section class="panel"><div class="panel-heading"><div><div class="eyebrow">QUICK ACTIONS</div><h2>What needs attention</h2></div><button class="table-action" data-jumpto="Approvals">See all →</button></div>${pendingSessions.slice(0,5).map(s=>`<div class="list-row">${avatarHtml(userById(s.teacherId)||{name:s.teacherName},'tiny-avatar')}<span class="list-main"><b>${esc(s.teacherName)}</b><small>${s.sessionType==='extra'?'Extra class':'Regular class'}${subjectTag(s)} · ${dateLabel(s.startedAt)} · ${durationLabel(sessionMinutesSafe(s))} (counts as ${durationLabel(paidMinutes(s))})</small></span><button class="outline-button approve-session" data-id="${esc(s.id)}">Review</button></div>`).join('')||'<div class="empty-card">All caught up. No class sessions need review.</div>'}</section><section class="panel"><div class="panel-heading"><div><div class="eyebrow">MONTHLY PAYROLL</div><h2>${esc(state.month)}</h2></div><button class="table-action" data-jumpto="Payroll">Open →</button></div>${monthPreview.slice(0,5).map(x=>`<div class="payroll-mini"><span>${esc(x.teacher.name)}</span><b>${money(x.values.netSalary)}</b></div>`).join('')||'<div class="empty-card">Approve class hours to preview payroll.</div>'}<div class="quiet-total"><span>Estimated net payroll</span><strong>${money(monthPreview.reduce((sum,x)=>sum+x.values.netSalary,0))}</strong></div></section></div>`;
  } else if (state.tab === 'Approvals') {
    content = `<div class="page-head"><div><div class="eyebrow">REVIEW INBOX</div><h1>Approvals</h1><p class="muted">Check each submitted timer before it counts toward the teacher’s pay.</p></div><span class="pill amber">${pendingSessions.length} waiting</span></div><section class="panel table-panel"><div class="panel-heading"><div><h2>Class sessions</h2><p class="muted">Start and end times are recorded by TuitionOS. Submitted entries are locked for teachers.</p></div>${isAdmin?bulkHtml(pendingSessions):''}</div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Date</th><th>Class</th><th>Started</th><th>Ended</th><th>Hours</th><th>Note</th><th></th></tr></thead><tbody>${pendingSessions.map(s=>{const person=userById(s.teacherId);const mins=sessionMinutesSafe(s);return `<tr><td><b>${esc(s.teacherName)}</b></td><td>${dateLabel(s.startedAt,{year:'numeric'})}</td><td><span class="type-pill ${s.sessionType}">${s.sessionType==='extra'?'Extra class':`Regular${s.classLevel?` · ${esc(s.classLevel)}`:''}`}${subjectTag(s)}</span></td><td>${timeLabel(s.startedAt)}</td><td>${timeLabel(s.endedAt)}</td><td><b>${durationLabel(mins)}</b><small class="table-sub">counts as ${durationLabel(paidMinutes(s))}</small>${s.sessionType==='regular'?`<small class="table-sub">Timetable: ${durationLabel(slotMinutes(slotsFor(istDay(s.startedAt),scheduleOf(person))))}</small>`:''}${mins>720?'<small class="table-alert">Over 12 hours</small>':''}${flagHtml(s,person,mins)}</td><td>${esc(s.note||'—')}</td><td>${isAdmin?`<div class="row-actions"><button class="mini-approve approve-session" data-id="${esc(s.id)}">Approve</button><button class="mini-reject reject-session" data-id="${esc(s.id)}">Reject</button></div>`:'Read only'}</td></tr>`}).join('')||'<tr><td colspan="8" class="empty-row">No sessions are waiting for approval.</td></tr>'}</tbody></table></div></section>
    <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">TEACHER FOLLOW-UPS</div><h2>Correction requests</h2></div></div>${state.corrections.filter(c=>c.status==='pending').map(c=>`<div class="list-row"><span class="list-main"><b>${esc(userById(c.teacherId)?.name||'Teacher')}</b><small>Session ${esc(c.sessionId)} · ${esc(c.reason)}</small></span><button class="outline-button resolve-request" data-id="${esc(c.id)}">Mark reviewed</button></div>`).join('')||'<div class="empty-card">No correction requests.</div>'}</section>`;
  } else if (state.tab === 'Team') {
    content = `<div class="page-head"><div><div class="eyebrow">PEOPLE & ACCESS</div><h1>Your team</h1><p class="muted">Approve account requests, set schedules and rates, and keep access current.</p></div><div class="row-actions">${isAdmin?'<button id="addTeacher" class="primary">Add teacher</button>':''}<span class="pill soft">${teachers.filter(t=>t.active).length} active teachers</span></div></div>
    ${isAdmin&&pendingProfiles.length?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">NEW REQUESTS</div><h2>Waiting for approval <span class="count-bubble">${pendingProfiles.length}</span></h2></div></div>${pendingProfiles.map(u=>`<div class="request-row">${avatarHtml(u,'')}<span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)} · requested ${dateLabel(u.createdAt)}${u.phone?` · ${esc(u.phone)}`:' · no phone given'}</small></span>${u.phone?`<a class="outline-button small-button call-link" href="tel:${esc(String(u.phone).replace(/[^\d+]/g,''))}">📞 Call</a>`:''}<select class="request-role" data-id="${esc(u.uid)}"><option value="teacher">Teacher</option><option value="accountant">Accountant</option></select><button class="danger small-button reject-user" data-id="${esc(u.uid)}">Reject</button><button class="primary small-button approve-user" data-id="${esc(u.uid)}">Approve access</button></div>`).join('')}</section>`:''}
    ${isAdmin&&declinedProfiles.length?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">DECLINED</div><h2>Rejected requests <span class="count-bubble">${declinedProfiles.length}</span></h2></div></div>${declinedProfiles.map(u=>`<div class="request-row">${avatarHtml(u,'')}<span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)}${u.phone?` · ${esc(u.phone)}`:''}</small></span>${u.phone?`<a class="outline-button small-button call-link" href="tel:${esc(String(u.phone).replace(/[^\d+]/g,''))}">📞 Call</a>`:''}<button class="secondary small-button reopen-user" data-id="${esc(u.uid)}">Reconsider</button><button class="danger small-button remove-user" data-id="${esc(u.uid)}">Remove</button></div>`).join('')}</section>`:''}
    <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">STAFF DIRECTORY</div><h2>Teacher profiles</h2></div></div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Department</th><th>Usual hours</th><th>Hourly rate</th><th>Usual start</th><th>Phone</th><th>UPI ID</th><th>Access</th></tr></thead><tbody>${teachers.map(t=>`<tr><td><span class="teacher-cell">${avatarHtml(t,'tiny-avatar')}<span><b>${esc(t.name)}</b><small>${esc(t.email)}</small></span></span></td><td>${esc(t.department||'—')}</td><td>${Number(t.defaultHours||3)} h</td><td>${money(t.rate||150)}/h</td><td>${hasTimetable(t)?'':esc(t.shiftStart||'09:00')}${isAdmin?` <button class="table-action set-timetable" data-id="${esc(t.uid)}">${hasTimetable(t)?'Timetable':'Set timetable'}</button>`:''}</td><td>${(()=>{const ph=state.privateTeachers.find(p=>p.uid===t.uid)?.phone||t.phone;return ph?`<a href="tel:${esc(String(ph).replace(/[^\d+]/g,''))}">${esc(ph)}</a>`:'Not added'})()}</td><td>${esc(state.privateTeachers.find(p=>p.uid===t.uid)?.upiId||'Not added')}</td><td><span class="status ${t.active?'approved':'inactive'}">${t.active?'Active':'Disabled'}</span>${isAdmin?` <button class="table-action edit-teacher" data-id="${esc(t.uid)}">Edit</button> <button class="table-action delete-teacher" data-id="${esc(t.uid)}" style="color:var(--red)">Delete</button>`:''}</td></tr>`).join('')||'<tr><td colspan="8" class="empty-row">No teacher accounts have been approved yet.</td></tr>'}</tbody></table></div></section>
    ${staff.some(u=>u.role==='accountant')?`<section class="panel"><div class="panel-heading"><div><div class="eyebrow">PAYROLL ACCESS</div><h2>Accountants</h2></div></div>${staff.filter(u=>u.role==='accountant').map(u=>`<div class="list-row"><span class="list-main"><b>${esc(u.name)}</b><small>${esc(u.email)}</small></span><span class="status ${u.active?'approved':'inactive'}">${u.active?'Active':'Disabled'}</span></div>`).join('')}</section>`:''}`;
  } else if (state.tab === 'History') content = renderHistory();
  else if (state.tab === 'About & Terms') content = renderAboutTerms();
  else if (state.tab === 'Payroll') content = renderPayroll(teachers, isAdmin)+featureReceipts();
  else if (state.tab === 'Timetable') content = featureTimetable();
  else if (state.tab === 'Attendance') content = featureAttendance();
  else if (state.tab === 'Teacher summaries') content = featureInsights();
  else if (state.tab === 'Settings') content = renderSettings(isAdmin);
  else if (state.tab === 'My payslips') content = renderTeacherPayslips();
  if (state.tab === 'Overview' && isAdmin) content += featureReview();
  if (state.tab === 'Overview') content += todayHtml() + noticeBoardHtml(isAdmin) + substituteHtml(isAdmin) + advanceHtml(isAdmin) + monthlyHtml() + leaveHtml(isAdmin) + holidayHtml(isAdmin);
  shell(content, state.tab);
  bindAdminActions(isAdmin);
  bindExtras();
  if(state.preview)bindDemoControls();
}
function userById(uid) { return (state.users||[]).find(u=>u.uid===uid); }

// ----- Today's classes, notices, substitutes, advances, monthly summary -----
const advanceFor = (uid, month) => (state.advances||[]).filter(a=>a.teacherId===uid&&a.month===month).reduce((sum,a)=>sum+Number(a.amount||0),0);
const activeTeachersList = () => (state.users||[]).filter(u=>u.active&&u.role==='teacher');
const panelHtml = (eyebrow, title, button, rows, empty) => `<section class="panel"><div class="panel-heading"><div><div class="eyebrow">${eyebrow}</div><h2>${title}</h2></div>${button}</div>${rows||`<div class="empty-card">${empty}</div>`}</section>`;
function todayHtml() {
  const today = todayInIndia(), now = new Date(), midnight = new Date(`${today}T00:00:00+05:30`).getTime();
  const holiday = (state.settings.holidays||[]).find(h=>h.date===today);
  const rows = holiday ? '' : activeTeachersList().map(t => {
    const slots = slotsFor(today, scheduleOf(t));
    const live = (state.live||[]).find(l=>l.teacherId===t.uid);
    if (!slots.length && !live) return '';
    const done = state.sessions.filter(s=>s.teacherId===t.uid&&istDay(s.startedAt)===today);
    const minute = (now.getTime()-midnight)/60000;
    const away = state.leaves.some(l=>l.teacherId===t.uid&&l.status==='approved'&&l.from<=today&&l.to>=today);
    const missed = slots.some(([a,b]) => minute > a+10 && !done.some(s=>getTime(s.startedAt).getTime() < midnight+b*60000 && getTime(s.endedAt).getTime() > midnight+a*60000));
    const [label,tone] = live ? ['In class','approved'] : away ? ['On leave','pending'] : missed ? ['Not started','rejected'] : done.length ? ['Done','approved'] : ['Later today','draft'];
    return `<div class="list-row"><span class="list-main"><b>${esc(t.name)}</b><small>${slots.map(([a,b])=>`${clock(a)}-${clock(b)}`).join(', ')||'Not in timetable'}</small></span><span class="status ${tone}">${label}</span></div>`;
  }).join('');
  return panelHtml('TODAY', "Today's classes", '', rows, holiday ? `Holiday today: ${esc(holiday.name)}` : 'No classes in the timetable today.');
}
function noticeBoardHtml(isAdmin) {
  const rows = (state.settings.notices||[]).map(n=>`<div class="list-row"><span class="list-main"><b data-noi18n>${esc(n.text)}</b><small>${esc(dmy(n.date))}</small></span>${isAdmin?`<button class="table-action remove-notice" data-id="${esc(n.id)}">Remove</button>`:''}</div>`).join('');
  if (!rows && !isAdmin) return '';
  return panelHtml('FROM THE CENTRE', 'Notices', isAdmin?'<button class="outline-button" id="addNotice">Post a notice</button>':'', rows, 'No notices.');
}
function substituteHtml(isAdmin) {
  const teacher = state.profile.role === 'teacher';
  const rows = (state.settings.substitutes||[]).filter(x=>x.date>=todayInIndia()&&(!teacher||x.subId===state.user.uid||x.absentId===state.user.uid)).map(x=>`<div class="list-row"><span class="list-main"><b>${esc(x.subName)} covers for ${esc(x.absentName)}</b><small>${esc(dmy(x.date))} · ${esc(x.time)}${x.note?` · <span data-noi18n>${esc(x.note)}</span>`:''}</small></span>${isAdmin?`<button class="table-action remove-substitute" data-id="${esc(x.id)}">Remove</button>`:''}</div>`).join('');
  if (!rows && teacher) return '';
  return panelHtml('COVER', 'Substitute classes', isAdmin?'<button class="outline-button" id="addSubstitute">Add substitute</button>':'', rows, 'No substitute classes planned.');
}
function advanceHtml(isAdmin) {
  const teacher = state.profile.role === 'teacher';
  const rows = [...(state.advances||[])].sort((a,b)=>String(b.date).localeCompare(a.date)).slice(0,10).map(a=>`<div class="list-row"><span class="list-main"><b>${teacher?esc(dmy(a.date)):esc(a.teacherName)}</b><small>${teacher?'':`${esc(dmy(a.date))} · `}Deducted from ${esc(a.month)} salary${a.note?` · <span data-noi18n>${esc(a.note)}</span>`:''}</small></span><strong>${money(a.amount)}</strong>${isAdmin?`<button class="table-action remove-advance" data-id="${esc(a.id)}">Remove</button>`:''}</div>`).join('');
  if (!rows && teacher) return '';
  return panelHtml('MONEY GIVEN EARLY', 'Salary advances', isAdmin?'<button class="outline-button" id="addAdvance">Record advance</button>':'', rows, 'No advances recorded.');
}
function monthlyHtml() {
  const [year, month] = currentMonth().split('-').map(Number);
  const months = Array.from({length:6},(_,i)=>new Date(Date.UTC(year, month-1-i, 1)).toISOString().slice(0,7));
  const hours = m => state.sessions.filter(s=>s.status==='approved'&&istMonth(s.startedAt)===m).reduce((a,s)=>a+paidMinutes(s),0)/60;
  const rows = months.map((m,i) => {
    const h = hours(m), paid = state.payroll.filter(p=>p.month===m&&p.status==='approved');
    if (!h && !paid.length && i) return '';
    const before = months[i+1] ? hours(months[i+1]) : 0, change = before ? `${h>=before?'+':''}${(h-before).toFixed(1)} h` : '—';
    return `<tr><td>${esc(m)}</td><td>${h.toFixed(2)} h</td><td>${change}</td><td>${paid.length?money(paid.reduce((a,p)=>a+Number(p.netSalary||0),0)):'Not approved yet'}</td></tr>`;
  }).join('');
  return `<section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">LAST 6 MONTHS</div><h2>Monthly summary</h2></div></div><div class="table-wrap"><table><thead><tr><th>Month</th><th>Approved hours</th><th>Change in hours</th><th>Net salary</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
async function saveCentreList(key, list, summary) {
  if (state.preview) { state.settings[key] = list; renderAdmin(); return; }
  try {
    await auditedSet('settings','centre',{ [key]:list },{action:'centre.settings_updated',entityType:'centre settings',entityId:'centre',summary});
    await loadWorkspace(); notice('Saved.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}
async function addNotice() {
  const v = await formDialog({ eyebrow:'FROM THE CENTRE', title:'Post a notice', intro:'All teachers will see this.', fields:[{ name:'text', label:'Message', type:'textarea', required:true, maxlength:300, placeholder:'e.g. Meeting on Saturday at 5 PM' }], submit:'Post' });
  if (!v?.text) return;
  await saveCentreList('notices',[{ id:String(Date.now()), text:v.text, date:todayInIndia() }, ...(state.settings.notices||[])].slice(0,10),'Posted a centre notice.');
}
async function addSubstitute() {
  const teachers = activeTeachersList();
  if (teachers.length < 2) { notice('You need two active teachers to add a substitute.','error'); return; }
  const options = [['','Choose a teacher'], ...teachers.map(t=>[t.uid,t.name])];
  const v = await formDialog({ eyebrow:'COVER', title:'Add substitute class', fields:[
    { name:'date', label:'Date', type:'date', value:todayInIndia(), required:true },
    { name:'absentId', label:'Who is away?', type:'select', value:'', options },
    { name:'subId', label:'Who will take the class?', type:'select', value:'', options },
    { name:'time', label:'Class time (24-hour)', required:true, placeholder:'16:00-17:00' },
    { name:'note', label:'Class and subject', placeholder:'e.g. 8th class, Science' } ], submit:'Add' });
  if (!v) return;
  if (!v.absentId || !v.subId || v.absentId === v.subId) { notice('Choose two different teachers.','error'); return; }
  if (v.date < todayInIndia() || !parseSlots(v.time)?.length) { notice('Choose today or a later date, and write the time like 16:00-17:00.','error'); return; }
  if (state.leaves.some(l=>l.teacherId===v.subId&&l.status==='approved'&&l.from<=v.date&&l.to>=v.date)) { notice('That teacher is on leave on this date.','error'); return; }
  const list = [...(state.settings.substitutes||[]).filter(x=>x.date>=todayInIndia()), { id:String(Date.now()), date:v.date, time:v.time, note:v.note.slice(0,80), absentId:v.absentId, absentName:userById(v.absentId).name, subId:v.subId, subName:userById(v.subId).name }];
  await saveCentreList('substitutes', list.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time)),'Added a substitute class.');
}
const monthLocked = (uid, month) => state.payroll.some(p=>p.teacherId===uid&&p.month===month&&p.status==='approved');
async function addAdvance() {
  const v = await formDialog({ eyebrow:'MONEY GIVEN EARLY', title:'Record a salary advance', intro:'It is taken out of the salary for the month you choose.', fields:[
    { name:'teacherId', label:'Teacher', type:'select', value:'', options:[['','Choose a teacher'], ...activeTeachersList().map(t=>[t.uid,t.name])] },
    { name:'amount', label:'Amount (₹)', type:'number', value:'', min:1, step:1, required:true },
    { name:'date', label:'Date given', type:'date', value:todayInIndia(), required:true },
    { name:'month', label:'Deduct from salary of', type:'month', value:currentMonth(), required:true },
    { name:'note', label:'Note (optional)' } ], submit:'Save' });
  if (!v) return;
  const teacher = userById(v.teacherId), amount = Math.round(v.amount);
  if (!teacher || !(amount > 0) || !/^\d{4}-\d{2}$/.test(v.month)) { notice('Choose the teacher, amount and month.','error'); return; }
  if (monthLocked(teacher.uid, v.month)) { notice('That month’s salary is already approved. Choose a later month.','error'); return; }
  const row = { teacherId:teacher.uid, teacherName:teacher.name, amount, date:v.date, month:v.month, note:v.note.slice(0,100) };
  if (state.preview) { state.advances.push({ id:`demo-${Date.now()}`, ...row }); renderAdmin(); return; }
  try {
    const ref = doc(collection(db,'advances'));
    await commitBatch(batch=>{ batch.set(ref,{ ...row, createdBy:state.user.uid, createdAt:serverTimestamp() }); addAuditToBatch(batch,{action:'advance.added',entityType:'salary advance',entityId:ref.id,subjectUid:teacher.uid,subjectName:teacher.name,summary:`Recorded an advance of ${money(amount)} to deduct from ${v.month}.`}); });
    await loadWorkspace(); notice('Advance recorded.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}
async function removeAdvance(id) {
  const a = state.advances.find(x=>x.id===id); if (!a) return;
  if (monthLocked(a.teacherId, a.month)) { notice('This advance is already part of an approved salary, so it stays.','error'); return; }
  if (!confirm('Remove this advance?')) return;
  if (state.preview) { state.advances = state.advances.filter(x=>x.id!==id); renderAdmin(); return; }
  try {
    await commitBatch(batch=>{ batch.delete(doc(db,'advances',id)); addAuditToBatch(batch,{action:'advance.removed',entityType:'salary advance',entityId:id,subjectUid:a.teacherId,subjectName:a.teacherName,summary:`Removed an advance of ${money(a.amount)}.`}); });
    await loadWorkspace(); notice('Advance removed.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}

// ----- Timetable, running pay, leave, holidays, WhatsApp -----
const scheduleOf = t => ({ timetable:t?.timetable, shiftStart:t?.shiftStart||'09:00', scheduledHours:t?.defaultHours||3, workDays:t?.workDays||[1,2,3,4,5,6] });
const hasTimetable = t => Object.values(t?.timetable||{}).some(v=>String(v||'').trim());
const clock = m => `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
function ranTooLong(live, teacher) {
  const start = getTime(live.startedAt); if (!start) return false;
  const day = istDay(start), midnight = new Date(`${day}T00:00:00+05:30`).getTime();
  // Warn 15 minutes after the class should have ended; otherwise after the usual hours.
  const slot = live.sessionType === 'regular' && slotsFor(day, scheduleOf(teacher)).find(([a,b]) => start.getTime() < midnight + b*60000 && start.getTime() >= midnight + (a-60)*60000);
  return Date.now() > (slot ? midnight + (slot[1]+15)*60000 : start.getTime() + (Number(teacher?.defaultHours||3)*60+30)*60000);
}
function runningPayHtml(profile) {
  const month = currentMonth(), v = payrollValues({ ...profile, uid:state.user.uid }, month, {});
  const waiting = state.sessions.filter(s=>s.status==='pending'&&istMonth(s.startedAt)===month).reduce((a,s)=>a+paidMinutes(s),0);
  return `<section class="panel"><div class="eyebrow">YOUR PAY SO FAR THIS MONTH</div><div class="stats-row"><div><strong>${money(v.basicSalary+v.extraClassEarnings)}</strong><small>from approved classes</small></div><div><strong>${v.totalHours.toFixed(2)} h</strong><small>approved</small></div><div><strong>${(waiting/60).toFixed(2)} h</strong><small>waiting review</small></div></div><p class="tiny muted">An estimate. Incentives and deductions are added by the admin.</p></section>`;
}
async function loadLeaves(ref) {
  try { return (await getDocs(ref)).docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(b.from).localeCompare(a.from)); }
  catch (error) { console.warn('Leave requests could not be loaded', error); return []; }
}
const offToday = uid => (state.settings.holidays||[]).some(h=>h.date===todayInIndia()) || state.leaves.some(l=>l.teacherId===uid&&l.status==='approved'&&l.from<=todayInIndia()&&l.to>=todayInIndia());
const leaveStatus = { pending:'Waiting review', approved:'Approved', declined:'Declined' };
const leaveDates = l => l.from === l.to ? dmy(l.from) : `${dmy(l.from)} – ${dmy(l.to)}`;
function leaveHtml(isAdmin) {
  const teacher = state.profile.role === 'teacher';
  const rows = state.leaves.filter(l=>teacher || l.status==='pending' || l.to>=todayInIndia()).slice(0,10).map(l=>`<div class="list-row"><span class="list-main"><b>${teacher?esc(leaveDates(l)):esc(l.teacherName)}</b><small>${teacher?'':`${esc(leaveDates(l))} · `}<span data-noi18n>${esc(l.reason)}</span>${l.reviewNote?` · Admin: ${esc(l.reviewNote)}`:''}</small></span>${isAdmin&&l.status==='pending'?`<button class="mini-approve leave-review" data-id="${esc(l.id)}" data-status="approved">Approve</button><button class="mini-reject leave-review" data-id="${esc(l.id)}" data-status="declined">Decline</button>`:`<span class="status ${l.status==='declined'?'rejected':esc(l.status)}">${leaveStatus[l.status]||esc(l.status)}</span>`}</div>`).join('');
  return `<section class="panel"><div class="panel-heading"><div><div class="eyebrow">TIME OFF</div><h2>Leave requests</h2></div>${teacher?'<button class="outline-button" id="askLeave">Ask for leave</button>':''}</div>${rows||'<div class="empty-card">No leave requests.</div>'}</section>`;
}
function holidayHtml(isAdmin) {
  const rows = (state.settings.holidays||[]).filter(h=>h.date>=todayInIndia()).map(h=>`<div class="list-row"><span class="list-main"><b data-noi18n>${esc(h.name)}</b><small>${esc(dmy(h.date))}</small></span>${isAdmin?`<button class="table-action remove-holiday" data-date="${esc(h.date)}">Remove</button>`:''}</div>`).join('');
  return `<section class="panel"><div class="panel-heading"><div><div class="eyebrow">CENTRE CALENDAR</div><h2>Holidays</h2></div>${isAdmin?'<button class="outline-button" id="addHoliday">Add holiday</button>':''}</div>${rows||'<div class="empty-card">No upcoming holidays.</div>'}</section>`;
}
function whatsappHtml(payroll, teacher) {
  let phone = String(state.privateTeachers.find(x=>x.uid===payroll.teacherId)?.phone || teacher?.phone || '').replace(/\D/g,'').replace(/^0+/,'');
  if (phone.length === 10) phone = `91${phone}`;
  if (phone.length < 11) return '<small class="muted">No phone number</small>';
  const text = `Hello ${payroll.teacherName}, your salary slip for ${payroll.month} is ready. Net salary: ${money(payroll.netSalary)}. Open the app and go to My payslips to see it.`;
  return `<a class="outline-button small-button call-link" target="_blank" rel="noopener" href="https://wa.me/${phone}?text=${encodeURIComponent(text)}">WhatsApp</a>`;
}
function bindExtras() {
  if ($('#addNotice')) $('#addNotice').onclick = addNotice;
  if ($('#addSubstitute')) $('#addSubstitute').onclick = addSubstitute;
  if ($('#addAdvance')) $('#addAdvance').onclick = addAdvance;
  $$('.remove-notice').forEach(b=>b.onclick=()=>{ if (confirm('Remove this notice?')) saveCentreList('notices',(state.settings.notices||[]).filter(n=>n.id!==b.dataset.id),'Removed a centre notice.'); });
  $$('.remove-substitute').forEach(b=>b.onclick=()=>{ if (confirm('Remove this substitute class?')) saveCentreList('substitutes',(state.settings.substitutes||[]).filter(n=>n.id!==b.dataset.id),'Removed a substitute class.'); });
  $$('.remove-advance').forEach(b=>b.onclick=()=>removeAdvance(b.dataset.id));
  if ($('#askLeave')) $('#askLeave').onclick = askLeave;
  if ($('#addHoliday')) $('#addHoliday').onclick = addHoliday;
  $$('.remove-holiday').forEach(b=>b.onclick=()=>{ if (confirm('Remove this holiday?')) saveHolidays((state.settings.holidays||[]).filter(h=>h.date!==b.dataset.date)); });
  $$('.leave-review').forEach(b=>b.onclick=()=>reviewLeave(b.dataset.id,b.dataset.status));
  $$('.set-timetable').forEach(b=>b.onclick=()=>editTimetable(b.dataset.id));
}
async function askLeave() {
  const v = await formDialog({ eyebrow:'TIME OFF', title:'Ask for leave', fields:[
    { name:'from', label:'First day', type:'date', value:todayInIndia(), required:true },
    { name:'to', label:'Last day', type:'date', value:todayInIndia(), required:true },
    { name:'reason', label:'Reason', type:'textarea', required:true, maxlength:200 } ], submit:'Send request' });
  if (!v) return;
  if (v.to < v.from) { notice('The last day cannot be before the first day.', 'error'); return; }
  if (v.reason.length < 3) { notice('Write a short reason.', 'error'); return; }
  const row = { teacherId:state.user.uid, teacherName:state.profile.name, from:v.from, to:v.to, reason:v.reason, status:'pending' };
  if (state.preview) { state.leaves.unshift({ id:`demo-${Date.now()}`, ...row }); renderTeacher(); notice('Leave request sent (demo).','success'); return; }
  try {
    const ref = doc(collection(db,'leaveRequests'));
    await commitBatch(batch=>{ batch.set(ref,{ ...row, createdAt:serverTimestamp() }); addAuditToBatch(batch,{action:'leave.requested',entityType:'leave request',entityId:ref.id,subjectUid:state.user.uid,summary:`Asked for leave from ${v.from} to ${v.to}.`}); });
    await loadWorkspace(); notice('Leave request sent.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}
async function reviewLeave(id, status) {
  const leave = state.leaves.find(l=>l.id===id); if (!leave) return;
  const v = await formDialog({ eyebrow:'LEAVE REQUEST', title:leave.teacherName, intro:`${leaveDates(leave)}. ${leave.reason}`, fields:[{ name:'reviewNote', label:'Note for the teacher (optional)', type:'textarea', maxlength:200 }], submit:status==='approved'?'Approve leave':'Decline leave' });
  if (!v) return;
  if (state.preview) { Object.assign(leave,{ status, reviewNote:v.reviewNote }); renderAdmin(); return; }
  try {
    await auditedUpdate('leaveRequests',id,{ status, reviewNote:v.reviewNote, reviewedAt:serverTimestamp(), reviewedBy:state.user.uid },{action:'leave.reviewed',entityType:'leave request',entityId:id,subjectUid:leave.teacherId,subjectName:leave.teacherName,summary:`${status==='approved'?'Approved':'Declined'} leave from ${leave.from} to ${leave.to}.`});
    await loadWorkspace(); notice('Saved.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}
async function saveHolidays(holidays) {
  if (state.preview) { state.settings.holidays = holidays; renderAdmin(); return; }
  try {
    await auditedSet('settings','centre',{ holidays },{action:'centre.settings_updated',entityType:'centre settings',entityId:'centre',summary:'Updated the holiday list.'});
    await loadWorkspace(); notice('Holiday list saved.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}
async function addHoliday() {
  const v = await formDialog({ eyebrow:'CENTRE CALENDAR', title:'Add holiday', fields:[{ name:'date', label:'Date', type:'date', value:todayInIndia(), required:true },{ name:'name', label:'Name of holiday', required:true, placeholder:'e.g. Republic Day' }], submit:'Add holiday' });
  if (!v?.name) return;
  await saveHolidays([...(state.settings.holidays||[]).filter(h=>h.date!==v.date&&h.date>=`${todayInIndia().slice(0,4)}-01-01`), { date:v.date, name:v.name.slice(0,60) }].sort((a,b)=>a.date.localeCompare(b.date)));
}
async function editTimetable(uid) {
  const t = userById(uid); if (!t) return;
  const v = await formDialog({ eyebrow:'WEEKLY TIMETABLE', title:t.name, intro:'Use 24-hour time, like 16:00-19:00. For two classes in a day write 09:00-11:00, 16:00-18:00. Leave a day empty if there is no class.', fields:DAY_NAMES.map((d,i)=>({ name:`d${i+1}`, label:d, value:t.timetable?.[i+1]||'', placeholder:'16:00-19:00' })), submit:'Save timetable' });
  if (!v) return;
  const timetable = {};
  for (let i=1;i<=7;i++) {
    if (parseSlots(v[`d${i}`]) === null) { notice(`Check the time for ${DAY_NAMES[i-1]}. Write it like 16:00-19:00.`,'error'); return; }
    timetable[i] = v[`d${i}`];
  }
  if (state.preview) { t.timetable = timetable; renderAdmin(); return; }
  try {
    await auditedUpdate('users',uid,{ timetable, updatedAt:serverTimestamp(), updatedBy:state.user.uid },{action:'teacher.timetable_updated',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:t.name,summary:'Updated the weekly timetable.'});
    await loadWorkspace(); notice('Timetable saved.','success');
  } catch (e) { notice(friendlyError(e),'error'); }
}

function adjustmentFor(uid) {
  const row = state.payroll.find(p => p.month === state.month && p.teacherId === uid);
  return row ? { incentive:row.incentive||0, otherEarnings:row.otherEarnings||0, leaveWithoutPay:row.leaveWithoutPay||0, otherDeductions:row.otherDeductions||0 } : {};
}
function payrollValues(teacher, month=state.month, adjustments={}) {
  return calculatePayroll({advance:advanceFor(teacher.uid,month),sessions:state.sessions,teacherId:teacher.uid,timetable:teacher.timetable,rate:teacher.rate||150,rateHistory:state.teacherRates.filter(r=>r.teacherId===teacher.uid),scheduledHours:teacher.defaultHours||3,shiftStart:teacher.shiftStart||'09:00',workDays:teacher.workDays||[1,2,3,4,5,6],month,...adjustments});
}
function payrollRateSummary(value) {
  return (value.rateBreakdown||[]).map(r=>`${money(r.rate)}/h from ${esc(r.effectiveFrom)}`).join(' · ') || 'No approved class time';
}
function renderPayroll(teachers, isAdmin) {
  const activeTeachers = teachers.filter(t=>t.active);
  const rows = activeTeachers.map(t=>{
    const values=payrollValues(t,state.month,adjustmentFor(t.uid));
    const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
    return `<tr><td><span class="teacher-cell">${avatarHtml(t,'tiny-avatar')}<span><b>${esc(t.name)}</b><small>${esc(t.employeeId||t.department||'Teacher')}</small></span></span></td><td>${values.regularHours.toFixed(2)} h<small class="table-sub">of ${values.scheduledHours.toFixed(2)} scheduled${values.lateStartHours?` · ${values.lateStartHours.toFixed(2)} late start`:''}${values.earlyFinishHours?` · ${values.earlyFinishHours.toFixed(2)} early finish`:''}${values.lateEarlyShortfallHours?` · ${values.lateEarlyShortfallHours.toFixed(2)} h short`:''}${values.overScheduleHours?` · ${values.overScheduleHours.toFixed(2)} h outside schedule excluded`:''}</small></td><td>${values.extraHours.toFixed(2)} h</td><td>${money(values.basicSalary+values.extraClassEarnings)}<small class="table-sub">${esc(payrollRateSummary(values))}</small></td><td>${money(values.netSalary)}</td><td><span class="status ${esc(saved?.status||'draft')}">${statusLabel(saved?.status||'draft')}</span></td><td><div class="row-actions"><button class="table-action slip-button" data-id="${esc(t.uid)}">Payslip</button>${isAdmin&&saved?.status==='approved'?`<button class="table-action upi-button" data-id="${esc(t.uid)}">Pay UPI</button>`:''}</div></td></tr>`;
  }).join('');
  const editableRows = activeTeachers.map(t=>{
    const v=payrollValues(t,state.month,adjustmentFor(t.uid));
    const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
    const disabled=!isAdmin||saved?.status==='approved';
    return `<div class="adjust-card" data-teacher="${esc(t.uid)}"><div class="adjust-head"><span><b>${esc(t.name)}</b><small>${v.regularHours.toFixed(2)} of ${v.scheduledHours.toFixed(2)} scheduled regular h · ${v.extraHours.toFixed(2)} approved extra h${v.lateStartHours?` · ${v.lateStartHours.toFixed(2)} late start`:''}${v.earlyFinishHours?` · ${v.earlyFinishHours.toFixed(2)} early finish`:''}${v.lateEarlyShortfallHours?` · ${v.lateEarlyShortfallHours.toFixed(2)} h short`:''}${v.overScheduleHours?` · ${v.overScheduleHours.toFixed(2)} h outside schedule excluded`:''}</small></span><strong>${money(v.netSalary)}</strong></div><div class="adjust-grid"><label>Performance incentive<input data-adjust="incentive" type="number" min="0" step="1" value="${v.incentive}" ${disabled?'disabled':''}></label><label>Other earnings<input data-adjust="otherEarnings" type="number" min="0" step="1" value="${v.otherEarnings}" ${disabled?'disabled':''}></label><label>Leave without pay<input data-adjust="leaveWithoutPay" type="number" min="0" step="1" value="${v.leaveWithoutPay}" ${disabled?'disabled':''}></label><label>Other deductions<input data-adjust="otherDeductions" type="number" min="0" step="1" value="${v.otherDeductions}" ${disabled?'disabled':''}></label></div><div class="adjust-foot"><span class="muted">Regular ${money(v.basicSalary)} + extra ${money(v.extraClassEarnings)} · ${esc(payrollRateSummary(v))} · Net ${rupeesInWords(v.netSalary)}</span>${isAdmin&&saved?.status==='approved'?`<button class="outline-button slip-button" data-id="${esc(t.uid)}">View slip</button>`:''}</div></div>`;
  }).join('');
  const pending = state.sessions.filter(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month).length;
  const approved = state.sessions.filter(s=>s.status==='approved'&&istMonth(s.startedAt)===state.month).length;
  return `<div class="page-head"><div class="payroll-heading"><span class="section-icon green payroll-brand" aria-hidden="true">₹</span><div><div class="eyebrow">PAYROLL STUDIO</div><h1>Monthly payroll</h1><p class="muted">Only approved class time is counted. Extra classes are shown separately.</p></div></div><label class="month-picker">Pay month<input id="payMonth" type="month" value="${esc(state.month)}"></label></div>
  <div class="payroll-status-bar"><span><i class="status-dot"></i>${approved} approved sessions</span><span><i class="status-dot amber-dot"></i>${pending} waiting for review</span><span>Rates apply by effective date · INR</span></div>
  ${pending?`<div class="reminder amber-reminder"><span>!</span><div><b>${pending} submitted session${pending===1?'':'s'} still need review</b><p>Review them before finalising this month’s salary.</p></div><button class="table-action" data-jumpto="Approvals">Review now →</button></div>`:''}
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">SUMMARY</div><h2>${esc(payPeriod(state.month))}</h2></div><div class="row-actions"><button id="exportExcel" class="secondary">↓ Download monthly backup</button><button id="preparePayroll" class="primary" ${pending?'disabled title="Review pending sessions first"':''}>${state.payroll.some(p=>p.month===state.month&&p.status==='approved')?'Refresh drafts':'Save payroll drafts'}</button>${isAdmin?`<button id="approvePayroll" class="primary" ${pending?'disabled':''}>Review & approve</button>`:''}</div></div><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Regular</th><th>Extra classes</th><th>Gross earnings</th><th>Net salary</th><th>Status</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="7" class="empty-row">Approve teacher accounts to prepare payroll.</td></tr>'}</tbody></table></div><div class="table-note">Regular pay is based on approved time inside the teacher’s usual workday; late starts and early finishes reduce the counted time. Time outside the usual window is shown and excluded from regular pay. Approved extra classes are listed separately. Scheduled time is compared on days with a recorded regular class; missing days are not automatically treated as unpaid leave. Each class uses the rate effective on its date, and admin approval locks the month’s figures.</div></section>
  <section class="panel"><div class="panel-heading"><div><div class="eyebrow">REVIEW & ADJUST</div><h2>Salary details</h2><p class="muted">Add incentives or deductions from the payslip before approval.</p></div></div><div class="adjust-list">${editableRows||'<div class="empty-card">No active teachers yet.</div>'}</div></section>
  <section class="panel table-panel"><div class="panel-heading"><div><div class="eyebrow">PAYMENT TRACKER</div><h2>Approved salaries</h2></div></div>${state.payroll.filter(p=>p.month===state.month&&p.status==='approved').map(p=>{const t=userById(p.teacherId)||teachers.find(x=>x.uid===p.teacherId);const vpa=state.privateTeachers.find(x=>x.uid===p.teacherId)?.upiId||'';return `<div class="list-row"><span class="list-main"><b>${esc(t?.name||p.teacherName)}</b><small>${esc(vpa||'Add a teacher UPI ID in Team settings')}</small></span><strong>${money(p.netSalary)}</strong>${isAdmin?whatsappHtml(p,t):''}${p.paid?`<span class="status paid">Paid</span><small>${esc(p.utr||'')}</small>`:`${isAdmin?`<button class="outline-button upi-button" data-id="${esc(p.teacherId)}">Pay by UPI</button><button class="table-action mark-paid" data-id="${esc(p.teacherId)}">Mark paid</button>`:'<span class="status approved">Approved</span>'}`}</div>`}).join('')||'<div class="empty-card">Approve the salary month to start payment tracking.</div>'}</section>`;
}
function renderSettings(isAdmin) {
  return `<div class="page-head"><div><div class="eyebrow">CENTRE PREFERENCES</div><h1>Settings</h1><p class="muted">Centre details, class names and payroll backup.</p></div></div><div class="settings-grid"><section class="panel"><div class="eyebrow">CENTRE</div><h2>Centre details</h2><form id="centreForm" class="form-stack"><label>Centre name<input name="centreName" value="${esc(state.settings.centreName||CENTRE_DEFAULT.name)}"></label><label>Address on salary slips<input name="centreAddress" value="${esc(state.settings.centreAddress??CENTRE_DEFAULT.address)}"></label><label>Phone on slips<input name="centrePhone" value="${esc(state.settings.centrePhone??CENTRE_DEFAULT.phone)}"></label><label>Email on slips<input name="centreEmail" type="email" value="${esc(state.settings.centreEmail??CENTRE_DEFAULT.email)}"></label><label>Default hourly rate<input name="defaultRate" type="number" min="1" value="${Number(state.settings.defaultRate||150)}"></label><label>Class names<textarea name="classLevels" rows="7" maxlength="1000" placeholder="One class name per line">${esc(classLevels().join('\n'))}</textarea><small class="field-hint">Teachers will see these in the regular class dropdown.</small></label><label>Subject names<textarea name="subjects" rows="7" maxlength="1000" placeholder="One subject per line">${esc(subjectList().join('\n'))}</textarea><small class="field-hint">Teachers will see these in the subject dropdown.</small></label><button class="primary" ${isAdmin?'':'disabled'}>Save settings</button></form></section><section class="panel"><div class="eyebrow">ACCESS</div><h2>Admin login</h2><p class="muted">Admin email: ${esc(state.profile.email)}. Change it through Firebase account security so the new address is verified.</p><p class="small">Only this admin role can approve teacher access, class hours, salaries and UPI payments.</p></section><section class="panel"><div class="eyebrow">SAFETY COPY</div><h2>Monthly backup</h2><p class="muted">${state.settings.lastBackupAt?`Last downloaded ${dateLabel(state.settings.lastBackupAt,{year:'numeric'})}.`:'No backup downloaded yet.'} Save a copy of payroll and session records to your device each month.</p><button id="settingsExport" class="secondary">Download this month’s backup</button></section></div><div class="build-foot">Currency: Indian rupees · Time zone: India Standard Time · Version 1.0</div>`;
}
function renderTeacherPayslips() {
  const rows = state.payroll.filter(p=>p.status==='approved').map(p=>`<div class="list-row"><span class="list-main"><b>${esc(p.month)}</b><small>${money(p.netSalary)} net salary${p.approvalNote?` · Admin: ${esc(p.approvalNote)}`:''}</small></span><button class="outline-button teacher-slip" data-id="${esc(p.id)}">View payslip</button></div>`).join('');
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
  $$('.resolve-request').forEach(b=>b.onclick=async()=>{const req=state.corrections.find(c=>c.id===b.dataset.id);try{await auditedUpdate('correctionRequests',b.dataset.id,{status:'reviewed',reviewedAt:serverTimestamp(),reviewedBy:state.user.uid},{action:'correction.reviewed',entityType:'correction request',entityId:b.dataset.id,subjectUid:req?.teacherId,subjectName:userById(req?.teacherId)?.name,summary:'Admin reviewed a teacher correction request.',details:{sessionId:req?.sessionId}});await loadWorkspace();}catch(e){notice(friendlyError(e),'error')}});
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
    await getDocs(query(collection(db, 'advances'), where('teacherId', '==', uid))).then(r => Promise.all(r.docs.map(d => deleteDoc(d.ref)))).catch(() => {});
    await getDocs(query(collection(db, 'leaveRequests'), where('teacherId', '==', uid))).then(r => Promise.all(r.docs.map(d => deleteDoc(d.ref)))).catch(() => {});
    await deleteDoc(doc(db, 'users', uid));
    await loadWorkspace(); notice(`${t.name} deleted. Their login still exists in Firebase Authentication. Delete it there if you want it gone.`, 'success');
  } catch (e) { notice(friendlyError(e), 'error'); }
}
async function rejectProfile(uid) {
  const user = userById(uid); if (!user) return;
  if (!confirm(`Reject ${user.name}'s request?\n\nThey will see that the request was declined. You can reconsider it later.`)) return;
  try { await auditedUpdate('users',uid,{ role:'rejected', active:false, rejectedAt:serverTimestamp(), rejectedBy:state.user.uid },{action:'teacher.access_rejected',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:user.name,summary:'Admin declined the centre access request.'}); await loadWorkspace(); notice('Request rejected.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function reopenProfile(uid) {
  const user=userById(uid);
  try { await auditedUpdate('users',uid,{ role:'pending', active:false },{action:'teacher.access_reopened',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:user?.name,summary:'Admin reopened the access request for another review.'}); await loadWorkspace(); notice('Moved back to waiting for approval.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function removeProfile(uid) {
  const user = userById(uid); if (!user) return;
  if (!confirm(`Remove ${user.name}'s request completely?\n\nTheir login (${user.email}) stays in Firebase Authentication until you delete it there.`)) return;
  try { await commitBatch(batch=>{batch.delete(doc(db,'users',uid));addAuditToBatch(batch,{action:'teacher.access_removed',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:user.name,summary:'Admin removed this staff profile from the centre.'});}); await loadWorkspace(); notice('Removed.', 'success'); }
  catch (e) { notice(friendlyError(e), 'error'); }
}
async function approveProfile(uid) {
  const user = userById(uid); if (!user) return;
  const role = $(`.request-role[data-id="${CSS.escape(uid)}"]`)?.value || 'teacher';
  const v = await formDialog({ eyebrow:'APPROVE ACCESS', title:`Set up ${user.name}`, intro: role==='teacher' ? 'These details decide pay and reminders.' : 'Accountants can view records and prepare payroll drafts.', fields: role==='teacher' ? teacherFields({}, { phone:user.phone||'' }, false) : [{ name:'rate', label:'Hourly rate (₹)', type:'number', value:state.settings.defaultRate||150, min:1, required:true }], submit:'Approve access' });
  if (!v) return;
  const teacher = role === 'teacher';
  if(teacher&&!/^\d{4}-\d{2}-\d{2}$/.test(v.rateEffectiveFrom||'')){notice('Choose the date this hourly rate starts.','error');return;}
  try {
    const changes={ role, active:true, rate:Math.round(v.rate), defaultHours:teacher?v.defaultHours:null, shiftStart:teacher?v.shiftStart:null, workDays:teacher?(v.workDays.length?v.workDays:[1,2,3,4,5,6]):null, department:teacher?v.department:'', employeeId:teacher?v.employeeId:'', joinDate:teacher?v.joinDate:'', designation:teacher?(v.designation||'Teacher'):'Accountant', approvedAt:serverTimestamp(), approvedBy:state.user.uid };
    await commitBatch(batch=>{batch.update(doc(db,'users',uid),changes);if(teacher&&(v.upiId||v.phone))batch.set(doc(db,'teacherPrivate',uid),{upiId:v.upiId||'',phone:v.phone||'',updatedAt:serverTimestamp(),updatedBy:state.user.uid},{merge:true});if(teacher){appendTeacherRate(batch,{uid,name:user.name},changes.rate,v.rateEffectiveFrom);addAuditToBatch(batch,{action:'teacher.rate_set',entityType:'teacher rate',entityId:uid,subjectUid:uid,subjectName:user.name,summary:`Set initial hourly rate to ${money(changes.rate)} from ${v.rateEffectiveFrom}.`,details:{rate:changes.rate,effectiveFrom:v.rateEffectiveFrom}});}addAuditToBatch(batch,{action:'teacher.access_approved',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:user.name,summary:`Approved ${role} access with an initial hourly rate of ${money(changes.rate)}.`,details:{role,initialRate:changes.rate}});});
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
     await auditedUpdate('users',createdUser.uid,{
      role:'teacher', active:true,
      rate:Math.round(Number(state.settings.defaultRate)||150),
      defaultHours:3, shiftStart:'09:00', workDays:[1,2,3,4,5,6],
      department:'', employeeId:'', joinDate:'', designation:'Teacher',
      approvedAt:serverTimestamp(), approvedBy:state.user.uid
     },{action:'teacher.access_approved',entityType:'staff account',entityId:createdUser.uid,subjectUid:createdUser.uid,subjectName:name,summary:`Created and activated a teacher account at ${money(Math.round(Number(state.settings.defaultRate)||150))} per hour.`,details:{role:'teacher',initialRate:Math.round(Number(state.settings.defaultRate)||150)}});
    await commitBatch(batch=>{appendTeacherRate(batch,{uid:createdUser.uid,name},Math.round(Number(state.settings.defaultRate)||150),todayInIndia());addAuditToBatch(batch,{action:'teacher.rate_set',entityType:'teacher rate',entityId:createdUser.uid,subjectUid:createdUser.uid,subjectName:name,summary:`Set initial hourly rate to ${money(Math.round(Number(state.settings.defaultRate)||150))} from ${todayInIndia()}.`,details:{rate:Math.round(Number(state.settings.defaultRate)||150),effectiveFrom:todayInIndia()}});});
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
  const v = await formDialog({ eyebrow:'TEACHER SETTINGS', title:t.name, intro:'Changing the hourly rate saves a dated history entry. The effective date determines which rate applies to class sessions.', fields:teacherFields(t, priv, true), submit:'Save changes' });
  if (!v) return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v.rateEffectiveFrom||'')){notice('Choose the date this hourly rate starts.','error');return;}
  if (state.preview) { const oldRate=t.rate||150,newRate=Math.round(v.rate),rateRows=oldRate!==newRate?teacherRateRows(t,oldRate,newRate,v.rateEffectiveFrom):[];Object.assign(t,{ rate:newRate, defaultHours:v.defaultHours, shiftStart:v.shiftStart, workDays:v.workDays, department:v.department, employeeId:v.employeeId, designation:v.designation||'Teacher', joinDate:v.joinDate, active:v.active });rateRows.forEach(row=>state.teacherRates.push({id:`demo-rate-${Date.now()}-${Math.random()}`,...row,createdAt:new Date(),createdBy:state.user.uid}));await recordAudit({action:v.active?'teacher.profile_updated':'teacher.access_disabled',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:t.name,summary:`Updated teacher settings; hourly rate ${money(oldRate)} → ${money(newRate)}${oldRate!==newRate?` from ${v.rateEffectiveFrom}`:''}.${v.active?'':' Teacher sign-in access disabled.'}`,details:{oldRate,newRate,active:v.active,rateEffectiveFrom:v.rateEffectiveFrom}});renderAdmin(); notice('Saved (demo).','success'); return; }
  try {
    const oldRate=t.rate||150,newRate=Math.round(v.rate),rateRows=oldRate!==newRate?teacherRateRows(t,oldRate,newRate,v.rateEffectiveFrom):[],changes={rate:newRate,defaultHours:v.defaultHours,shiftStart:v.shiftStart,workDays:v.workDays.length?v.workDays:[1,2,3,4,5,6],department:v.department,employeeId:v.employeeId,designation:v.designation||'Teacher',joinDate:v.joinDate,active:v.active,updatedAt:serverTimestamp(),updatedBy:state.user.uid};
    await commitBatch(batch=>{batch.update(doc(db,'users',uid),changes);batch.set(doc(db,'teacherPrivate',uid),{upiId:v.upiId,phone:v.phone||'',updatedAt:serverTimestamp(),updatedBy:state.user.uid},{merge:true});rateRows.forEach(row=>batch.set(doc(collection(db,'teacherRates')),{...row,createdBy:state.user.uid,createdAt:serverTimestamp()}));if(rateRows.length)addAuditToBatch(batch,{action:'teacher.rate_updated',entityType:'teacher rate',entityId:uid,subjectUid:uid,subjectName:t.name,summary:`Changed hourly rate from ${money(oldRate)} to ${money(newRate)} effective ${v.rateEffectiveFrom}.`,details:{oldRate,newRate,effectiveFrom:v.rateEffectiveFrom,historyEntries:rateRows.map(({rate,effectiveFrom})=>({rate,effectiveFrom}))}});addAuditToBatch(batch,{action:v.active?'teacher.profile_updated':'teacher.access_disabled',entityType:'staff account',entityId:uid,subjectUid:uid,subjectName:t.name,summary:`Updated teacher settings; hourly rate ${money(oldRate)} → ${money(newRate)}.${v.active?'':' Teacher sign-in access disabled.'}`,details:{oldRate,newRate,active:v.active,rateEffectiveFrom:v.rateEffectiveFrom}});});
    await loadWorkspace(); notice('Teacher settings saved.','success');
  } catch(e){ notice(friendlyError(e),'error'); }
}

// ----- Admin: forgotten timers, bulk approval, backup nudges -----
function backupBannerHtml(isAdmin) {
  if (!isAdmin || !state.sessions.length) return '';
  const last = state.settings.lastBackupAt ? getTime(state.settings.lastBackupAt) : null;
  const days = last ? Math.floor((Date.now() - last.getTime()) / 86400000) : null;
  const current=last&&days<30;
  return `<div class="reminder backup-reminder ${current?'backup-current':'amber-reminder'}"><span class="reminder-icon">${current?'✓':'↓'}</span><div><b>${current?`Backup downloaded ${days===0?'today':`${days} days ago`}`:last?`Backup is ${days} days old`:'No monthly backup downloaded yet'}</b><p>Save this month’s payroll and session records to your device. ${current?'Keep the downloaded file somewhere safe.':'A backup keeps a copy outside your app.'}</p></div><button class="outline-button" id="backupNow">Download monthly backup</button></div>`;
}
function liveHtml(isAdmin) {
  const live = state.live || []; if (!live.length) return '';
  const rows = live.map(l => {
    const t = userById(l.teacherId); const mins = Math.max(0, Math.floor((Date.now() - getTime(l.startedAt).getTime()) / 60000));
    const long = mins > Number(t?.defaultHours || 3) * 60 + 30;
    return `<div class="list-row">${avatarHtml(userById(l.teacherId)||{name:l.teacherName},'tiny-avatar')}<span class="list-main"><b>${esc(l.teacherName)}</b><small>${l.sessionType==='extra'?'Extra class':`Regular${l.classLevel?` · ${esc(l.classLevel)}`:''}`}${subjectTag(l)} · started ${timeLabel(l.startedAt)} · running ${durationLabel(mins)}${long?' · <span class="table-alert">longer than usual, may have forgotten to tap “I’ve left”</span>':''}</small></span>${isAdmin?`<button class="outline-button close-timer" data-id="${esc(l.teacherId)}">Close timer</button>`:''}</div>`;
  }).join('');
  return `<section class="panel live-panel"><div class="panel-heading"><div><div class="eyebrow">RIGHT NOW</div><h2>Classes in progress</h2></div></div>${rows}</section>`;
}
function flagHtml(s, person, mins) {
  const bits = [];
  if (s.sessionType === 'regular') { const day = slotMinutes(slotsFor(istDay(s.startedAt), scheduleOf(person))), outside = paidMinutes(s) - timetableMinutes(s, scheduleOf(person)); if (!day) bits.push('<small class="table-alert">No class in timetable that day</small>'); else if (outside > 0) bits.push(`<small class="table-alert">${durationLabel(outside)} outside timetable</small>`); }
  if (s.sessionType === 'extra') bits.push('<small class="table-sub">Extra hours: check the note</small>');
  if (s.timeEdited) bits.push('<small class="table-alert">Time entered by teacher</small>');
  if (s.closedByAdmin) bits.push(`<small class="table-alert">Closed by admin${s.adminNote?': '+esc(s.adminNote):''}</small>`);
  return bits.join('');
}
function withinUsual(s) {
  const mins = paidMinutes(s);
  return s.sessionType === 'regular' && !s.closedByAdmin && mins > 0 && timetableMinutes(s, scheduleOf(userById(s.teacherId))) >= mins;
}
function bulkHtml(pending) {
  const ok = pending.filter(withinUsual);
  if (!pending.length) return '';
  return `<div class="row-actions">${ok.length?`<button class="outline-button approve-bulk" data-ids="${esc(ok.map(s=>s.id).join(','))}" data-label="${ok.length} regular session(s) inside each teacher’s timetable">Approve ${ok.length} within timetable</button>`:''}<button class="outline-button approve-bulk" data-ids="${esc(pending.map(s=>s.id).join(','))}" data-label="ALL ${pending.length} waiting session(s), including extra classes and long ones">Approve all ${pending.length}</button></div>`;
}
async function approveMany(ids, label) {
  if (!ids.length) return;
  const v = await formDialog({eyebrow:'BULK REVIEW',title:'Approve sessions',intro:`${label}. This note will appear in each teacher’s session history.`,fields:[{name:'reviewNote',label:'Approval note',type:'textarea',required:true,placeholder:'e.g. Checked against the class schedule'}],submit:'Approve selected sessions'});
  if (!v?.reviewNote) return;
  if (state.preview) { ids.forEach(id => { const x = state.sessions.find(q=>q.id===id); if (x) { x.status = 'approved'; x.reviewNote = v.reviewNote; x.paidMinutes = paidMinutes(x);state.auditLogs.unshift({id:`demo-${Date.now()}-${id}`,action:'session.approved',entityType:'class session',entityId:id,actorUid:state.user.uid,actorName:state.profile.name,actorRole:state.profile.role,subjectUid:x.teacherId,subjectName:x.teacherName,summary:`Approved class session. ${v.reviewNote}`,createdAt:new Date()}); } }); renderAdmin(); notice('Approved with note (demo).', 'success'); return; }
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
       await commitBatch(b => part.forEach(id => {const session=state.sessions.find(s=>s.id===id);b.update(doc(db,'sessions',id),{ status:'approved', reviewedAt:serverTimestamp(), reviewedBy:state.user.uid, reviewNote:v.reviewNote, ...(session?{paidMinutes:paidMinutes(session)}:{}) });addAuditToBatch(b,{action:'session.approved',entityType:'class session',entityId:id,subjectUid:session?.teacherId,subjectName:session?.teacherName,summary:`Approved class session with note: ${v.reviewNote}`,details:{paidMinutes:session?paidMinutes(session):0,sessionType:session?.sessionType||''}});}));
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
    state.sessions.unshift({ id:`demo-${Date.now()}`, teacherId, teacherName:live.teacherName, sessionType:live.sessionType, classLevel:live.classLevel||'', subject:live.subject||'', note:live.note||'', startedAt:start, endedAt:end, status:'pending', closedByAdmin:true, adminNote:v.adminNote });
    state.live = state.live.filter(x=>x.teacherId!==teacherId); renderAdmin(); notice('Timer closed (demo).','success'); return;
  }
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db,'activeSessions',teacherId); const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('That timer was already closed.');
      const a = snap.data();
      tx.set(doc(db,'sessions',a.sessionId), { id:a.sessionId, teacherId, teacherName:a.teacherName, sessionType:a.sessionType, classLevel:a.classLevel||'', subject:a.subject||'', note:a.note||'', startedAt:a.startedAt, endedAt:Timestamp.fromDate(end), submittedAt:serverTimestamp(), status:'pending', closedByAdmin:true, adminNote:v.adminNote, closedBy:state.user.uid });
      tx.delete(ref);
      tx.set(doc(collection(db,'auditLogs')),auditPayload({action:'timer.closed_by_admin',entityType:'class session',entityId:a.sessionId,subjectUid:teacherId,subjectName:a.teacherName,summary:`Closed a running ${a.sessionType==='extra'?'extra':'regular'} class timer; submitted it for review.`,details:{adminNote:v.adminNote,classLevel:a.classLevel||''}}));
    });
    await loadWorkspace(); notice('Timer closed. Review it under Approvals.','success');
  } catch(e){ notice(friendlyError(e),'error'); }
}
async function reviewSession(id, status) {
  const s=state.sessions.find(x=>x.id===id); if(!s)return;
  const extra={};
  const fields=[{name:'reviewNote',label:status==='approved'?'Approval note':'Correction note',type:'textarea',required:true,placeholder:status==='approved'?'e.g. Checked against the class schedule':'Explain what needs correcting'}];
  if(status==='approved'){
    const actual=sessionMinutesSafe(s), suggested=paidMinutes(s)/60;
    fields.push({name:'paidHours',label:`Hours to pay (actual: ${Math.floor(actual/60)}h ${actual%60}m)`,type:'number',value:suggested,min:0,max:24,step:0.25,required:true});
  }
  const v=await formDialog({eyebrow:'SESSION REVIEW',title:status==='approved'?'Approve class session':'Send back for correction',intro:status==='approved'?'Add a note for the teacher and confirm the payable time.':'Explain what needs correcting so the teacher knows what to fix.',fields,submit:status==='approved'?'Approve session':'Send correction note'});
  if(!v)return;
  if(status==='approved'){
    const h=Number(String(v.paidHours).replace(',','.'));
    if(!Number.isFinite(h)||h<0||h>24){notice('Enter hours between 0 and 24, like 3 or 2.5.','error');return;}
    extra.paidMinutes=Math.round(h*60);
  }
  if (state.preview) { Object.assign(s,{status,reviewedAt:new Date(),reviewNote:v.reviewNote,...extra});await recordAudit({action:status==='approved'?'session.approved':'session.rejected',entityType:'class session',entityId:id,subjectUid:s.teacherId,subjectName:s.teacherName,summary:`${status==='approved'?'Approved':'Returned'} class session. ${v.reviewNote}`,details:{paidMinutes:extra.paidMinutes??paidMinutes(s),sessionType:s.sessionType}});renderAdmin(); notice(status==='approved'?'Session approved with note (demo).':'Session sent back for correction (demo).','success'); return; }
  try { await auditedUpdate('sessions',id,{status,reviewedAt:serverTimestamp(),reviewedBy:state.user.uid,reviewNote:v.reviewNote,...extra},{action:status==='approved'?'session.approved':'session.rejected',entityType:'class session',entityId:id,subjectUid:s.teacherId,subjectName:s.teacherName,summary:`${status==='approved'?'Approved':'Returned'} class session. ${v.reviewNote}`,details:{paidMinutes:extra.paidMinutes??paidMinutes(s),sessionType:s.sessionType}});await loadWorkspace(); notice(status==='approved'?'Session approved with note.':'Session sent back for correction.','success'); }
  catch(e){notice(friendlyError(e),'error')}
}
async function saveSettings(event) {
  event.preventDefault(); if(state.profile.role!=='admin')return;
  const data=Object.fromEntries(new FormData(event.currentTarget));
  const levels=[...new Map(String(data.classLevels||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(x=>[x.toLowerCase(),x.slice(0,40)])).values()].slice(0,25);
  if(!levels.length){notice('Add at least one class name.','error');return;}
  const subjects=[...new Map(String(data.subjects||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(x=>[x.toLowerCase(),x.slice(0,40)])).values()].slice(0,30);
  if(!subjects.length){notice('Add at least one subject.','error');return;}
  if(state.preview){const oldRate=state.settings.defaultRate;state.settings={...state.settings,centreName:data.centreName.trim(),centreAddress:data.centreAddress.trim(),centrePhone:data.centrePhone.trim(),centreEmail:data.centreEmail.trim(),defaultRate:Number(data.defaultRate)||150,classLevels:levels,subjects};await recordAudit({action:'centre.settings_updated',entityType:'centre settings',entityId:'centre',summary:`Updated centre settings. Default hourly rate ${money(oldRate||150)} → ${money(state.settings.defaultRate)}.`,details:{oldDefaultRate:oldRate||150,newDefaultRate:state.settings.defaultRate,classLevels:levels,subjects}});renderWorkspace();notice('Centre details and class names saved in this preview.','success');return;}
  try{const oldRate=state.settings.defaultRate;await auditedSet('settings','centre',{centreName:data.centreName.trim(),centreAddress:data.centreAddress.trim(),centrePhone:data.centrePhone.trim(),centreEmail:data.centreEmail.trim(),defaultRate:Number(data.defaultRate)||150,classLevels:levels,subjects,updatedAt:serverTimestamp(),updatedBy:state.user.uid},{action:'centre.settings_updated',entityType:'centre settings',entityId:'centre',summary:`Updated centre settings. Default hourly rate ${money(oldRate||150)} → ${money(Number(data.defaultRate)||150)}.`,details:{oldDefaultRate:oldRate||150,newDefaultRate:Number(data.defaultRate)||150,classLevels:levels,subjects}});state.settings={...state.settings,centreName:data.centreName.trim(),centreAddress:data.centreAddress.trim(),centrePhone:data.centrePhone.trim(),centreEmail:data.centreEmail.trim(),defaultRate:Number(data.defaultRate)||150,classLevels:levels,subjects};renderWorkspace();notice('Centre settings saved.','success')}
  catch(e){notice(friendlyError(e),'error')}
}
function updateEstimate(card) {
  if(!card)return;
  const uid=card.dataset.teacher, teacher=userById(uid); if(!teacher)return;
  const changes=Object.fromEntries($$('[data-adjust]',card).map(input=>[input.dataset.adjust,Number(input.value)||0]));
  const calc=payrollValues(teacher,state.month,changes);
  const strong=$('strong',card); if(strong)strong.textContent=money(calc.netSalary);
  const foot=$('.adjust-foot .muted',card); if(foot)foot.textContent=`Regular ${money(calc.basicSalary)} + extra ${money(calc.extraClassEarnings)} · Net ${rupeesInWords(calc.netSalary)}`;
}
async function savePayrollDrafts() {
  if(state.sessions.some(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month)){notice('Review all submitted sessions for this month first.','error');return;}
  const teachers=state.users.filter(u=>u.active&&u.role==='teacher');
  if(state.preview){for(const t of teachers){const card=$(`.adjust-card[data-teacher="${CSS.escape(t.uid)}"]`);const adjustments=card?Object.fromEntries($$('[data-adjust]',card).map(input=>[input.dataset.adjust,Number(input.value)||0])):adjustmentFor(t.uid);const value=payrollValues(t,state.month,adjustments);const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);if(saved?.status==='approved')continue;const row={...value,teacherId:t.uid,teacherName:t.name,employeeId:t.employeeId||'',department:t.department||'',designation:t.designation||'Teacher',rate:t.rate||150,month:state.month,period:payPeriod(state.month),status:'draft',paid:false};if(saved)Object.assign(saved,row);else state.payroll.push({id:`${state.month}_${t.uid}`,...row});}renderAdmin();notice('Payroll drafts saved in this preview.','success');return;}
  try {
    for(const t of teachers){
      const card=$(`.adjust-card[data-teacher="${CSS.escape(t.uid)}"]`);
      const adjustments=card?Object.fromEntries($$('[data-adjust]',card).map(input=>[input.dataset.adjust,Number(input.value)||0])):adjustmentFor(t.uid);
      const value=payrollValues(t,state.month,adjustments);
      const saved=state.payroll.find(p=>p.month===state.month&&p.teacherId===t.uid);
      if(saved?.status==='approved')continue;
      await auditedSet('payroll',`${state.month}_${t.uid}`,{...value,teacherId:t.uid,teacherName:t.name,employeeId:t.employeeId||'',department:t.department||'',designation:t.designation||'Teacher',rate:t.rate||150,month:state.month,period:payPeriod(state.month),status:'draft',paid:false,calculatedAt:serverTimestamp(),calculatedBy:state.user.uid},{action:'payroll.draft_saved',entityType:'payroll',entityId:`${state.month}_${t.uid}`,subjectUid:t.uid,subjectName:t.name,summary:`Saved a ${state.month} payroll draft of ${money(value.netSalary)}.`,details:{month:state.month,netSalary:value.netSalary,rate:t.rate||150}});
    }
    await loadWorkspace();notice('Payroll drafts saved. Review each amount before approval.','success');
  }catch(e){notice(friendlyError(e),'error')}
}
async function approvePayrolls() {
  if(state.profile.role!=='admin')return;
  if(state.sessions.some(s=>s.status==='pending'&&istMonth(s.startedAt)===state.month)){notice('Review all submitted sessions for this month first.','error');return;}
  const docs=state.payroll.filter(p=>p.month===state.month&&p.status==='draft');
  if(!docs.length){notice('Save payroll drafts first.');return;}
  if(docs.some(p=>(p.advance||0)!==advanceFor(p.teacherId,p.month))){notice('A salary advance changed after these drafts were saved. Save payroll drafts again, then approve.','error');return;}
  const reviewRows=docs.map(p=>{const teacher=userById(p.teacherId);const warnings=[];if(p.advance)warnings.push(`Advance of ${money(p.advance)} deducted`);if(Number(p.totalDeductions||0)>Number(p.totalEarnings||0))warnings.push('Deductions are more than the pay: carry the rest to next month');if(!Number(teacher?.rate))warnings.push('Using the default ₹150 hourly rate');if(!Number(p.regularHours||0)&&!Number(p.extraHours||0))warnings.push('No approved hours');const long=state.sessions.some(s=>s.teacherId===p.teacherId&&istMonth(s.startedAt)===state.month&&sessionMinutesSafe(s)>720);if(long)warnings.push('Contains a session over 12 hours');return `<div class="payroll-review-row"><span><b>${esc(p.teacherName)}</b><small>${Number(p.regularHours||0).toFixed(2)} regular h of ${Number(p.scheduledHours||0).toFixed(2)} scheduled · ${Number(p.extraHours||0).toFixed(2)} approved extra h${Number(p.lateStartHours||0)?` · ${Number(p.lateStartHours).toFixed(2)} h late start`:''}${Number(p.earlyFinishHours||0)?` · ${Number(p.earlyFinishHours).toFixed(2)} h early finish`:''}${Number(p.lateEarlyShortfallHours||0)?` · ${Number(p.lateEarlyShortfallHours).toFixed(2)} h short`:''}${Number(p.overScheduleHours||0)?` · ${Number(p.overScheduleHours).toFixed(2)} h outside schedule excluded`:''}<br>${esc(payrollRateSummary(p))}${warnings.length?`<br><em>${esc(warnings.join(' · '))}</em>`:''}</small></span><strong>${money(p.netSalary)}</strong></div>`;}).join('');
  const total=docs.reduce((sum,p)=>sum+Number(p.netSalary||0),0);
  const review=formDialog({eyebrow:'FINAL PAYROLL REVIEW',title:`Review ${state.month} payroll`,intro:'Check each teacher’s net amount and any flags before locking this month. Your note appears on each payslip.',content:`<div class="payroll-review-list">${reviewRows}<div class="payroll-review-total"><span>Total net payroll · ${docs.length} teachers</span><strong>${money(total)}</strong></div></div>`,fields:[{name:'approvalNote',label:'Approval note for teachers',type:'textarea',required:true,placeholder:'e.g. Monthly salary approved after review'}],submit:'Approve and lock payroll'});
  const v=await review;
  if(!v?.approvalNote)return;
  if(state.preview){docs.forEach(p=>{p.status='approved';p.approvalNote=v.approvalNote;state.auditLogs.unshift({id:`demo-pay-${Date.now()}-${p.id}`,action:'payroll.approved',entityType:'payroll',entityId:p.id,actorUid:state.user.uid,actorName:state.profile.name,actorRole:state.profile.role,subjectUid:p.teacherId,subjectName:p.teacherName,summary:`Approved ${p.month} payroll. ${v.approvalNote}`,details:{month:p.month,netSalary:p.netSalary},createdAt:new Date()});});renderAdmin();notice('Payroll approved with note (demo).','success');return;}
  try{for(let i=0;i<docs.length;i+=200){const part=docs.slice(i,i+200);await commitBatch(batch=>part.forEach(p=>{batch.update(doc(db,'payroll',p.id),{status:'approved',approvalNote:v.approvalNote,approvedAt:serverTimestamp(),approvedBy:state.user.uid});addAuditToBatch(batch,{action:'payroll.approved',entityType:'payroll',entityId:p.id,subjectUid:p.teacherId,subjectName:p.teacherName,summary:`Approved ${p.month} payroll. ${v.approvalNote}`,details:{month:p.month,netSalary:p.netSalary}});}));}await loadWorkspace();notice('Monthly salaries approved with note and locked.','success')}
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
  try{await auditedUpdate('payroll',p.id,{paid:true,paidAt:serverTimestamp(),markedPaidBy:state.user.uid,utr:utr.trim()},{action:'payroll.marked_paid',entityType:'payroll',entityId:p.id,subjectUid:uid,subjectName:p.teacherName,summary:`Marked ${p.month} payment of ${money(p.netSalary)} paid.`,details:{month:p.month,amount:p.netSalary}});await loadWorkspace();notice('Payment marked as completed.','success')}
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
  const payRates=(payroll.rateBreakdown||[]).map(r=>`${money(r.rate)}/h from ${r.effectiveFrom}`).join(' · ')||`${money(payroll.rate||teacher.rate)}/h`;
  const rateLabel=(payroll.rateBreakdown||[]).length>1?'Varies by effective date':money(payroll.rateBreakdown?.[0]?.rate||payroll.rate||teacher.rate);
  const line = (label, value) => `<div class="slip-line"><span>${label}</span><b>${money(value)}</b></div>`;
  const meta = (label, value) => `<div><small>${label}</small><b>${esc(value)}</b></div>`;
  return `<article class="salary-slip"><header><div class="slip-brand">${esc(l1)}<br><b>${esc(l2)}</b></div><div class="slip-centre">${esc(c.address)}<br><span>☎ ${esc(c.phone)} &nbsp;|&nbsp; ✉ ${esc(c.email)}</span></div></header><div class="slip-title"><div><h1>SALARY SLIP</h1><span>For the Month of: ${esc(payroll.period||payPeriod(payroll.month))}</span></div></div>
  <div class="slip-meta">${meta('EMPLOYEE NAME',teacher.name||payroll.teacherName)}${meta('DATE OF JOINING',dmy(teacher.joinDate))}${meta('EMPLOYEE ID',teacher.employeeId||payroll.employeeId||'—')}${meta('APPROVED REGULAR HRS',Number(payroll.regularHours||0).toFixed(2))}${meta('DEPARTMENT',teacher.department||payroll.department||'—')}${meta('PRESENT DAYS',days)}${meta('DESIGNATION',teacher.designation||payroll.designation||'Teacher')}${meta('PAYMENT DATE',dmy(paymentDateIso(payroll)))}${meta('PAY RATE',rateLabel)}</div>
  <div class="slip-columns"><section><h3>EARNINGS</h3>${line('Basic Salary',payroll.basicSalary)}${line('Performance Incentive',payroll.incentive)}${line('Other Earnings'+((payroll.extraHours||0)?` (incl. ${Number(payroll.extraHours).toFixed(2)} h extra classes)`:''),other)}<div class="slip-total"><span>TOTAL EARNINGS</span><b>${money(payroll.totalEarnings)}</b></div></section><section><h3>DEDUCTIONS</h3>${line('Leave Without Pay',payroll.leaveWithoutPay)}${line('Other Deductions',payroll.otherDeductions)}${payroll.advance?line('Salary Advance',payroll.advance):''}<div class="slip-total"><span>TOTAL DEDUCTIONS</span><b>${money(payroll.totalDeductions)}</b></div></section></div>
  <div class="net-salary"><span>NET SALARY</span><strong>${money(payroll.netSalary)}</strong></div><p class="words"><b>Net Salary in Words:</b> ${esc(rupeesInWords(payroll.netSalary).replace(/ Rupees Only$/,'').replace(/(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)/g,'$1-$2'))} only</p>${payroll.approvalNote?`<p class="words"><b>Admin approval note:</b> ${esc(payroll.approvalNote)}</p>`:''}
  <div class="slip-columns"><section><h3>DETAILED SUMMARY</h3><div class="slip-line"><span>Scheduled regular time</span><b>${Number(payroll.scheduledHours||0).toFixed(2)} h</b></div><div class="slip-line"><span>Approved regular time paid</span><b>${Number(payroll.regularHours||0).toFixed(2)} h</b></div>${payroll.lateStartHours?`<div class="slip-line"><span>Late start</span><b>${Number(payroll.lateStartHours).toFixed(2)} h</b></div>`:''}${payroll.earlyFinishHours?`<div class="slip-line"><span>Early finish</span><b>${Number(payroll.earlyFinishHours).toFixed(2)} h</b></div>`:''}${payroll.lateEarlyShortfallHours?`<div class="slip-line"><span>Short of schedule</span><b>${Number(payroll.lateEarlyShortfallHours).toFixed(2)} h</b></div>`:''}${payroll.overScheduleHours?`<div class="slip-line"><span>Above regular schedule, excluded</span><b>${Number(payroll.overScheduleHours).toFixed(2)} h</b></div>`:''}<div class="slip-line"><span>Rates used</span><b>${esc(payRates)}</b></div>${line('Gross Salary',payroll.totalEarnings)}${line('Total Deductions',payroll.totalDeductions)}${line('Net Salary',payroll.netSalary)}</section><section></section></div>
  <footer><span>Employee Signature ____________________</span><span>Date ____________</span><span>Authorised Signature ____________________</span></footer><p class="slip-generated">This is a computer generated payslip.</p></article>`;
}
function printSlip(uid, selected) {
  const teacher=userById(uid)||state.profile;
  const payroll=selected||state.payroll.find(p=>p.month===state.month&&p.teacherId===uid)||{
    ...payrollValues(teacher,state.month,adjustmentFor(uid)),
    teacherId:uid,teacherName:teacher.name,rate:teacher.rate||150,month:state.month,period:payPeriod(state.month)
  };
  if(!payroll){notice('Save the payroll draft first.');return;}
  $('#printArea').innerHTML=buildSlip(teacher,payroll);
  window.print();
}

async function stampBackup() {
  if (state.preview || state.profile?.role !== 'admin') return;
  try { await commitBatch(batch=>{batch.set(doc(db,'settings','centre'),{lastBackupAt:serverTimestamp()},{merge:true});addAuditToBatch(batch,{action:'backup.downloaded',entityType:'monthly backup',entityId:state.month,summary:`Downloaded a monthly payroll and session backup for ${state.month}.`,details:{month:state.month}});}); state.settings.lastBackupAt = new Date(); const banner=$('.backup-reminder'); if(banner){banner.classList.remove('amber-reminder');banner.classList.add('backup-current');$('.reminder-icon',banner).textContent='✓';$('b',banner).textContent='Backup downloaded today';$('p',banner).textContent='Keep the downloaded payroll and session records somewhere safe.';} } catch(error){notice(`Backup downloaded, but the download was not added to the activity history. ${friendlyError(error)}`,'error');}
}
function exportWorkbook(month) {
  const teachers=state.users.filter(u=>u.active&&u.role==='teacher');
  if(!teachers.length){notice('There are no approved teachers yet.');return;}
  const rows=teachers.map(t=>{
    const saved=state.payroll.find(x=>x.month===month&&x.teacherId===t.uid);
    const p=saved||{...payrollValues(t,month,adjustmentFor(t.uid)),period:payPeriod(month),month};
    return {teacher:t,payroll:{...p,period:p.period||payPeriod(month),month},paymentDate:paymentDateIso({...p,month})};
  });
  const sessRows=[['Teacher','Date','Type','Class','Subject','Started','Ended','Hours','Status','Class note','Approval note','Closed by admin']];
  for(const x of state.sessions.filter(q=>istMonth(q.startedAt)===month))sessRows.push([x.teacherName,dateLabel(x.startedAt,{year:'numeric'}),x.sessionType==='extra'?'Extra class':'Regular',x.classLevel||'',x.subject||'',timeLabel(x.startedAt),timeLabel(x.endedAt),Number((sessionMinutesSafe(x)/60).toFixed(2)),statusLabel(x.status),x.note||'',x.reviewNote||'',x.closedByAdmin?'Yes':'']);
  const historyRows=[['Date and time','Actor','Role','Action','Affected staff','Record type','Summary']];
  for(const x of (state.auditLogs||[]).filter(q=>istMonth(q.createdAt)===month))historyRows.push([dateLabel(x.createdAt,{year:'numeric'}),x.actorName||'',x.actorRole||'',auditActionLabel(x.action),x.subjectName||'',x.entityType||'',x.summary||'']);
  const built=buildPayrollSheets({rows,month,centre:centreInfo()});
  const toSheet=sh=>{const ws={};let maxR=1,maxC=0;for(const [addr,cell] of Object.entries(sh.cells)){ws[addr]=cell;const d=XLSX.utils.decode_cell(addr);maxR=Math.max(maxR,d.r);maxC=Math.max(maxC,d.c);}ws['!ref']=XLSX.utils.encode_range({s:{r:0,c:0},e:{r:maxR,c:maxC}});ws['!cols']=sh.cols.map(w=>({wch:w}));if(sh.merges?.length)ws['!merges']=sh.merges.map(m=>XLSX.utils.decode_range(m));return ws;};
  if(!window.XLSX){
    const header=Object.keys(built.sheet1.cells).filter(a=>/^[A-Z]1$/.test(a)).map(a=>built.sheet1.cells[a].v);
    const data=[header];rows.forEach((_,i)=>data.push(header.map((_,c)=>{const cell=built.sheet1.cells[String.fromCharCode(65+c)+(i+2)];return cell?.z?.includes('yy')?dmy(new Date(Math.round((cell.v-25569)*86400000)).toISOString().slice(0,10)):cell?.v??''})));
    // Text starting like a formula gets a leading apostrophe so spreadsheets show it as text.
    const safe=c=>typeof c==='string'&&/^\s*[=+\-@]/.test(c)?`'${c}`:String(c??'');
    const csv=r=>r.map(row=>row.map(c=>`"${safe(c).replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const blob=new Blob(['﻿PAYROLL\r\n'+csv(data)+'\r\n\r\nSESSIONS\r\n'+csv(sessRows)+'\r\n\r\nACTIVITY HISTORY\r\n'+csv(historyRows)],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`Integrity-Centre-Payroll-${month}.csv`;a.click();
    notice('Excel could not load (no internet), so a CSV backup was downloaded. It opens in Excel too.','success');stampBackup();return;
  }
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,toSheet(built.sheet1),'Sheet1');
  for(const slip of built.slips)XLSX.utils.book_append_sheet(wb,toSheet(slip),slip.name);
  const sessSheet=XLSX.utils.aoa_to_sheet(sessRows);sessSheet['!cols']=[{wch:26},{wch:14},{wch:13},{wch:14},{wch:16},{wch:10},{wch:10},{wch:8},{wch:17},{wch:28},{wch:36},{wch:14}];XLSX.utils.book_append_sheet(wb,sessSheet,'All sessions');
  const historySheet=XLSX.utils.aoa_to_sheet(historyRows);historySheet['!cols']=[{wch:22},{wch:24},{wch:14},{wch:28},{wch:24},{wch:20},{wch:72}];XLSX.utils.book_append_sheet(wb,historySheet,'Activity history');
  XLSX.writeFile(wb,`Integrity-Centre-Payroll-${month}.xlsx`); notice('Excel workbook downloaded with salary slips, sessions and activity history.','success'); stampBackup();
}

function renderDemoLogin() {
  $('#app').innerHTML=`<main class="login-shell"><aside class="login-art"><div class="brand"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></div><div class="art-copy"><span class="eyebrow">DEMO PREVIEW</span><h1>Good work,<br>beautifully organised.</h1><p>Explore the teacher and admin experience with sample records.</p></div><div class="art-foot">Sample data stays in this browser.</div></aside><section class="login-main"><div class="login-top"><span class="brand compact"><img class="brand-logo" src="icon-192.png" alt=""><span class="brand-name">Integrity Centre<small>of Learning for Teachers</small></span></span><button id="backConnect" class="text-button">Back</button></div><div class="auth-card"><div class="eyebrow">INTERACTIVE PREVIEW</div><h2>Choose a demo view</h2><p class="muted">No account is needed. This preview does not save real staff records.</p><button id="demoAdmin" class="primary full-width">Open admin workspace →</button><button id="demoTeacher" class="secondary full-width">Open teacher workspace</button><p class="tiny muted center">Demo data is for preview only, not connected to Firebase.</p></div></section></main>`;
  $('#backConnect').onclick=renderConnect;
  $('#demoAdmin').onclick=()=>{setupDemo('admin');renderAdmin();};
  $('#demoTeacher').onclick=()=>{setupDemo('teacher');renderTeacher();};
}
function setupDemo(role) {
  state.preview=true;state.tab=role==='admin'?'Overview':'My hours';state.month=currentMonth();
  state.profile={uid:'demo-'+role,name:role==='admin'?'Centre Admin':'Sample Teacher One',email:`${role}@demo.tuitionos`,role,active:true,rate:150,defaultHours:3,shiftStart:'09:00',department:'Mathematics'};
  state.user={uid:state.profile.uid};state.settings={centreName:CENTRE_DEFAULT.name,defaultRate:150};
  const t0=Date.now(); const mk=(id,days,hours,type,status='approved')=>({id,teacherId:'demo-teacher',teacherName:'Sample Teacher One',sessionType:type,classLevel:type==='regular'?'8th class':'',status,subject:'Mathematics',note:type==='extra'?'Extra revision class':'',startedAt:new Date(t0-days*86400000-hours*3600000),endedAt:new Date(t0-days*86400000),...(status==='approved'?{paidMinutes:hours*60}:{})});
  state.sessions=[mk('s1',1,3,'regular'),mk('s2',2,2.5,'regular'),mk('s3',3,1.5,'extra'),mk('s4',4,3,'regular'),mk('s5',0,2,'extra','pending')];
  state.users=[{uid:'demo-teacher',name:'Sample Teacher One',email:'teacher.one@example.test',role:'teacher',active:true,rate:150,defaultHours:3,shiftStart:'09:00',department:'Mathematics',employeeId:'ICFLB-002'},{uid:'demo-teacher-2',name:'Sample Teacher Two',email:'teacher.two@example.test',role:'teacher',active:true,rate:150,defaultHours:3,shiftStart:'10:00',department:'Science',employeeId:'ICFLB-003'}];
  state.privateTeachers=[{uid:'demo-teacher',phone:'9000000000',upiId:'teacher.one@upi'},{uid:'demo-teacher-2',upiId:'teacher.two@upi'}];
  state.live=role==='admin'?[{teacherId:'demo-teacher-2',teacherName:'Sample Teacher Two',sessionId:'live-demo',sessionType:'regular',classLevel:'10th class',subject:'Science',startedAt:new Date(t0-250*60000),note:'Science'}]:null;
  state.corrections=[];state.payroll=[];state.auditLogs=[];state.teacherRates=[];state.leaves=[];state.advances=[];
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
  $$('.approve-session').forEach(b=>b.onclick=()=>reviewSession(b.dataset.id,'approved'));
  $$('.reject-session').forEach(b=>b.onclick=()=>reviewSession(b.dataset.id,'rejected'));
  if($('#exportExcel'))$('#exportExcel').onclick=()=>notice('Excel export is available after Firebase is connected.');
  if($('#backupNow'))$('#backupNow').onclick=()=>notice('Download backups after connecting your centre to Firebase.');
  $$('.approve-user').forEach(b=>b.onclick=()=>notice('Account approval is available in the connected app.'));
  $$('[data-jumpto]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.jumpto;renderAdmin()});
}
function bindDemoTeacherControls(){
  if($('#startClass'))$('#startClass').onclick=()=>{const sessionType=$('#sessionType').value,classLevel=sessionType==='regular'?$('#classLevel').value:'',note=$('#sessionNote').value.trim(),subject=$('#subject').value;if(!subject){notice('Choose the subject before starting the timer.','error');return;}if(sessionType==='regular'&&!classLevel){notice('Choose the class before starting the timer.','error');return;}if(sessionType==='extra'&&note.length<3){notice('Add a short note for the extra class first.','error');return;}state.live={id:'demo-live',teacherId:state.user.uid,teacherName:state.profile.name,sessionId:'demo-live',sessionType,classLevel,subject,note,startedAt:new Date()};void recordAudit({action:'session.started',entityType:'class session',entityId:'demo-live',summary:`Started a ${sessionType==='extra'?'noted extra':'regular'} class timer${classLevel?` for ${classLevel}`:''}.`});renderTeacher();};
  if($('#endClass'))$('#endClass').onclick=()=>{const s=state.live,id=`demo-${Date.now()}`;state.sessions.unshift({id,teacherId:state.user.uid,teacherName:state.profile.name,sessionType:s.sessionType,classLevel:s.classLevel||'',subject:s.subject||'',note:s.note,startedAt:s.startedAt,endedAt:new Date(),status:'pending'});void recordAudit({action:'session.submitted',entityType:'class session',entityId:id,summary:`Submitted a ${s.sessionType==='extra'?'extra':'regular'} class for review.`});state.live=null;renderTeacher();notice('Demo session submitted and locked.','success')};
}



// Additional views use the records already loaded by the workspace.
function featureDay(iso, offset) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0,10);
}
function featureWeekStart() {
  const day = todayInIndia();
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay();
  return featureDay(day, -((weekday + 6) % 7) + 7 * (state.featureWeek || 0));
}
function featurePeople() {
  return state.profile.role === 'teacher'
    ? [{...state.profile, uid:state.user.uid}]
    : activeTeachersList();
}
function featurePerson() {
  const people = featurePeople();
  return people.find(t=>t.uid===state.featureTeacher) || people[0];
}
function featureMonth() { return state.featureMonth || currentMonth(); }
function featureHead(title, subtitle) {
  return '<div class="page-head"><div><div class="eyebrow">CENTRE WORKSPACE</div><h1>'+title+'</h1><p class="muted">'+subtitle+'</p></div></div>';
}
function featureTimetable() {
  const start=featureWeekStart(), people=featurePeople();
  const days=Array.from({length:7},(_,i)=>{
    const day=featureDay(start,i);
    const label=new Intl.DateTimeFormat('en-IN',{timeZone:'UTC',weekday:'long',day:'numeric',month:'short'}).format(new Date(day+'T12:00:00Z'));
    const holiday=(state.settings.holidays||[]).find(h=>h.date===day);
    const entries=holiday?'':people.flatMap(t=>slotsFor(day,scheduleOf(t)).map(([a,b])=>({t,a,b})))
      .sort((a,b)=>a.a-b.a).map(({t,a,b})=>'<div class="feature-slot"><b>'+clock(a)+' – '+clock(b)+'</b><span>'+esc(t.name)+'</span></div>').join('');
    return '<section class="feature-day '+(day===todayInIndia()?'feature-today':'')+'"><h3>'+esc(label)+'</h3>'+(entries||'<p class="muted">'+(holiday?esc(holiday.name):'No scheduled classes')+'</p>')+'</section>';
  }).join('');
  return featureHead('Weekly timetable','Scheduled class times in India Standard Time.')+
    '<section class="panel"><div class="panel-heading"><h2>'+esc(dmy(start))+' – '+esc(dmy(featureDay(start,6)))+'</h2><div class="row-actions"><button class="outline-button" data-week="-1">Previous</button><button class="outline-button" data-week="0">This week</button><button class="outline-button" data-week="1">Next</button></div></div><div class="feature-week">'+days+'</div></section>';
}
function featureDayStatus(day, teacher) {
  const sessions=state.sessions.filter(s=>s.teacherId===teacher.uid&&istDay(s.startedAt)===day);
  const approved=sessions.filter(s=>s.status==='approved');
  const pending=sessions.some(s=>s.status==='pending');
  const holiday=(state.settings.holidays||[]).some(h=>h.date===day);
  const leave=state.leaves.some(l=>l.teacherId===teacher.uid&&l.status==='approved'&&l.from<=day&&l.to>=day);
  if(approved.length) return ['Logged','approved',approved.reduce((n,s)=>n+paidMinutes(s),0)];
  if(pending) return ['In review','pending',0];
  if(leave) return ['On leave','pending',0];
  if(holiday) return ['Holiday','draft',0];
  if(!slotsFor(day,scheduleOf(teacher)).length) return ['Off','draft',0];
  return [day>todayInIndia()?'Upcoming':'No log','draft',0];
}
function featureAttendance() {
  const month=featureMonth(), teacher=featurePerson(), people=featurePeople();
  const picker=state.profile.role==='admin'?'<label class="field-label">Teacher<select id="featureTeacher">'+people.map(t=>'<option value="'+esc(t.uid)+'" '+(teacher?.uid===t.uid?'selected':'')+'>'+esc(t.name)+'</option>').join('')+'</select></label>':'';
  if(!teacher) return featureHead('Attendance calendar','Monthly class records.')+'<section class="panel">No teachers available.</section>';
  const [y,m]=month.split('-').map(Number), first=new Date(Date.UTC(y,m-1,1)).getUTCDay();
  const count=new Date(Date.UTC(y,m,0)).getUTCDate();
  const cells=Array.from({length:(first+6)%7},()=>'<div class="feature-blank"></div>');
  for(let i=1;i<=count;i++){
    const day=month+'-'+String(i).padStart(2,'0'), [label,tone,mins]=featureDayStatus(day,teacher);
    cells.push('<div class="feature-date"><b>'+i+'</b><span class="status '+tone+'">'+label+'</span>'+(mins?'<small>'+durationLabel(mins)+'</small>':'')+'</div>');
  }
  return featureHead('Attendance calendar','Based on class logs, timetables and approved leave. No log needs review.')+
    '<section class="panel"><div class="feature-controls"><label class="month-picker">Month<input id="featureMonth" type="month" value="'+esc(month)+'"></label>'+picker+'</div><div class="feature-calendar">'+['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>'<div class="feature-weekday">'+d+'</div>').join('')+cells.join('')+'</div></section>';
}
function featureInsights() {
  const month=featureMonth();
  const rows=featurePeople().map(t=>{
    const sessions=state.sessions.filter(s=>s.teacherId===t.uid&&istMonth(s.startedAt)===month);
    const approved=sessions.filter(s=>s.status==='approved');
    const days=new Set(approved.map(s=>istDay(s.startedAt))).size;
    const mins=approved.reduce((n,s)=>n+paidMinutes(s),0);
    const extra=approved.filter(s=>s.sessionType==='extra').length;
    const firstByDay=new Map();
    approved.filter(s=>s.sessionType==='regular').forEach(s=>{
      const day=istDay(s.startedAt), start=getTime(s.startedAt)?.getTime();
      if(Number.isFinite(start)) firstByDay.set(day,Math.min(firstByDay.get(day)??Infinity,start));
    });
    let late=0;
    firstByDay.forEach((start,day)=>{
      const slots=slotsFor(day,scheduleOf(t));
      if(slots.length && start>new Date(day+'T00:00:00+05:30').getTime()+(slots[0][0]+10)*60000) late++;
    });
    return '<tr><td><b>'+esc(t.name)+'</b></td><td>'+days+'</td><td>'+approved.length+'</td><td>'+durationLabel(mins)+'</td><td>'+extra+'</td><td>'+late+'</td><td>'+sessions.filter(s=>s.status==='pending').length+'</td></tr>';
  }).join('');
  return featureHead('Teacher summaries','Monthly activity from approved sessions. Late starts count days when the first approved regular class began over 10 minutes after the first scheduled start.')+
    '<section class="panel table-panel"><label class="month-picker">Month<input id="featureMonth" type="month" value="'+esc(month)+'"></label><div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Logged days</th><th>Approved sessions</th><th>Approved time</th><th>Extra sessions</th><th>Late starts</th><th>Waiting</th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">No teachers available.</td></tr>')+'</tbody></table></div></section>';
}
function featureCalculator() {
  const t=state.profile, rate=Number(t.rate||state.settings.defaultRate||150);
  const pay=payrollValues({...t,uid:state.user.uid},currentMonth(),{});
  const current=Number(pay.basicSalary||0)+Number(pay.extraClassEarnings||0);
  return '<section class="panel feature-calculator"><div class="eyebrow">PERSONAL ESTIMATE</div><h2>Salary calculator</h2><p class="muted">Estimate additional hours at your current hourly rate. Final pay follows approved records and adjustments.</p><div class="feature-controls"><label class="field-label">Additional hours<input id="featureHours" type="number" min="0" max="744" step="0.25" value="0"></label><div><small>Current rate</small><b>'+money(rate)+'/h</b></div><div><small>Estimated gross</small><b id="featureEstimate" data-base="'+Number(current||0)+'" data-rate="'+rate+'">'+money(current)+'</b></div></div></section>';
}
function featureReceipts() {
  const teacher=state.profile.role==='teacher';
  const records=state.payroll.filter(p=>p.status==='approved'&&p.paid&&(!teacher||p.teacherId===state.user.uid));
  return '<section class="panel"><div class="eyebrow">PAYMENT RECORDS</div><h2>Payment receipts</h2><p class="muted">Print a record of a salary marked paid in the app.</p>'+
    (records.map(p=>'<div class="list-row"><span class="list-main"><b>'+esc(p.teacherName)+' · '+esc(p.month)+'</b><small>'+money(p.netSalary)+'</small></span><button class="outline-button feature-receipt" data-id="'+esc(p.id)+'">Print receipt</button></div>').join('')||'<div class="empty-card">No completed payments yet.</div>')+'</section>';
}
function printFeatureReceipt(id) {
  const p=state.payroll.find(x=>x.id===id&&x.status==='approved'&&x.paid);
  if(!p) return;
  const c=centreInfo();
  $('#printArea').innerHTML='<article class="salary-slip"><header><div class="slip-brand">'+esc(c.name)+'</div><div class="slip-centre">'+esc(c.address)+'</div></header><div class="slip-title"><h1>SALARY PAYMENT RECEIPT</h1></div><div class="slip-line"><span>Teacher</span><b>'+esc(p.teacherName)+'</b></div><div class="slip-line"><span>Salary month</span><b>'+esc(p.month)+'</b></div><div class="slip-line"><span>Marked paid on</span><b>'+esc(p.paidAt?dmy(paymentDateIso(p)):'Not recorded')+'</b></div><div class="slip-line"><span>Reference</span><b>'+esc(p.utr||'Not recorded')+'</b></div><div class="slip-line"><span>Amount</span><b>'+money(p.netSalary)+'</b></div><footer><span>Authorised signature ____________________</span></footer><p>Generated from the centre payment record.</p></article>';
  window.print();
}
function featureReview() {
  const pending=state.sessions.filter(s=>s.status==='pending');
  if(!pending.length) return '';
  return '<section class="panel"><div class="panel-heading"><div><div class="eyebrow">QUICK ACTIONS</div><h2>Waiting for review</h2></div><button class="outline-button" data-jumpto="Approvals">Open all</button></div>'+
    pending.slice(0,5).map(s=>'<div class="list-row"><span class="list-main"><b>'+esc(s.teacherName)+'</b><small>'+esc(dmy(istDay(s.startedAt)))+' · '+durationLabel(sessionMinutesSafe(s))+'</small></span><button class="outline-button feature-review" data-id="'+esc(s.id)+'">Review</button></div>').join('')+'</section>';
}
function bindFeatureViews() {
  $$('[data-week]').forEach(b=>b.onclick=()=>{const n=Number(b.dataset.week);state.featureWeek=n===0?0:(state.featureWeek||0)+n;renderWorkspace();});
  if($('#featureMonth')) $('#featureMonth').onchange=e=>{state.featureMonth=e.target.value||currentMonth();renderWorkspace();};
  if($('#featureTeacher')) $('#featureTeacher').onchange=e=>{state.featureTeacher=e.target.value;renderWorkspace();};
  if($('#featureHours')) $('#featureHours').oninput=e=>{const out=$('#featureEstimate');const hours=Math.min(744,Math.max(0,Number(e.target.value)||0));out.textContent=money(Number(out.dataset.base)+hours*Number(out.dataset.rate));};
  $$('.feature-receipt').forEach(b=>b.onclick=()=>printFeatureReceipt(b.dataset.id));
  $$('.feature-review').forEach(b=>b.onclick=()=>reviewSession(b.dataset.id,'approved'));
  $$('[data-jumpto]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.jumpto;renderWorkspace();});
}
