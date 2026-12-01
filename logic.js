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

export function calculatePayroll({ sessions = [], rate = 150, incentive = 0, otherEarnings = 0, leaveWithoutPay = 0, otherDeductions = 0, month }) {
  const approved = sessions.filter(s => s.status === 'approved' && istMonth(s.startedAt) === month);
  const regular = approved.filter(s => s.sessionType === 'regular');
  const extra = approved.filter(s => s.sessionType === 'extra');
  const regularMinutes = regular.reduce((sum, s) => sum + sessionMinutes(s), 0);
  const extraMinutes = extra.reduce((sum, s) => sum + sessionMinutes(s), 0);
  const roundedRate = Math.max(0, Math.round(Number(rate) || 0));
  const regularHours = Math.round(regularMinutes / 60 * 100) / 100;
  const extraHours = Math.round(extraMinutes / 60 * 100) / 100;
  const basicSalary = Math.round(regularMinutes / 60 * roundedRate);
  const extraClassEarnings = Math.round(extraMinutes / 60 * roundedRate);
  const perf = Math.round(Number(incentive) || 0);
  const other = Math.round(Number(otherEarnings) || 0);
  const lwp = Math.round(Number(leaveWithoutPay) || 0);
  const deductions = Math.round(Number(otherDeductions) || 0);
  const totalEarnings = basicSalary + extraClassEarnings + perf + other;
  const totalDeductions = lwp + deductions;
  return {
    regularHours, extraHours, totalHours: Math.round((regularHours + extraHours) * 100) / 100,
    presentDays: new Set(regular.map(s => istDay(s.startedAt))).size,
    rate: roundedRate, basicSalary, extraClassEarnings, incentive: perf, otherEarnings: other,
    leaveWithoutPay: lwp, otherDeductions: deductions, totalEarnings, totalDeductions,
    netSalary: Math.max(0, totalEarnings - totalDeductions), approvedSessionIds: approved.map(s => s.id)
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
