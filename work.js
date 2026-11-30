// Money📖 근무·급여 계산 엔진 — 화면과 분리된 순수 함수 (node로 테스트 가능)
(function (root) {
"use strict";

const WRULES = {
  year: 2026,
  minWage: 10320,
  nightStart: 22 * 60, nightEnd: 6 * 60,   // 야간 22:00~06:00
  dailyLimit: 8 * 60, weeklyLimit: 40 * 60,
  weeklyMinHours: 15,                      // 주휴수당 조건
  premium: 0.5,                            // 가산 50% (5인 이상 사업장)
  dailyInsDays: 8,                         // 일용직: 한 달 8일 이상 근무하면 국민연금·건강보험 대상
  pension: 0.0475, health: 0.03595, ltcOfHealth: 0.1314, employment: 0.009,
  insMinMonthlyHours: 60,                  // 월 60시간 미만이면 4대보험 대상 아님(일반적인 경우)
  biz: 0.033,                              // 사업소득 원천징수 3% + 지방세 0.3%
};

const pad = n => String(n).padStart(2, "0");
const toMin = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const fmtHM = min => `${Math.floor(min / 60)}시간${min % 60 ? " " + (min % 60) + "분" : ""}`;
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
// 월요일 시작 주의 키 (그 주 월요일 날짜)
function weekKey(dateStr) { const d = parseISO(dateStr); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return iso(d); }
const weekEnd = wk => { const d = parseISO(wk); d.setDate(d.getDate() + 6); return iso(d); };

// 한 근무의 총 근무·야간 분 (자정 넘김 지원)
function shiftCalc(sh, R = WRULES) {
  let s = toMin(sh.start), e = toMin(sh.end);
  if (e <= s) e += 1440;
  const span = e - s, brk = Math.min(Math.max(0, Number(sh.brk) || 0), span);
  // 야간 겹침: [22:00, 30:00) 과 [-2:00, 06:00) 창을 두 날에 걸쳐 확인
  let night = 0;
  for (const base of [-1440, 0, 1440]) {
    const ns = base + R.nightStart, ne = base + 1440 + R.nightEnd;
    night += Math.max(0, Math.min(e, ne) - Math.max(s, ns));
  }
  const worked = span - brk;
  // 휴게시간은 근무 시간 전체에 고르게 있었다고 보고 야간에서도 그 비율만큼 빼요
  if (span > 0) night -= brk * night / span;
  night = Math.round(Math.max(0, Math.min(night, worked)));
  return { worked, night, dailyOT: Math.max(0, worked - R.dailyLimit) };
}

// 근로소득세 대략 (간이세액 대신 연환산 추정)
function approxIncomeTaxMonthly(monthlyGross, socialMonthly) {
  const g = monthlyGross * 12;
  let ded;
  if (g <= 5e6) ded = g * 0.7; else if (g <= 15e6) ded = 3.5e6 + (g - 5e6) * 0.4; else if (g <= 45e6) ded = 7.5e6 + (g - 15e6) * 0.15; else if (g <= 1e8) ded = 12e6 + (g - 45e6) * 0.05; else ded = 14.75e6 + (g - 1e8) * 0.02;
  const taxable = Math.max(0, g - Math.min(ded, 20e6) - 1.5e6 - socialMonthly * 12);
  const B = [[14e6, .06, 0], [50e6, .15, 1.26e6], [88e6, .24, 5.76e6], [150e6, .35, 15.44e6], [Infinity, .38, 19.94e6]];
  let calc = 0; for (const [cap, r, sub] of B) if (taxable <= cap) { calc = taxable * r - sub; break; }
  calc = Math.max(0, calc);
  let credit = calc <= 1.3e6 ? calc * 0.55 : 715000 + (calc - 1.3e6) * 0.3;
  credit = Math.min(credit, g <= 33e6 ? 740000 : g <= 70e6 ? Math.max(660000, 740000 - (g - 33e6) * 0.008) : 500000);
  return Math.max(0, calc - credit) / 12 * 1.1;
}

// 지급일: 근무한 달(ym) 기준 offset개월 뒤 payday일 (말일 넘으면 말일)
function payDate(job, ym) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + (Number(job.payOffset) || 0), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(Number(job.payday) || last, last));
  return iso(d);
}

