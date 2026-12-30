export const money = value => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export function getTime(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  return new Date(value);
}

export function istDay(value) {
  const date = getTime(value);
  if (!date || Number.isNaN(date.valueOf())) return '';
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = Object.fromEntries(p.map(x => [x.type, x.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

export function istMonth(value) { return istDay(value).slice(0, 7); }

export function sessionMinutes(session) {
  const start = getTime(session.startedAt);
  const end = getTime(session.endedAt);
  if (!start || !end || end <= start) return 0;
  return Math.round((end - start) / 60000);
}

// Pay is NOT by exact minutes. Unless the admin typed the paid hours when approving
// (session.paidMinutes), actual time is rounded to the nearest 30 minutes.
export function paidMinutes(session) {
  const set = Number(session.paidMinutes);
  if (session.paidMinutes != null && Number.isFinite(set) && set >= 0) return Math.round(set);
  return Math.round(sessionMinutes(session) / 30) * 30;
}

// ---------- Weekly timetable ----------
// Days are '1' (Monday) to '7' (Sunday). Each value looks like "16:00-19:00, 20:00-21:00".
const toMinutes = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export function parseSlots(text) {
  const parts = String(text || '').split(',').map(x => x.trim()).filter(Boolean);
  const slots = [];
  for (const part of parts) {
    const m = part.match(/^([01]?\d|2[0-3]):([0-5]\d)\s*(?:-|–|to)\s*([01]?\d|2[0-3]):([0-5]\d)$/i);
    if (!m) return null;
    const slot = [toMinutes(`${m[1]}:${m[2]}`), toMinutes(`${m[3]}:${m[4]}`)];
    if (slot[1] <= slot[0]) return null;
    slots.push(slot);
  }
  slots.sort((a, b) => a[0] - b[0]);
  return slots.some((s, i) => i && s[0] < slots[i - 1][1]) ? null : slots;
}
export const weekdayOf = day => new Date(`${day}T12:00:00+05:30`).getUTCDay() || 7;
// Class times for one date. Teachers without a timetable keep the old "start time + hours" setting.
export function slotsFor(day, { timetable, shiftStart = '09:00', scheduledHours = 3, workDays = [1,2,3,4,5,6] } = {}) {
  const weekday = weekdayOf(day);
  if (timetable && Object.values(timetable).some(v => String(v || '').trim())) return parseSlots(timetable[weekday]) || [];
  if (!workDays.includes(weekday)) return [];
  const start = toMinutes(/^\d{2}:\d{2}$/.test(shiftStart) ? shiftStart : '09:00');
  const length = Math.max(0, Number(scheduledHours) || 0) * 60;
  return length ? [[start, start + length]] : [];
}
export const slotMinutes = slots => slots.reduce((sum, [a, b]) => sum + b - a, 0);
const slotTimes = (day, slots) => { const midnight = new Date(`${day}T00:00:00+05:30`).getTime(); return slots.map(([a, b]) => [midnight + a * 60000, midnight + b * 60000]); };
// Minutes of a class that fall inside the timetable, to the nearest 30 minutes.
export function timetableMinutes(session, schedule) {
  const day = istDay(session.startedAt);
  const start = getTime(session.startedAt)?.getTime(), end = getTime(session.endedAt)?.getTime();
  const overlap = slotTimes(day, slotsFor(day, schedule)).reduce((sum, [a, b]) => sum + Math.max(0, Math.min(end, b) - Math.max(start, a)), 0) / 60000;
  return Math.round(overlap / 30) * 30;
}

export function rateForSession(session, rateHistory = [], fallbackRate = 150) {
  const day = istDay(session.startedAt);
  const history = [...rateHistory]
    .filter(item => item && /^\d{4}-\d{2}-\d{2}$/.test(String(item.effectiveFrom || '')) && Number(item.rate) > 0)
    .sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)) || ((getTime(a.createdAt)?.valueOf()||0)-(getTime(b.createdAt)?.valueOf()||0)));
  let current = null;
  for (const item of history) {
    if (item.effectiveFrom > day) break;
    current = item;
  }
  return current || { rate: Math.max(0, Math.round(Number(fallbackRate) || 0)), effectiveFrom: history[0]?.effectiveFrom || 'before recorded rate changes' };
}

export function calculatePayroll({ sessions = [], rate = 150, rateHistory = [], scheduledHours = 3, shiftStart = '09:00', workDays = [1,2,3,4,5,6], timetable, teacherId, advance = 0, incentive = 0, otherEarnings = 0, leaveWithoutPay = 0, otherDeductions = 0, month }) {
  const approved = sessions.filter(s => (!teacherId || s.teacherId === teacherId) && s.status === 'approved' && istMonth(s.startedAt) === month);
  const regular = approved.filter(s => s.sessionType === 'regular');
  const extra = approved.filter(s => s.sessionType === 'extra');
  const workedRegularMinutes = regular.reduce((sum, s) => sum + paidMinutes(s), 0);
  const extraMinutes = extra.reduce((sum, s) => sum + paidMinutes(s), 0);
  const roundedRate = Math.max(0, Math.round(Number(rate) || 0));
  const schedule = { timetable, shiftStart, scheduledHours, workDays };
  const regularByDay = new Map();
  regular.forEach(s => {
    const day = istDay(s.startedAt);
    if (!regularByDay.has(day)) regularByDay.set(day, []);
    regularByDay.get(day).push(s);
  });
  let regularMinutes = 0;
  let overScheduleMinutes = 0;
  let lateStartMinutes = 0;
  let earlyFinishMinutes = 0;
  let basicPaise = 0;
  let extraPaise = 0;
  const rateRows = new Map();
  const addRateMinutes = (session, minutes, type) => {
    if (!minutes) return;
    const selected = rateForSession(session, rateHistory, roundedRate);
    const key = `${selected.effectiveFrom}|${selected.rate}`;
    const row = rateRows.get(key) || { effectiveFrom: selected.effectiveFrom, rate: Number(selected.rate), regularMinutes: 0, extraMinutes: 0 };
    row[type === 'regular' ? 'regularMinutes' : 'extraMinutes'] += minutes;
    rateRows.set(key, row);
    if (type === 'regular') basicPaise += minutes * Number(selected.rate) * 100 / 60;
    else extraPaise += minutes * Number(selected.rate) * 100 / 60;
  };
  let scheduledMinutes = 0;
  for (const [day, daySessions] of regularByDay) {
    const slots = slotsFor(day, schedule);
    scheduledMinutes += slotMinutes(slots);
    let remaining = slotMinutes(slots);
    daySessions.sort((a, b) => getTime(a.startedAt) - getTime(b.startedAt));
    for (const [from, to] of slotTimes(day, slots)) {
      const inside = daySessions.filter(s => getTime(s.startedAt) < to && getTime(s.endedAt) > from);
      if (!inside.length) continue;
      lateStartMinutes += Math.max(0, Math.round((Math.min(...inside.map(s => getTime(s.startedAt).getTime())) - from) / 60000));
      earlyFinishMinutes += Math.max(0, Math.round((to - Math.max(...inside.map(s => getTime(s.endedAt).getTime()))) / 60000));
    }
    for (const session of daySessions) {
      const minutes = paidMinutes(session);
      // Hours the admin approved are paid in full. Older records without them stay limited to the timetable.
      const confirmed = session.paidMinutes != null;
      const counted = confirmed ? minutes : Math.max(0, Math.min(minutes, timetableMinutes(session, schedule), remaining));
      regularMinutes += counted;
      overScheduleMinutes += minutes - counted;
      remaining = Math.max(0, remaining - counted);
      addRateMinutes(session, counted, 'regular');
    }
  }
  extra.forEach(session => addRateMinutes(session, paidMinutes(session), 'extra'));
  const regularHours = Math.round(regularMinutes / 60 * 100) / 100;
  const extraHours = Math.round(extraMinutes / 60 * 100) / 100;
  const basicSalary = Math.round(basicPaise / 100);
  const extraClassEarnings = Math.round(extraPaise / 100);
  const rateBreakdown = [...rateRows.values()].sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom))).map(item => ({
    ...item, regularHours: Math.round(item.regularMinutes / 60 * 100) / 100,
    extraHours: Math.round(item.extraMinutes / 60 * 100) / 100,
    regularEarnings: Math.round(item.regularMinutes * item.rate / 60),
    extraEarnings: Math.round(item.extraMinutes * item.rate / 60)
  }));
  const perf = Math.round(Number(incentive) || 0);
  const other = Math.round(Number(otherEarnings) || 0);
  const lwp = Math.round(Number(leaveWithoutPay) || 0);
  const deductions = Math.round(Number(otherDeductions) || 0);
  const totalEarnings = basicSalary + extraClassEarnings + perf + other;
  const adv = Math.max(0, Math.round(Number(advance) || 0));
  const totalDeductions = lwp + deductions + adv;
  return {
    regularHours, extraHours, totalHours: Math.round((regularHours + extraHours) * 100) / 100,
    scheduledHours: Math.round(scheduledMinutes / 60 * 100) / 100,
    workedRegularHours: Math.round(workedRegularMinutes / 60 * 100) / 100,
    lateStartHours: Math.round(lateStartMinutes / 60 * 100) / 100,
    earlyFinishHours: Math.round(earlyFinishMinutes / 60 * 100) / 100,
    lateEarlyShortfallHours: Math.round(Math.max(0, scheduledMinutes - regularMinutes) / 60 * 100) / 100,
    overScheduleHours: Math.round(overScheduleMinutes / 60 * 100) / 100,
    presentDays: regularByDay.size,
    rate: roundedRate, basicSalary, extraClassEarnings, incentive: perf, otherEarnings: other,
    leaveWithoutPay: lwp, otherDeductions: deductions, advance: adv, totalEarnings, totalDeductions,
    netSalary: Math.max(0, totalEarnings - totalDeductions), approvedSessionIds: approved.map(s => s.id), rateBreakdown
  };
}

