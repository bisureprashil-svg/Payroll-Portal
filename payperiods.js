// Pay period schedule. 2026 is copied from the payroll "Preview Schedule".
// Later years are generated every 14 days (processing = ending + 2 days,
// payment = ending + 5 days). The Admin page can edit any date (holidays etc).
// A period belongs to the year of its PAYMENT date, so after 2026 PP27
// (paid 2026-12-31) the next period is 2027 PP1.

const SCHEDULE_2026 = [
  [1, '2025-12-29', '2025-12-28', '2026-01-02'],
  [2, '2026-01-13', '2026-01-11', '2026-01-16'],
  [3, '2026-01-27', '2026-01-25', '2026-01-30'],
  [4, '2026-02-10', '2026-02-08', '2026-02-13'],
  [5, '2026-02-24', '2026-02-22', '2026-02-27'],
  [6, '2026-03-10', '2026-03-08', '2026-03-13'],
  [7, '2026-03-24', '2026-03-22', '2026-03-27'],
  [8, '2026-04-07', '2026-04-05', '2026-04-10'],
  [9, '2026-04-21', '2026-04-19', '2026-04-24'],
  [10, '2026-05-05', '2026-05-03', '2026-05-08'],
  [11, '2026-05-19', '2026-05-17', '2026-05-22'],
  [12, '2026-06-02', '2026-05-31', '2026-06-05'],
  [13, '2026-06-16', '2026-06-14', '2026-06-19'],
  [14, '2026-06-29', '2026-06-28', '2026-07-03'],
  [15, '2026-07-14', '2026-07-12', '2026-07-17'],
  [16, '2026-07-28', '2026-07-26', '2026-07-31'],
  [17, '2026-08-11', '2026-08-09', '2026-08-14'],
  [18, '2026-08-25', '2026-08-23', '2026-08-28'],
  [19, '2026-09-08', '2026-09-06', '2026-09-11'],
  [20, '2026-09-22', '2026-09-20', '2026-09-25'],
  [21, '2026-10-06', '2026-10-04', '2026-10-09'],
  [22, '2026-10-20', '2026-10-18', '2026-10-23'],
  [23, '2026-11-03', '2026-11-01', '2026-11-06'],
  [24, '2026-11-17', '2026-11-15', '2026-11-20'],
  [25, '2026-12-01', '2026-11-29', '2026-12-04'],
  [26, '2026-12-15', '2026-12-13', '2026-12-18'],
  [27, '2026-12-24', '2026-12-27', '2026-12-31'],
];

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function todayISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function periodKey(p) {
  return `${p.year}-PP${String(p.num).padStart(2, '0')}`;
}

export function periodLabel(p) {
  return p ? `Pay Period ${p.num} · ${p.year}` : '—';
}

// Append generated periods until the schedule covers `untilYear`.
export function extendSchedule(periods, untilYear) {
  const out = periods.map((p) => ({ ...p }));
  let last = out[out.length - 1];
  while (true) {
    const ending = addDays(last.ending, 14);
    const payment = addDays(ending, 5);
    const year = Number(payment.slice(0, 4));
    if (year > untilYear) break;
    const num = year === last.year ? last.num + 1 : 1;
    last = { year, num, processing: addDays(ending, 2), ending, payment };
    out.push(last);
  }
  return out;
}

export function defaultPayPeriods() {
  const base = SCHEDULE_2026.map(([num, processing, ending, payment]) => ({
    year: 2026, num, processing, ending, payment,
  }));
  return extendSchedule(base, 2027);
}

// The period whose 14-day window (ending-13 .. ending) contains the date.
export function findPeriod(periods, iso = todayISO()) {
  const sorted = [...periods].sort((a, b) => a.ending.localeCompare(b.ending));
  for (const p of sorted) {
    if (iso >= addDays(p.ending, -13) && iso <= p.ending) return p;
  }
  return iso < sorted[0]?.ending ? sorted[0] : sorted[sorted.length - 1];
}