// 일급(근무 다음 날 지급, 쿠팡 CLS 등): 평일·금요일 근무 → 다음 날, 토·일 근무 → 다음 주 월요일
function dailyPayDate(date) {
  const d = new Date(date + "T00:00:00"), w = d.getDay();
  d.setDate(d.getDate() + (w === 6 ? 2 : 1));
  return iso(d);
}
// 근무 하루치 급여 (일급 지급용)
function shiftPay(job, s, R = WRULES) {
  const wage = Number(job.wage) || 0, five = !!job.five, c = shiftCalc(s, R);
  const gross = Math.round(c.worked / 60 * wage + (five ? (c.night + c.dailyOT) / 60 * wage * R.premium : 0));
  const ded = { incomeTax: 0, pension: 0, health: 0, ltc: 0, employment: 0, biz: 0 };
  if (job.tax === "33") ded.biz = Math.floor(gross * R.biz / 10) * 10;
  else if (job.tax === "daily" || job.tax === "ins") {
    ded.employment = Math.floor(gross * R.employment / 10) * 10;
    const it = Math.floor(Math.max(0, gross - 150000) * 0.06 * 0.45);
    if (it >= 1000) ded.incomeTax = Math.floor((it + Math.floor(it * 0.1)) / 10) * 10;
  }
  const deductions = Object.values(ded).reduce((a, b) => a + b, 0);
  return { date: s.date, payDate: dailyPayDate(s.date), minutes: c.worked, gross, ded, deductions, net: gross - deductions };
}
// 근무처 하나의 한 달 급여. shiftsAll: 모든 달의 근무(배열), noWeekly: {jobId|weekKey: true}
function monthPay(job, ym, shiftsAll, noWeekly = {}, R = WRULES) {
  const wage = Number(job.wage) || 0, five = !!job.five;
  const mine = shiftsAll.filter(s => s.job === job.id);
  const inMonth = mine.filter(s => s.date.startsWith(ym));
  let worked = 0, night = 0, dailyOT = 0;
  for (const s of inMonth) { const c = shiftCalc(s, R); worked += c.worked; night += c.night; dailyOT += c.dailyOT; }
  // 주 단위: 주의 마지막 날(일요일)이 이 달에 있는 주만 이 달 주휴로 계산
  const weeks = {};
  for (const s of mine) { const k = weekKey(s.date); if (weekEnd(k).startsWith(ym)) (weeks[k] = weeks[k] || []).push(s); }
  const weekRows = Object.keys(weeks).sort().map(k => {
    let wMin = 0, wDailyOT = 0;
    weeks[k].forEach(s => { const c = shiftCalc(s, R); wMin += c.worked; wDailyOT += c.dailyOT; });
    const excluded = !!noWeekly[job.id + "|" + k];
    // 일용직은 하루 단위 계약이라 보통 주휴수당이 없어요
    const eligible = job.tax !== "daily" && !job.payDaily && wMin >= R.weeklyMinHours * 60 && !excluded;
    const weeklyPay = eligible ? Math.min(wMin, R.weeklyLimit) / R.weeklyLimit * 8 * wage : 0;
    const extraOT = Math.max(0, wMin - R.weeklyLimit - wDailyOT); // 하루 8시간 초과로 이미 잡힌 연장은 빼고
    return { key: k, end: weekEnd(k), minutes: wMin, eligible, excluded, weeklyPay, extraOT };
  });
  const weeklyPay = weekRows.reduce((a, w) => a + w.weeklyPay, 0);
  const extraOT = weekRows.reduce((a, w) => a + w.extraOT, 0);
  const base = worked / 60 * wage;
  const nightPay = five ? night / 60 * wage * R.premium : 0;
  const otPay = five ? (dailyOT + extraOT) / 60 * wage * R.premium : 0;
  const gross = Math.round(base + nightPay + otPay + weeklyPay);
  const hours = worked / 60;
  const ded = { incomeTax: 0, pension: 0, health: 0, ltc: 0, employment: 0, biz: 0 };
  let insExempt = false;
  if (job.tax === "33") ded.biz = Math.floor(gross * R.biz / 10) * 10;
  else if (job.tax === "daily") {
    // 일용직(쿠팡 물류센터 등): 고용보험 0.9% + 하루 15만원 넘는 부분만 소득세 2.7%(6% × 45%) + 지방소득세 10%
    // 하루 소득세가 1,000원 미만이면 떼지 않아요(소액부징수)
    ded.employment = Math.floor(gross * R.employment / 10) * 10;
    for (const s of inMonth) {
      const c = shiftCalc(s, R), day = c.worked / 60 * wage + (five ? (c.night + c.dailyOT) / 60 * wage * R.premium : 0);
      const it = Math.floor(Math.max(0, day - 150000) * 0.06 * 0.45);
      if (it >= 1000) ded.incomeTax += it + Math.floor(it * 0.1);
    }
    ded.incomeTax = Math.floor(ded.incomeTax / 10) * 10;
  }
  else if (job.tax === "ins") {
    if (hours < R.insMinMonthlyHours) insExempt = true;
    else {
      ded.pension = Math.floor(gross * R.pension / 10) * 10;
      ded.health = Math.floor(gross * R.health / 10) * 10;
      ded.ltc = Math.floor(ded.health * R.ltcOfHealth / 10) * 10;
      ded.employment = Math.floor(gross * R.employment / 10) * 10;
    }
    const social = ded.pension + ded.health + ded.ltc + ded.employment;
    ded.incomeTax = Math.floor(approxIncomeTaxMonthly(gross, social) / 10) * 10;
  }
  let deductions = Object.values(ded).reduce((a, b) => a + b, 0);
  let gross2 = gross, pd = payDate(job, ym);
  if (job.payDaily) { // 일급: 하루씩 계산한 합계와 맞춰요
    const days = inMonth.map(s => shiftPay(job, s, R));
    gross2 = days.reduce((a, x) => a + x.gross, 0);
    Object.keys(ded).forEach(k => ded[k] = days.reduce((a, x) => a + x.ded[k], 0));
    deductions = days.reduce((a, x) => a + x.deductions, 0);
    pd = days.length ? days.map(x => x.payDate).sort().pop() : ym + "-01";
  }
  // 일용직도 한 달에 8일 이상(또는 60시간 이상) 일하면 국민연금·건강보험(+장기요양)을 떼요
  const workDays = new Set(inMonth.map(s => s.date)).size;
  let dailyIns = false;
  if (job.tax === "daily" && (workDays >= R.dailyInsDays || hours >= R.insMinMonthlyHours)) {
    dailyIns = true;
    ded.pension = Math.floor(gross2 * R.pension / 10) * 10;
    ded.health = Math.floor(gross2 * R.health / 10) * 10;
    ded.ltc = Math.floor(ded.health * R.ltcOfHealth / 10) * 10;
    deductions = Object.values(ded).reduce((a, b) => a + b, 0);
  }
  return {
    job: job.id, ym, shifts: inMonth.length, minutes: worked, night, overtime: dailyOT + extraOT,
    base: Math.round(base), nightPay: Math.round(nightPay), otPay: Math.round(otPay), weeklyPay: Math.round(weeklyPay),
    gross: gross2, ded, deductions, net: gross2 - deductions, insExempt, weeks: weekRows, payDate: pd, payDaily: !!job.payDaily, workDays, dailyIns, insAmt: dailyIns ? ded.pension + ded.health + ded.ltc : 0,
    belowMin: wage > 0 && wage < R.minWage,
  };
}

const api = { WRULES, toMin, fmtHM, weekKey, weekEnd, shiftCalc, monthPay, payDate, dailyPayDate, shiftPay, approxIncomeTaxMonthly };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MBWork = api;
})(typeof window !== "undefined" ? window : globalThis);