const small = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function underThousand(n) {
  let out = '';
  if (n >= 100) { out += `${small[Math.floor(n / 100)]} Hundred`; n %= 100; if (n) out += ' '; }
  if (n < 20) return out + small[n];
  return out + tens[Math.floor(n / 10)] + (n % 10 ? ` ${small[n % 10]}` : '');
}
export function rupeesInWords(value) {
  let n = Math.max(0, Math.round(Number(value) || 0));
  if (!n) return 'Zero Rupees Only';
  const groups = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [1, '']];
  const words = [];
  for (const [size, label] of groups) {
    const count = Math.floor(n / size);
    if (count) { words.push(`${underThousand(count)}${label ? ` ${label}` : ''}`); n %= size; }
  }
  return `${words.join(' ')} Rupees Only`;
}

export function currentMonth(date = new Date()) { return istMonth(date); }

export function payPeriod(month) {
  const [year, m] = month.split('-').map(Number);
  const end = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `01 to ${String(end).padStart(2, '0')} ${new Date(Date.UTC(year, m - 1, 1)).toLocaleString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase()}`;
}

export function upiPayLink(vpa, name, amount, month) {
  const params = new URLSearchParams({ pa: String(vpa || ''), pn: String(name || ''), am: (Number(amount) || 0).toFixed(2), cu: 'INR', tn: `TuitionOS salary ${month}` });
  return `upi://pay?${params.toString()}`;
}

// ---------- Excel layout that matches the centre's own salary-slip workbook ----------
export const CENTRE_DEFAULT = {
  name: 'Integrity Center for Learning Butibori',
  address: 'Plot No. C-10, CIDCO Colony, Near Crops Care Nursery, Butibori, Nagpur - 441108',
  phone: '9049796949',
  email: 'integritycenterflb@gmail.com'
};

export function nextMonthFirst(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
export function excelSerial(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569;
}
export function slipHeading(name) {
  const words = String(name || CENTRE_DEFAULT.name).trim().split(/\s+/);
  return [words[0].toUpperCase(), words.slice(1).join(' ').toUpperCase() + '.'];
}

// rows: [{ teacher, payroll, paymentDate }]; payroll is the output of calculatePayroll (+ period).
// Returns plain data (cells keyed by address) so it can be unit-tested without Excel.
export function buildPayrollSheets({ rows, month, centre = {} }) {
  const c = { ...CENTRE_DEFAULT, ...centre };
  const MONEY = '\\₹#,##0.00', DATE = 'dd-mmm-yyyy';
  const head = ['For the Month of', 'Employee Name', 'Employee ID', 'Department', 'Designation', 'Date of Joining', 'Pay Period', 'Present Days ', 'Payment Date', 'Average pay rate/hr', 'Working hrs/day', 'Approved regular hrs', 'Basic Salary', 'Performance Incentive', 'Other Earnings', 'Leave Without Pay', 'Other Deductions', 'Total ', 'Rate and schedule detail'];
  const sheet1 = { cells: {}, cols: [15, 26, 12, 14, 14, 14, 14, 12, 14, 16, 14, 18, 13, 18, 14, 17, 16, 12, 52], merges: [] };
  head.forEach((h, i) => { sheet1.cells[String.fromCharCode(65 + i) + '1'] = { t: 's', v: h }; });
  const monthSerial = excelSerial(`${month}-01`);
  const slips = [];
  rows.forEach(({ teacher: t, payroll: saved, paymentDate }, idx) => {
    const p = { ...saved, otherDeductions: (saved.otherDeductions || 0) + (saved.advance || 0) };
    const r = idx + 2;
    const otherEarn = (p.extraClassEarnings || 0) + (p.otherEarnings || 0);
    const total = p.basicSalary + p.incentive + otherEarn - p.leaveWithoutPay - p.otherDeductions;
    const S = sheet1.cells;
    S[`A${r}`] = { t: 'n', v: monthSerial, z: 'mmm-yy' };
    S[`B${r}`] = { t: 's', v: t.name || '' };
    S[`C${r}`] = { t: 's', v: t.employeeId || '' };
    S[`D${r}`] = { t: 's', v: t.department || '' };
    S[`E${r}`] = { t: 's', v: t.designation || 'Teacher' };
    const join = excelSerial(t.joinDate);
    S[`F${r}`] = join ? { t: 'n', v: join, z: DATE } : { t: 's', v: '' };
    S[`G${r}`] = { t: 's', v: p.period };
    S[`H${r}`] = { t: 'n', v: p.presentDays || 0 };
    S[`I${r}`] = { t: 'n', v: excelSerial(paymentDate), z: DATE };
    S[`J${r}`] = { t: 'n', v: p.regularHours ? Math.round((p.basicSalary / p.regularHours) * 100) / 100 : p.rate };
    S[`K${r}`] = { t: 'n', v: Number(t.defaultHours || 3) };
    S[`L${r}`] = { t: 'n', v: p.regularHours };
    S[`M${r}`] = { t: 'n', v: p.basicSalary };
    S[`N${r}`] = { t: 'n', v: p.incentive };
    S[`O${r}`] = { t: 'n', v: otherEarn };
    S[`P${r}`] = { t: 'n', v: p.leaveWithoutPay };
    S[`Q${r}`] = { t: 'n', v: p.otherDeductions };
    S[`R${r}`] = { t: 'n', v: total, f: `SUM(M${r},N${r},O${r}-P${r}-Q${r})` };
    const rateDetails=(p.rateBreakdown||[]).map(x=>`${x.effectiveFrom}: ₹${x.rate}/h`).join('; ')||`Current rate: ₹${p.rate}/h`;
    S[`S${r}`] = { t:'s', v:`Scheduled ${Number(p.scheduledHours||0).toFixed(2)}h; approved regular ${Number(p.regularHours||0).toFixed(2)}h; late start ${Number(p.lateStartHours||0).toFixed(2)}h; early finish ${Number(p.earlyFinishHours||0).toFixed(2)}h; short ${Number(p.lateEarlyShortfallHours||0).toFixed(2)}h; outside schedule excluded ${Number(p.overScheduleHours||0).toFixed(2)}h. ${rateDetails}` };

    const [l1, l2] = slipHeading(c.name);
    const X = {};
    const s = (a, v) => { X[a] = { t: 's', v }; };
    const ref = (a, col, v, z) => { X[a] = { t: typeof v === 'number' ? 'n' : 's', v: v ?? '', f: `Sheet1!${col}${r}`, ...(z ? { z } : {}) }; };
    s('B2', l1); s('B3', l2); s('B4', c.address); s('B5', `☎ ${c.phone}   |   ✉ ${c.email}`);
    s('B7', 'SALARY SLIP'); s('B8', 'For the Month of: '); ref('C8', 'A', monthSerial, 'mmm-yy');
    s('B10', 'Employee Name :'); ref('C10', 'B', t.name || '');
    s('E10', 'Date of Joining :'); ref('F10', 'F', join ?? '', DATE);
    s('B11', 'Employee ID :'); ref('C11', 'C', t.employeeId || '');
    s('E11', 'Total working hrs :'); ref('F11', 'L', p.regularHours);
    s('B12', 'Department :'); ref('C12', 'D', t.department || '');
    s('E12', 'Present Days  :'); ref('F12', 'H', p.presentDays || 0);
    s('B13', 'Designation :'); ref('C13', 'E', t.designation || 'Teacher');
    s('E13', 'Payment Date :'); ref('F13', 'I', excelSerial(paymentDate), DATE);
    s('B14', 'Average pay rate/hr :'); ref('C14', 'J', p.regularHours ? Math.round((p.basicSalary / p.regularHours) * 100) / 100 : p.rate);
    s('B15', 'Rates and schedule :'); s('C15', `Scheduled ${Number(p.scheduledHours||0).toFixed(2)}h; regular paid ${Number(p.regularHours||0).toFixed(2)}h; late start ${Number(p.lateStartHours||0).toFixed(2)}h; early finish ${Number(p.earlyFinishHours||0).toFixed(2)}h; short ${Number(p.lateEarlyShortfallHours||0).toFixed(2)}h; outside schedule excluded ${Number(p.overScheduleHours||0).toFixed(2)}h. ${rateDetails}`);
    s('B16', 'EARNINGS'); s('E16', 'DEDUCTIONS');
    s('B17', 'Basic Salary'); ref('C17', 'M', p.basicSalary, MONEY);
    s('E17', 'Leave Without Pay'); ref('F17', 'P', p.leaveWithoutPay, MONEY);
    s('B18', 'Performance Incentive'); ref('C18', 'N', p.incentive, MONEY);
    s('E18', 'Other Deductions'); ref('F18', 'Q', p.otherDeductions, MONEY);
    s('B19', 'Other Earnings'); ref('C19', 'O', otherEarn, MONEY);
    const gross = p.basicSalary + p.incentive + otherEarn, ded = p.leaveWithoutPay + p.otherDeductions;
    s('B21', 'TOTAL EARNINGS'); X.C21 = { t: 'n', v: gross, f: 'SUM(C17:C19)', z: MONEY };
    s('E21', 'TOTAL DEDUCTIONS'); X.F21 = { t: 'n', v: ded, f: 'SUM(F17:F20)', z: MONEY };
    s('B23', 'NET SALARY'); X.F23 = { t: 'n', v: gross - ded, f: 'C21-F21', z: MONEY };
    s('B24', 'Net Salary in Words: ' + rupeesInWords(gross - ded).replace(/ Rupees Only$/, '').replace(/(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)/g, '$1-$2') + ' only');
    s('B26', 'DETAILED SUMMARY'); s('B27', 'Gross Salary'); s('D27', 'Total'); s('E27', 'Deductions'); s('F27', 'Net Salary');
    X.B28 = { t: 'n', v: gross, f: 'C21', z: MONEY }; X.D28 = { t: 'n', v: ded, f: 'F21', z: MONEY }; X.F28 = { t: 'n', v: gross - ded, f: 'F23', z: MONEY };
    X.D31 = { t: 'n', v: excelSerial(paymentDate), f: `Sheet1!I${r}`, z: DATE };
    s('B32', 'Employee Signature'); s('D32', 'Date'); s('F32', 'Authorised Signature'); s('B34', 'This is a computer generated payslip.');
    const first = String(t.name || 'Teacher').replace(/^(mrs|mr|ms|miss|dr)\.?\s*/i, '').split(/\s+/)[0].replace(/[\\/?*\[\]:]/g, '') || 'Teacher';
    let name = `${first} Salary Slip`.slice(0, 31), n = 2;
    while (slips.some(x => x.name === name)) name = `${first} Salary Slip (${n++})`.slice(0, 31);
    slips.push({ name, cells: X, cols: [4, 20.9, 18, 10.7, 28, 18, 4],
      merges: ['B16:C16', 'B23:C23', 'B24:E24', 'B26:F26', 'B2:F2', 'B34:F34', 'B3:F3', 'B4:F4', 'B5:F5', 'B7:F7', 'C10:D10', 'C11:D11', 'C12:D12', 'C13:D13', 'C14:D14', 'C15:F15', 'D23:E23', 'E16:F16'] });
  });
  return { sheet1, slips };
}
